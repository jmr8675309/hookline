import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { firstWindowPlace, isOnScreen, keptSettings, parseKept, placeKeeper, SMALLEST_WINDOW, USUAL_WINDOW, windowPlace, type Area, type WindowPlace } from '../src/main/kept-settings'
import { readJsonSurely, updateJson } from '../src/main/store'
import { FIRST_KEPT, type KeptSettings } from '../src/shared/kept'

const good: KeptSettings = {
  loopScans: 40, loopPerSecond: 17, loopHoldS: 2.5, hiddenKinds: ['severe', 'statement'], stormParts: ['tracks', 'weak'], tilt: { elevationDeg: 1.5, far: true },
  map: { site: 'KTLX', lon: -97.5, lat: 35.25, zoom: 8.5 },
}
const place = good.map!
/** Every value on its own, with things that are not as they should be. */
const BAD: { [K in keyof KeptSettings]: unknown[] } = {
  loopScans: [0, 15, -10, 81, '40', null, 10.5, [40], NaN, Infinity],
  loopPerSecond: [0, 31, -6, 6.5, '12', null, {}, NaN, Infinity],
  loopHoldS: [-0.5, 0.3, 3.5, '1', null, [1], NaN, Infinity],
  hiddenKinds: ['flood', null, 7, {}, ['hurricane'], ['flood', 'flood'], [null], [['flood']], ['constructor'], Array(10).fill('flood'), { 0: 'flood', length: 1 }],
  stormParts: ['tracks', null, {}, ['tornado'], ['weak', 'weak'], [undefined], ['toString'], Array(6).fill('weak')],
  tilt: [null, 0.5, '0.5', [], {}, { elevationDeg: 0.5 }, { far: false }, { elevationDeg: '0.5', far: false }, { elevationDeg: 0.5, far: 0 }, { elevationDeg: 91, far: false }, { elevationDeg: -91, far: false }, { elevationDeg: NaN, far: false }, { elevationDeg: Infinity, far: true }],
  map: [
    7, 'KTLX', [], {}, { ...place, site: 'ktlx' }, { ...place, site: 'KTLXX' }, { ...place, site: null }, { ...place, lon: '-97.5' }, { ...place, lon: 181 }, { ...place, lon: NaN },
    { ...place, lat: 91 }, { ...place, lat: -91 }, { ...place, lat: null }, { ...place, zoom: -1 }, { ...place, zoom: 25 }, { ...place, zoom: Infinity }, { ...place, zoom: undefined },
  ],
}

describe('parseKept', () => {
  it('gives the values of a first start when nothing was saved', () => {
    for (const nothing of [undefined, null, 7, 'kept', [], [good], {}]) expect(parseKept(nothing), JSON.stringify(nothing)).toEqual(FIRST_KEPT)
    expect(FIRST_KEPT).toMatchObject({ loopScans: 10, loopPerSecond: 6, loopHoldS: 0.5, hiddenKinds: ['flood'], stormParts: ['tracks', 'hail', 'rotation'], tilt: { elevationDeg: 0.5, far: false }, map: null })
  })

  it('accepts what the page saves, and drops anything besides', () => {
    expect(parseKept(good)).toEqual(good)
    expect(parseKept({ ...good, extra: 1, view: { simple: false } })).toEqual(good)
    expect(parseKept({ ...good, hiddenKinds: [], stormParts: [] })).toEqual({ ...good, hiddenKinds: [], stormParts: [] })
    expect(parseKept({ ...good, tilt: { elevationDeg: -0.2, far: false, extra: 1 } }).tilt).toEqual({ elevationDeg: -0.2, far: false })
    expect(parseKept({ ...good, map: { ...place, extra: 1 } }).map).toEqual(place)
    // Every whole speed from 1 to 30 a second, and a hold from none to 3 seconds in halves.
    for (let n = 1; n <= 30; n++) expect(parseKept({ loopPerSecond: n }).loopPerSecond).toBe(n)
    for (const s of [0, 0.5, 1, 1.5, 2, 2.5, 3]) expect(parseKept({ loopHoldS: s }).loopHoldS).toBe(s)
    // No radar was chosen yet.
    expect(parseKept({ ...good, map: null })).toEqual({ ...good, map: null })
    expect(parseKept({ map: null }, good).map).toBeNull()
  })

  it('puts lists in one order, so that the same choice is the same value', () => {
    expect(parseKept({ hiddenKinds: ['flood', 'tornado'], stormParts: ['weakRotation', 'tracks'] })).toMatchObject({ hiddenKinds: ['tornado', 'flood'], stormParts: ['tracks', 'weakRotation'] })
  })

  it('resets one damaged value and leaves every other as it was saved', () => {
    for (const key of Object.keys(BAD) as (keyof KeptSettings)[]) {
      for (const bad of BAD[key]) expect(parseKept({ ...good, [key]: bad }), `${key}: ${JSON.stringify(bad)}`).toEqual({ ...good, [key]: FIRST_KEPT[key] })
      const { [key]: _left, ...rest } = good
      expect(parseKept(rest), `without ${key}`).toEqual({ ...good, [key]: FIRST_KEPT[key] })
    }
  })

  it('takes nothing from the things every object has', () => {
    const made = Object.create({ loopScans: 80 }) as object
    expect(parseKept(made)).toEqual(FIRST_KEPT)
  })

  it('puts a change on top of what is held, and keeps what is held where the change is damaged', () => {
    expect(parseKept({ loopScans: 20 }, good)).toEqual({ ...good, loopScans: 20 })
    expect(parseKept({ loopScans: 15, tilt: { elevationDeg: 2.4, far: false } }, good)).toEqual({ ...good, tilt: { elevationDeg: 2.4, far: false } })
    for (const nothing of [undefined, null, 'x', []]) expect(parseKept(nothing, good)).toEqual(good)
  })
})

