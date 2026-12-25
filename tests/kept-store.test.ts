import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createKeptStore } from '../src/renderer/kept-store'
import { FIRST_KEPT, type KeptSettings } from '../src/shared/kept'

/** What a window has and Node has not: listeners on the window itself. */
let onWindow: { type: string; listener: () => void }[]
const closeWindow = () => { for (const l of onWindow) if (l.type === 'pagehide') l.listener() }

beforeEach(() => {
  vi.useFakeTimers()
  onWindow = []
  vi.stubGlobal('addEventListener', (type: string, listener: () => void) => { onWindow.push({ type, listener }) })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** A store whose saves work until `disk.broken` is set. */
function open(first: KeptSettings = FIRST_KEPT) {
  const disk = { broken: false, written: [] as Partial<KeptSettings>[], tries: 0, warnings: [] as unknown[] }
  const store = createKeptStore(first, async (change) => {
    disk.tries++
    if (disk.broken) throw new Error('EBUSY')
    disk.written.push(change)
  }, (error) => disk.warnings.push(error))
  return { store, disk }
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('createKeptStore', () => {
  it('holds a change at once and writes it a moment later, and nothing but the change', async () => {
    const { store, disk } = open()
    store.set({ loopScans: 40 })
    expect(store.get()).toEqual({ ...FIRST_KEPT, loopScans: 40 })
    await later(200)
    expect(disk.written).toEqual([])
    await later(100)
    expect(disk.written).toEqual([{ loopScans: 40 }])
  })

  it('writes changes that follow each other in one go, with the last value of each', async () => {
    const { store, disk } = open()
    store.set({ loopScans: 40 })
    await later(100)
    store.set({ loopScans: 80, hiddenKinds: [] })
    await later(100)
    store.set({ tilt: { elevationDeg: 1.5, far: false } })
    await later(300)
    expect(disk.written).toEqual([{ loopScans: 80, hiddenKinds: [], tilt: { elevationDeg: 1.5, far: false } }])
  })

  it('writes nothing for a value that is what it was', async () => {
    const { store, disk } = open()
    store.set({ loopScans: FIRST_KEPT.loopScans, hiddenKinds: [...FIRST_KEPT.hiddenKinds], tilt: { ...FIRST_KEPT.tilt } })
    await later(1000)
    expect(disk.tries).toBe(0)
    store.set({ loopScans: 20, tilt: { ...FIRST_KEPT.tilt } })
    await later(1000)
    expect(disk.written).toEqual([{ loopScans: 20 }])
  })

  it('writes at once when the window is about to close, and waits for the save to end', async () => {
    const { store, disk } = open()
    store.set({ loopPerSecond: 12 })
    let done = false
    void store.flush().then(() => { done = true })
    expect(done).toBe(false)
    await later(0)
    expect(disk.written).toEqual([{ loopPerSecond: 12 }])
    expect(done).toBe(true)
    // Nothing is left to write a moment later.
    await later(1000)
    expect(disk.tries).toBe(1)
  })

  it('writes at once when the page goes away', async () => {
    const { store, disk } = open()
    store.set({ stormParts: ['tracks'] })
    closeWindow()
    await later(0)
    expect(disk.written).toEqual([{ stormParts: ['tracks'] }])
  })

  it('tries a failed save again a few times, then with the next change, and tells of each failure', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set({ loopScans: 40 })
    await later(250)
    expect(disk.tries).toBe(1)
    await later(6000)
    expect(disk.tries).toBe(4)
    await later(60_000)
    expect(disk.tries).toBe(4)
    expect(disk.warnings).toHaveLength(4)
    // What failed goes along with the next change.
    disk.broken = false
    store.set({ loopPerSecond: 3 })
    await later(250)
    expect(disk.written).toEqual([{ loopScans: 40, loopPerSecond: 3 }])
  })

  it('does not write an old value over a newer one after a failure', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set({ loopScans: 40 })
    await later(250)
    disk.broken = false
    store.set({ loopScans: 80 })
    await later(250)
    expect(disk.written).toEqual([{ loopScans: 80 }])
    await later(10_000)
    expect(disk.written).toEqual([{ loopScans: 80 }])
  })

  it('does not write an old value over a newer one when the failure only comes after the newer one was sent', async () => {
    const written: Partial<KeptSettings>[] = []
    let tries = 0
    // The first save takes 400 ms to fail, as with a file that another program holds.
    const store = createKeptStore(FIRST_KEPT, async (change) => {
      if (++tries === 1) {
        await new Promise((done) => setTimeout(done, 400))
        throw new Error('EBUSY')
      }
      written.push(change)
    }, () => {})
    store.set({ loopScans: 20, loopHoldS: 3 })
    await later(300)
    store.set({ loopScans: 80 })
    await later(10_000)
    expect(written.at(-1)).toMatchObject({ loopScans: 80 })
    // What failed and was not changed since is still written.
    expect(written.some((change) => change.loopHoldS === 3)).toBe(true)
    expect(store.get()).toMatchObject({ loopScans: 80, loopHoldS: 3 })
  })

  it('resolves a flush also when the save fails, so that the window can close', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set({ loopScans: 40 })
    let done = false
    void store.flush().then(() => { done = true })
    await later(0)
    expect(done).toBe(true)
    expect(disk.warnings).toHaveLength(1)
  })
})
