import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Reads JSON, or returns null if the file is missing or damaged. */
export async function readJson(path: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch {
    return null
  }
}

/** Writes to one file run in the order they were asked for, so the last one wins. */
const queues = new Map<string, Promise<void>>()

function inTurn(path: string, run: () => Promise<void>): Promise<void> {
  const write = (queues.get(path) ?? Promise.resolve()).then(run)
  queues.set(path, write.catch(() => {})) // The caller hears about it; the next write still runs.
  return write
}

export const writeJson = (path: string, value: unknown): Promise<void> => inTurn(path, () => writeNow(path, value))

/** How often a file that is there but cannot be read is tried, and how long between tries. Another program may hold it for a moment. */
const READ_TRIES = 4
const READ_WAIT_MS = 60

/** The text of a file, or null when there is no such file. Tries again when another program holds it, then rejects. */
async function readText(path: string): Promise<string | null> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await readFile(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      if (attempt >= READ_TRIES) throw error
      await new Promise((done) => setTimeout(done, READ_WAIT_MS))
    }
  }
}

const asObject = (text: string): object | null => {
  try {
    const held: unknown = JSON.parse(text)
    return typeof held === 'object' && held !== null && !Array.isArray(held) ? held : null
  } catch {
    return null
  }
}

/**
 * Reads a saved object for something that will be written back whole, such as the colors.
 * Null when the file is missing or damaged. Unlike readJson it rejects when the file is
 * there but cannot be read right now: taking that for "nothing saved" would let the next
 * save wipe what is in it.
 */
export async function readJsonSurely(path: string): Promise<object | null> {
  const text = await readText(path)
  return text === null ? null : asObject(text)
}

/**
 * What a file holds now, for changing part of it. A file that cannot be read right now must
 * never pass for an empty one: writing one entry would then wipe all the others. Only a
 * missing file is empty. A damaged one is kept beside as `.bad` before starting over.
 */
async function readForUpdate(path: string): Promise<object> {
  const text = await readText(path)
  if (text === null) return {}
  const held = asObject(text)
  if (held) return held
  await copyFile(path, `${path}.bad`).catch(() => {})
  return {}
}

/** Resolves once every write that was asked for has finished, so that quitting does not cut one off. */
export async function settled(): Promise<void> {
  for (;;) {
    const waiting = [...queues.values()]
    await Promise.all(waiting)
    // Another write may have been asked for in the meantime.
    const now = [...queues.values()]
    if (now.length === waiting.length && now.every((write, i) => write === waiting[i])) return
  }
}

/** Changes some entries of a saved object and keeps the others. Rejects, and writes nothing, when the file is there but cannot be read. */
export const updateJson = (path: string, change: object): Promise<void> =>
  inTurn(path, async () => writeNow(path, { ...(await readForUpdate(path)), ...change }))

/** Writes beside the file first, so a crash cannot leave half a file. */
async function writeNow(path: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, text)
  await rename(`${path}.tmp`, path)
}
