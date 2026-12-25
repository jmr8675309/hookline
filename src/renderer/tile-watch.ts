const SLOW_MS = 20_000
const FIRST_RELOAD_MS = 60_000
const MAX_RELOAD_MS = 300_000

/**
 * Notices map tiles that never come. A host that accepts requests but does not
 * answer causes no error. A slow connection looks the same at first, so the map is
 * only asked for again after a long silence, and less often each time.
 */
export class TileWatch {
  private lastMs: number
  private reloadedMs: number
  private reloadAfterMs = FIRST_RELOAD_MS

  constructor(nowMs: number) {
    this.lastMs = this.reloadedMs = nowMs
  }

  arrived(nowMs: number): void {
    this.lastMs = this.reloadedMs = nowMs
  }

  /** `due`: some tiles are still missing. Call this every few seconds. */
  look(nowMs: number, due: boolean, moving: boolean): 'fine' | 'slow' | 'reload' {
    if (!due) this.reloadAfterMs = FIRST_RELOAD_MS
    if (!due || moving) this.arrived(nowMs)
    if (nowMs - this.reloadedMs > this.reloadAfterMs) {
      this.reloadedMs = nowMs
      this.reloadAfterMs = Math.min(this.reloadAfterMs * 2, MAX_RELOAD_MS)
      return 'reload'
    }
    return nowMs - this.lastMs > SLOW_MS ? 'slow' : 'fine'
  }
}
