import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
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

/** Changes some entries of a saved object and keeps the others. */
export const updateJson = (path: string, change: object): Promise<void> =>
  inTurn(path, async () => writeNow(path, { ...((await readJson(path)) as object | null), ...change }))

/** Writes beside the file first, so a crash cannot leave half a file. */
async function writeNow(path: string, value: unknown): Promise<void> {
  const text = JSON.stringify(value)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(`${path}.tmp`, text)
  await rename(`${path}.tmp`, path)
}
