/** Files that arrived whole but are of no use. They are left out, and never downloaded again. */

/** The file is empty or cannot be read. Asking for it again will not help. */
export class UnreadableError extends Error {
  override name = 'UnreadableError'
}

/** The app can run for weeks. No loop reaches back over this many files of one kind. */
const KEEP_KEYS = 600
const unusable = new Set<string>()

export const isUnusable = (key: string): boolean => unusable.has(key)
export const forgetUnusable = (): void => unusable.clear()

/** What `read` gives, or null when the file is of no use. Anything else that goes wrong is thrown. */
export async function unlessUnusable<T>(key: string, read: () => Promise<T>): Promise<T | null> {
  if (isUnusable(key)) return null
  try {
    return await read()
  } catch (error) {
    if (!(error instanceof UnreadableError)) throw error
    console.warn(`Leaving ${key} out:`, error.message)
    unusable.add(key)
    if (unusable.size > KEEP_KEYS) unusable.delete(unusable.values().next().value!)
    return null
  }
}

/** Whether an error of a reader says nothing about the file: out of memory, or a library that has given up and now fails for every file. */
export const isStop = (error: unknown): boolean =>
  error instanceof WebAssembly.RuntimeError || (error instanceof RangeError && /allocation failed/i.test(error.message))

/** For the `catch` of code that reads a file. */
export function blameFile(error: unknown): never {
  throw isStop(error) ? error : new UnreadableError(error instanceof Error ? error.message : String(error), { cause: error })
}

/** What a worker says when it could not read a file. `stopped`: it was not the file's fault. */
export interface Failure { error: string; stopped?: true }
export const failureOf = (error: unknown): Failure => ({ error: error instanceof Error ? error.message : String(error), ...(isStop(error) ? { stopped: true } : {}) })
export const errorOf = ({ error, stopped }: Failure): Error => (stopped ? new Error(error) : new UnreadableError(error))
