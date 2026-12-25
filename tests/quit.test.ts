import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { quitAfterWrites } from '../src/main/quit'

/** A `will-quit` that counts how often it was held back. */
const quitEvent = () => {
  const event = { held: 0, preventDefault: () => { event.held++ } }
  return event
}
/** A write whose end the test decides. */
const write = () => {
  let finish!: () => void
  let fail!: (error: Error) => void
  const done = new Promise<void>((resolve, reject) => { [finish, fail] = [resolve, reject] })
  return { done, finish, fail }
}
/** The quit is handed to the turn after the one in which the wait was over. The clock of the tests puts that turn 1 ms later when the wait ended in a timer. */
const laterTurn = () => vi.advanceTimersByTimeAsync(1)

describe('quitting after the writes', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('holds the quit back until a late write has finished, then lets the next one through', async () => {
    const late = write()
    const quit = vi.fn()
    const onWillQuit = quitAfterWrites(() => late.done, quit, 3000)
    const first = quitEvent()
    onWillQuit(first)
    expect(first.held).toBe(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(quit).not.toHaveBeenCalled()
    late.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toHaveBeenCalledTimes(1)
    // The quit that it asked for itself.
    const second = quitEvent()
    onWillQuit(second)
    expect(second.held).toBe(0)
    // The time limit of the first one is gone with it.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('quits without a write that never ends, when the time is up', async () => {
    const quit = vi.fn()
    const onWillQuit = quitAfterWrites(() => new Promise(() => {}), quit, 3000)
    onWillQuit(quitEvent())
    await vi.advanceTimersByTimeAsync(2999)
    expect(quit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await laterTurn()
    expect(quit).toHaveBeenCalledTimes(1)
    const next = quitEvent()
    onWillQuit(next)
    expect(next.held).toBe(0)
  })

  it('waits once when it is asked to quit again while it waits', async () => {
    const late = write()
    const settled = vi.fn(() => late.done)
    const quit = vi.fn()
    const onWillQuit = quitAfterWrites(settled, quit, 3000)
    const [first, again] = [quitEvent(), quitEvent()]
    onWillQuit(first)
    onWillQuit(again)
    expect([first.held, again.held]).toEqual([1, 1])
    expect(settled).toHaveBeenCalledTimes(1)
    late.finish()
    await vi.advanceTimersByTimeAsync(5000)
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('quits when the wait for the writes fails, and only once when a write ends after the time was up', async () => {
    const failing = write()
    const quit = vi.fn()
    quitAfterWrites(() => failing.done, quit, 3000)(quitEvent())
    failing.fail(new Error('The disk is gone'))
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toHaveBeenCalledTimes(1)

    const slow = write()
    const quitSlow = vi.fn()
    quitAfterWrites(() => slow.done, quitSlow, 3000)(quitEvent())
    await vi.advanceTimersByTimeAsync(3000)
    slow.finish()
    await laterTurn()
    expect(quitSlow).toHaveBeenCalledTimes(1)
  })

  it('never goes on with the quit in the turn that holds it back, where Electron would ignore it', async () => {
    // As Electron: a quit asked for while it is still sending `will-quit` does nothing. And it is still
    // sending it while the promise jobs of the listener run, when no other code of the app is around it.
    let sending = true
    const quit = vi.fn(() => { if (sending) throw new Error('Asked to quit while will-quit was being sent') })
    const onWillQuit = quitAfterWrites(() => Promise.resolve(), quit, 3000)
    onWillQuit(quitEvent())
    for (let job = 0; job < 20; job++) await Promise.resolve()
    expect(quit).not.toHaveBeenCalled()
    sending = false
    await laterTurn()
    expect(quit).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(quit).toHaveBeenCalledTimes(1)
  })
})
