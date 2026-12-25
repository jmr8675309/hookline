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

/**
 * What a file holds now, for changing part of it. A file that cannot be read right now must
 * never pass for an empty one: writing one entry would then wipe all the others. Only a
 * missing file is empty. A damaged one is kept beside as `.bad` before starting over.
 */
async function readForUpdate(path: string): Promise<object> {
  let text: string
  for (let attempt = 1; ; attempt++) {
    try {
      text = await readFile(path, 'utf8')
      break
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
      if (attempt >= READ_TRIES) throw error
      await new Promise((done) => setTimeout(done, READ_WAIT_MS))
    }
  }
  try {
    const held: unknown = JSON.parse(text)
    if (typeof held === 'object' && held !== null && !Array.isArray(held)) return held
  } catch {
    // Damaged. Handled below.
  }
  await copyFile(path, `${path}.bad`).catch(() => {})
  return {}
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
