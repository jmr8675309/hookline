/**
 * A listener for the app's `will-quit`, which comes on every way of quitting the app itself. It
 * holds the quit back until the writes that are under way are finished, then calls `quit` to go
 * on with it. After `limitMs` it goes on without them: a write that hangs, as on a network folder
 * that is gone, must never keep the app from quitting.
 *
 * `will-quit` does not come when Windows shuts down, restarts or logs the user out (Electron's
 * documentation of the event, docs/api/app.md). A write that is under way then can still be cut off.
 *
 * `quit` brings `will-quit` once more. That one, and any after it, is let through.
 *
 * `quit` is never called in the turn in which `will-quit` came, only in a later one. Electron
 * ignores a quit that is asked for while it is still sending `will-quit` (`Browser::Quit` in its
 * shell/browser/browser.cc starts with `if (is_quitting_) return;`), and with no write under way
 * the wait below is over before Electron has the answer of this listener. That happens when
 * Electron goes on with a quit by itself after the window has gone: with Cmd+Q pressed twice
 * while the page is slow to save, and after the page has crashed.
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
      setImmediate(quit)
    }
    const limit = setTimeout(go, limitMs)
    void settled().then(go, go)
  }
}