describe('keptSettings', () => {
  /** A file that can be slow or unreadable. */
  function disk(first: unknown = undefined) {
    const d = { held: first, written: [] as KeptSettings[], reads: 0, busy: false, release: () => {} }
    const kept = keptSettings(
      async () => {
        d.reads++
        if (d.busy) throw new Error('EBUSY')
        return d.held
      },
      async (all) => {
        d.written.push(all)
        d.held = all
      },
    )
    return { d, kept }
  }

  it('reads the file once and holds it from then on', async () => {
    const { d, kept } = disk(good)
    expect(await kept.load()).toEqual(good)
    expect(await kept.load()).toEqual(good)
    expect(d.reads).toBe(1)
  })

  it('writes everything with each change, so that two changes in a row both stay', async () => {
    const { d, kept } = disk({ loopScans: 40 })
    // Both are asked for before the file has been read.
    await Promise.all([kept.save({ loopPerSecond: 12 }), kept.save({ hiddenKinds: [] })])
    expect(d.written.at(-1)).toEqual({ ...FIRST_KEPT, loopScans: 40, loopPerSecond: 12, hiddenKinds: [] })
    expect(d.reads).toBe(1)
    expect(await kept.load()).toEqual(d.written.at(-1))
  })

  it('writes nothing while the file cannot be read, and reads it again for the next change', async () => {
    const { d, kept } = disk(good)
    d.busy = true
    await expect(kept.load()).rejects.toThrow('EBUSY')
    await expect(kept.save({ loopScans: 20 })).rejects.toThrow('EBUSY')
    expect(d.written).toEqual([])
    d.busy = false
    await kept.save({ loopScans: 20 })
    expect(d.written).toEqual([{ ...good, loopScans: 20 }])
  })

  it('does not take over what a page sends that is not as it should be', async () => {
    const { d, kept } = disk(good)
    await kept.save({ loopScans: 1e9, tilt: 'up', stormParts: ['tracks'], evil: true })
    expect(d.written).toEqual([{ ...good, stormParts: ['tracks'] }])
  })

  it('sits in the settings file beside the other settings', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'hookline-kept-test-'))
    onTestFinished(() => rm(folder, { recursive: true, force: true }))
    const path = join(folder, 'settings.json')
    await updateJson(path, { lastSite: 'KTLX', colors: { opacity: 0.5 } })
    const open = () => keptSettings(async () => ((await readJsonSurely(path)) as { kept?: unknown } | null)?.kept, (all) => updateJson(path, { kept: all }))
    await open().save({ loopScans: 80 })
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ lastSite: 'KTLX', colors: { opacity: 0.5 }, kept: { ...FIRST_KEPT, loopScans: 80 } })
    // As after a restart.
    expect(await open().load()).toEqual({ ...FIRST_KEPT, loopScans: 80 })
  })
})

