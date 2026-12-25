import type { KeptSettings } from '../shared/kept'

/** How long after the last change the values are written to disk. Several often change in one go. */
const SAVE_AFTER_MS = 250
/** A save that failed is tried again this much later, this many times. After that, at the next change and when the window closes. */
const AGAIN_AFTER_MS = 2000
const TRIES_AGAIN = 3

export interface KeptStore {
  get(): KeptSettings
  /** Takes these values at once and saves them shortly after. A value that is what it was changes nothing. */
  set(change: Partial<KeptSettings>): void
  /** Writes at once what is waiting to be written, and resolves when no save is under way any more, whether it worked or not. For a window that is about to close. */
  flush(): Promise<void>
}

/**
 * What the user set besides the view and the colors. Only the values that changed are sent
 * to be saved, so a value that was never touched is never written over. `failed` hears of
 * every save that did not work.
 */
export function createKeptStore(first: KeptSettings, save: (change: Partial<KeptSettings>) => Promise<void>, failed: (error: unknown) => void): KeptStore {
  let now = first
  /** What has changed and is not on disk, as far as is known. */
  let waiting: Partial<KeptSettings> = {}
  let timer: ReturnType<typeof setTimeout> | undefined
  /** How often a failed save was tried again since the last change. */
  let again = 0
  /** The saves so far. They go one after the other, so that the newest value is the last one written. */
  let underWay: Promise<void> = Promise.resolve()

  const wait = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(write, ms)
  }

  function write(): void {
    clearTimeout(timer)
    timer = undefined
    if (Object.keys(waiting).length === 0) return
    const change = waiting
    waiting = {}
    underWay = underWay.then(() => save(change)).then(() => { again = 0 }, (error: unknown) => {
      failed(error)
      // What failed goes again with the value of now. A newer one may already have gone to be saved, and the old one must not be written after it.
      for (const key of Object.keys(change) as (keyof KeptSettings)[]) if (!(key in waiting)) Object.assign(waiting, { [key]: now[key] })
      // With a timer set there is a newer change, which is written soon anyway.
      if (again >= TRIES_AGAIN || timer !== undefined) return
      again++
      wait(AGAIN_AFTER_MS)
    })
  }

  // Closing the window right after a change must not lose it.
  addEventListener('pagehide', write)

  return {
    get: () => now,
    set(change) {
      const fresh = Object.entries(change).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(now[key as keyof KeptSettings]))
      if (fresh.length === 0) return
      now = { ...now, ...Object.fromEntries(fresh) }
      waiting = { ...waiting, ...Object.fromEntries(fresh) }
      again = 0 // A new change gets its own tries, also after the ones before were given up.
      wait(SAVE_AFTER_MS)
    },
    flush() {
      write()
      return underWay
    },
  }
}
