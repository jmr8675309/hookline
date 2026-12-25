import type { ColorSettings } from '../core/color-settings'

/** How long after the last change the colors are written to disk. Dragging in a color picker changes them many times a second. */
const SAVE_AFTER_MS = 250
/** A save that failed is tried again this much later, this many times. After that, at the next change and when the window closes. */
const AGAIN_AFTER_MS = 2000
const TRIES_AGAIN = 3
const MOST_STEPS = 100
/** What problem() says while a save has failed and none has worked since. */
export const NOT_SAVED = 'These colors could not be saved yet. Hookline keeps trying.'

export interface ColorStore {
  get(): ColorSettings
  /**
   * Shows these colors at once and saves them shortly after. `step` names what is being
   * changed, such as one stop's color: changes with one name that follow each other are
   * undone together, until endStep() is called or something else is changed. The same
   * settings object again changes nothing.
   */
  set(next: ColorSettings, step?: string): void
  undo(): void
  canUndo(): boolean
  /** Does again what undo() took back. A change made after an undo leaves nothing to do again. */
  redo(): void
  canRedo(): boolean
  /** The picker closed or the slider was let go: the next change is a new step for undo, whatever its name. */
  endStep(): void
  /** A sentence for the user while the colors on screen are not safely on disk. Null when all is well. */
  problem(): string | null
  /**
   * While a reason is set nothing is written, and problem() gives the reason. This is for a
   * start at which the saved colors could not be read: writing then would replace them.
   * Setting null lets changes be written again, a moment later.
   */
  hold(reason: string | null): void
  /** Takes on colors that were read late. They are on disk already, so nothing is written, and there is nothing to undo. */
  adopt(settings: ColorSettings): void
  /** Writes at once what is waiting to be written, and resolves when no save is under way any more, whether it worked or not. For a window that is about to close. */
  flush(): Promise<void>
  /** Called after every change, when problem() changes, and at once. */
  watch(listener: () => void): void
}

/** The colors in use, with undo for as long as the window is open. `failed` hears of every save that did not work. */
export function createColorStore(first: ColorSettings, save: (settings: ColorSettings) => Promise<void>, failed: (error: unknown) => void): ColorStore {
  let now = first
  let before: ColorSettings[] = []
  let after: ColorSettings[] = []
  /** The name of the step that further changes still belong to. */
  let open: string | null = null
  const listeners: (() => void)[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  /** What is on screen has not been written, as far as is known. */
  let unwritten = false
  /** A save failed, and none has worked since. */
  let unsaved = false
  /** How often a failed save was tried again since the last change. */
  let again = 0
  let held: string | null = null
  /** Counts the saves, so that the answer to an older one is not taken for the answer to the newest. */
  let sent = 0
  let underWay = 0

  /** Whoever waits for the saves under way to end. */
  const idle: (() => void)[] = []
  const tell = () => { for (const listener of listeners) listener() }
  const problem = () => held ?? (unsaved ? NOT_SAVED : null)
  const wait = (ms: number) => {
    clearTimeout(timer)
    timer = setTimeout(write, ms)
  }

  function write(): void {
    clearTimeout(timer)
    timer = undefined
    if (held !== null || !unwritten) return
    const [mine, written] = [++sent, now]
    const done = (error?: { why: unknown }) => {
      underWay--
      if (underWay === 0) for (const go of idle.splice(0)) go()
      if (error) failed(error.why)
      if (mine !== sent) return // A newer save is under way, and its answer is the one that counts.
      const was = problem()
      unsaved = error !== undefined
      if (!error) {
        again = 0
        if (now === written) unwritten = false
      } else if (again < TRIES_AGAIN && timer === undefined) {
        // With a timer set there is a newer change, which is written soon anyway.
        again++
        wait(AGAIN_AFTER_MS)
      }
      if (problem() !== was) tell()
    }
    underWay++
    let answer: Promise<void>
    try {
      answer = save(written)
    } catch (why) {
      answer = Promise.reject(why)
    }
    answer.then(() => done(), (why: unknown) => done({ why }))
  }

  function show(next: ColorSettings): void {
    now = next
    unwritten = true
    again = 0 // A new change gets its own tries, also after the ones before were given up.
    wait(SAVE_AFTER_MS)
    tell()
  }

  // Closing the window right after a change must not lose it. A save that is waiting is sent
  // now, and so is one that was given up on. One that is under way needs nothing more.
  addEventListener('pagehide', () => { if (timer !== undefined || (unwritten && underWay === 0)) write() })

  return {
    get: () => now,
    set(next, step) {
      if (next === now) return
      if (step === undefined || step !== open) {
        before.push(now)
        if (before.length > MOST_STEPS) before.shift()
      }
      open = step ?? null
      after = []
      show(next)
    },
    undo() {
      const old = before.pop()
      if (!old) return
      after.push(now)
      open = null
      show(old)
    },
    canUndo: () => before.length > 0,
    redo() {
      const next = after.pop()
      if (!next) return
      before.push(now)
      open = null
      show(next)
    },
    canRedo: () => after.length > 0,
    endStep() { open = null },
    problem,
    hold(reason) {
      if (reason === held) return
      held = reason
      // Not at once: whoever lets go may be about to adopt() what was read, which must win.
      if (held === null && unwritten) wait(SAVE_AFTER_MS)
      tell()
    },
    adopt(settings) {
      before = []
      after = []
      open = null
      now = settings
      clearTimeout(timer)
      timer = undefined
      // The answer to a save that is still under way is about other colors now.
      sent++
      unwritten = unsaved = false
      again = 0
      tell()
    },
    flush() {
      if (timer !== undefined || (unwritten && underWay === 0)) write()
      return underWay === 0 ? Promise.resolve() : new Promise((done) => idle.push(done))
    },
    watch(listener) {
      listeners.push(listener)
      listener()
    },
  }
}