describe('firstWindowPlace', () => {
  // The free part of the main screen: what the menu bar, the Dock or the taskbar leave. The Mac sizes are the usual
  // "looks like" sizes of each MacBook, less a menu bar of 38 (25 without a notch) and a Dock of about 70 units.
  const PC: Area = { x: 0, y: 0, width: 1920, height: 1040 }
  const MACBOOK_PRO_14: Area = { x: 0, y: 38, width: 1512, height: 874 }
  const MACBOOK_AIR_13: Area = { x: 0, y: 38, width: 1470, height: 848 }
  const OLDER_13: Area = { x: 0, y: 25, width: 1440, height: 805 }
  const inside = (window: Area, free: Area) => window.x >= free.x && window.y >= free.y && window.x + window.width <= free.x + free.width && window.y + window.height <= free.y + free.height

  it('is the usual size in the middle of a screen that has room for it', () => {
    expect(firstWindowPlace(PC)).toEqual({ x: 240, y: 70, ...USUAL_WINDOW })
    // A second screen as the main one, placed to the left and higher up.
    expect(firstWindowPlace({ x: -2560, y: -300, width: 2560, height: 1400 })).toEqual({ x: -2000, y: -50, ...USUAL_WINDOW })
  })

  it('is no taller or wider than the free part of a MacBook screen, so that the bar is not behind the Dock', () => {
    for (const free of [MACBOOK_PRO_14, MACBOOK_AIR_13, OLDER_13]) {
      const window = firstWindowPlace(free)
      expect(inside(window, free)).toBe(true)
      expect(window.height).toBe(free.height)
      expect(window.width).toBe(USUAL_WINDOW.width)
    }
    expect(firstWindowPlace(MACBOOK_PRO_14)).toEqual({ x: 36, y: 38, width: 1440, height: 874 })
  })

  it('gives a place that is kept for the next start, which the usual size on a MacBook was not', () => {
    for (const free of [PC, MACBOOK_PRO_14, MACBOOK_AIR_13, OLDER_13]) {
      const window = { ...firstWindowPlace(free), maximized: false }
      expect(windowPlace(window, [free])).toEqual(window)
    }
    // What happened before: the usual size, put in the middle of the whole screen, was refused at the next start.
    expect(windowPlace({ x: 36, y: 41, ...USUAL_WINDOW, maximized: false }, [MACBOOK_PRO_14])).toBeNull()
  })

  it('never goes under the smallest window, and keeps its title bar in reach on a screen smaller than that', () => {
    const tiny: Area = { x: 0, y: 25, width: 800, height: 500 }
    expect(firstWindowPlace(tiny)).toEqual({ x: 0, y: 25, ...SMALLEST_WINDOW })
  })
})

