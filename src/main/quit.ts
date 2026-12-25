/**
 * A listener for the app's `will-quit`, which comes on every way of quitting. It holds the quit
 * back until the writes that are under way are finished, then calls `quit` to go on with it.
 * After `limitMs` it goes on without them: a write that hangs, as on a network folder that is
 * gone, must never keep the app from quitting.
 *
 * `quit` brings `will-quit` once more. That one, and any after it, is let through.
 */
export function quitAfterWrites(settled: () => Promise<unknown>, quit: () => void, limitMs: number): (event: { preventDefault(): void }) => void {
  let state: 'open' | 'waiting' | 'done' = 'open'
  return (event) => {
    if (state === 'done') return
    event.preventDefault()
    // Asked to quit again while it waits, as with Cmd+Q pressed twice. One wait is enough.
    if (state === 'waiting') return
    state = 'waiting'
    const go = () => {
      if (state === 'done') return
      state = 'done'
      clearTimeout(limit)
      quit()
    }
    const limit = setTimeout(go, limitMs)
    void settled().then(go, go)
  }
}