describe('windowPlace', () => {
  /** A screen of 1920 by 1080 with a taskbar of 40 at the bottom, and a second one to its left that is higher up. */
  const MAIN: Area = { x: 0, y: 0, width: 1920, height: 1040 }
  const LEFT: Area = { x: -2560, y: -300, width: 2560, height: 1400 }
  const window = { x: 100, y: 80, width: 1440, height: 900, maximized: false }

  it('gives back a window that is on a screen', () => {
    expect(windowPlace(window, [MAIN])).toEqual(window)
    expect(windowPlace({ ...window, maximized: true, extra: 1 }, [MAIN])).toEqual({ ...window, maximized: true })
    expect(windowPlace({ ...window, x: -2000, y: -200 }, [MAIN, LEFT])).toEqual({ ...window, x: -2000, y: -200 })
  })

  it('accepts a window against the edges of a screen, where Windows lets it reach a little past them', () => {
    // The left half of the screen, as snapped by Windows.
    expect(windowPlace({ x: -7, y: 0, width: 974, height: 1047, maximized: false }, [MAIN])).not.toBeNull()
    // Half out of the screen to the right and at the bottom, with the title bar still in reach.
    expect(windowPlace({ ...window, x: 1700, y: 990 }, [MAIN])).not.toBeNull()
    expect(windowPlace({ ...window, x: -1300 }, [MAIN])).not.toBeNull()
  })

  it('gives null for a window that is off every screen, as after a monitor was taken away', () => {
    expect(windowPlace({ ...window, x: -2000, y: -200 }, [MAIN])).toBeNull()
    expect(windowPlace({ ...window, x: 50_000 }, [MAIN, LEFT])).toBeNull()
    expect(windowPlace({ ...window, y: 5000 }, [MAIN, LEFT])).toBeNull()
    expect(windowPlace(window, [])).toBeNull()
  })

  it('gives null when the title bar could not be taken hold of', () => {
    // Above the screen.
    expect(windowPlace({ ...window, y: -60 }, [MAIN])).toBeNull()
    // Only a sliver in sight at the side, or below the taskbar.
    expect(windowPlace({ ...window, x: 1850 }, [MAIN])).toBeNull()
    expect(windowPlace({ ...window, x: -1400 }, [MAIN])).toBeNull()
    expect(windowPlace({ ...window, y: 1020 }, [MAIN])).toBeNull()
  })

  it('gives null for a window that is larger than the screen it would be on', () => {
    const large = { x: -2500, y: -250, width: 2400, height: 1300, maximized: false }
    expect(windowPlace(large, [MAIN, LEFT])).toEqual(large)
    expect(windowPlace({ ...large, x: 10, y: 10 }, [MAIN])).toBeNull()
  })

  it('gives null for anything that is not a place, or is smaller than the window can be', () => {
    const bad: unknown[] = [
      undefined, null, 7, 'window', [], {}, { ...window, x: '100' }, { ...window, x: 100.5 }, { ...window, y: null }, { ...window, y: NaN }, { ...window, width: Infinity },
      { ...window, height: undefined }, { ...window, maximized: 1 }, { ...window, maximized: undefined }, { ...window, width: 899 }, { ...window, height: 599 }, { ...window, width: -1440 }, [100, 80, 1440, 900],
    ]
    for (const saved of bad) expect(windowPlace(saved, [MAIN]), JSON.stringify(saved)).toBeNull()
    expect(windowPlace({ ...window, width: 900, height: 600 }, [MAIN])).not.toBeNull()
  })

  it('judges a place by the screen that holds its top edge', () => {
    expect(isOnScreen({ x: 0, y: 0, width: 900, height: 600 }, [MAIN])).toBe(true)
    expect(isOnScreen({ x: 0, y: -17, width: 900, height: 600 }, [MAIN])).toBe(false)
    expect(isOnScreen({ x: 0, y: 1000, width: 900, height: 600 }, [MAIN])).toBe(true)
    expect(isOnScreen({ x: 0, y: 1001, width: 900, height: 600 }, [MAIN])).toBe(false)
    expect(isOnScreen({ x: 1800, y: 0, width: 900, height: 600 }, [MAIN])).toBe(true)
    expect(isOnScreen({ x: 1801, y: 0, width: 900, height: 600 }, [MAIN])).toBe(false)
  })
})

describe('placeKeeper', () => {
  const at = (x: number): WindowPlace => ({ x, y: 80, width: 1440, height: 900, maximized: false })
  /** A file whose writes fail while `broken` is set. */
  function open(first: WindowPlace | null) {
    const disk = { broken: false, written: [] as WindowPlace[], warnings: 0 }
    const keep = placeKeeper(first, async (place) => {
      if (disk.broken) throw new Error('EBUSY')
      disk.written.push(place)
    }, () => { disk.warnings++ })
    return { disk, keep }
  }
  const settle = () => new Promise((done) => setTimeout(done))

  it('writes a new place once, and not the place that the file already holds', async () => {
    const { disk, keep } = open(at(100))
    keep(at(100))
    keep(at(200))
    keep(at(200))
    keep({ ...at(200), maximized: true })
    await settle()
    expect(disk.written).toEqual([at(200), { ...at(200), maximized: true }])
    const fresh = open(null)
    fresh.keep(at(100))
    expect(fresh.disk.written).toEqual([at(100)])
  })

  it('writes a place again whose write failed, also when the window has not moved since', async () => {
    const { disk, keep } = open(at(100))
    disk.broken = true
    keep(at(200))
    await settle()
    expect(disk.warnings).toBe(1)
    // As when the window closes: the same place once more.
    disk.broken = false
    keep(at(200))
    await settle()
    expect(disk.written).toEqual([at(200)])
    keep(at(200))
    expect(disk.written).toEqual([at(200)])
  })

  it('writes the place again that the file held, when the window is back there after a failed write', async () => {
    const { disk, keep } = open(at(100))
    disk.broken = true
    keep(at(200))
    await settle()
    disk.broken = false
    keep(at(100))
    expect(disk.written).toEqual([at(100)])
  })

  it('does not take a newer place for unwritten when an older write fails', async () => {
    const written: WindowPlace[] = []
    let fail: (error: Error) => void = () => {}
    const keep = placeKeeper(null, (place) => (written.length === 0 && place.x === 200 ? new Promise((_done, reject) => { fail = reject }) : Promise.resolve(void written.push(place))), () => {})
    keep(at(200))
    keep(at(300))
    fail(new Error('EBUSY'))
    await settle()
    keep(at(300))
    expect(written).toEqual([at(300)])
  })
})
