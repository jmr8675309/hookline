import { describe, expect, it } from 'vitest'
import type { Moment, MomentSweep, Tilt } from '../src/core/types'
import { DecoderStoppedError } from '../src/main/decode-pool'
import { BadScanError } from '../src/main/feeds/level2'
import type { LiveTilts } from '../src/core/live-scan'
import { RadarService, type RadarDeps } from '../src/main/radar-service'
import type { RadarStatus } from '../src/shared/api'

const sweep = { moment: 'REF' } as MomentSweep
const tilts: Tilt[] = [{ elevationDeg: 0.5, byMoment: { REF: sweep } }]
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function setup(over: Partial<RadarDeps> = {}) {
  const seen: RadarStatus[] = []
  const waits: { ms: number; run: () => void; cancelled: boolean }[] = []
  const calls = { fetch: 0 }
  const service = new RadarService({
    latestKey: async (site) => `${site}-1`,
    fetchScan: async (key) => { calls.fetch++; return new TextEncoder().encode(key) },
    decode: async () => ({ startMs: 5, tilts, velocities: [] }),
    olderKey: async () => null,
    nowMs: () => 1000,
    emit: (s) => seen.push(s),
    after: (ms, run) => { const w = { ms, run, cancelled: false }; waits.push(w); return () => { w.cancelled = true } },
    ...over,
  })
  const held = (id: string) => (service.onScreen()?.id === id ? service.onScreen()!.tilts[0]!.byMoment.REF : null)
  return { service, seen, waits, calls, held, last: () => seen.at(-1)! }
}

describe('a scan that is still being made', () => {
  const MIN = 60_000
  const START = Date.UTC(2026, 11, 24, 23)
  const at = (minutes: number) => START + minutes * MIN
  const key = (minutes: number) => `2026/12/24/KTLX/KTLX20261224_23${String(minutes).padStart(2, '0')}00_V06`
  const one = (moment: Moment, deg: number, startMs: number) => ({ moment, elevationDeg: deg, plannedDeg: deg, startMs }) as MomentSweep
  const tilt = (deg: number, startMs: number, moments: Moment[] = ['REF', 'VEL']): Tilt => ({ elevationDeg: deg, byMoment: Object.fromEntries(moments.map((m) => [m, one(m, deg, startMs)])) })
  const whole = (minutes: number) => {
    const tilts = [tilt(0.5, at(minutes)), tilt(0.9, at(minutes + 1))]
    return { startMs: at(minutes), tilts, velocities: [one('VEL', 0.5, at(minutes) - 1), ...tilts.map((t) => t.byMoment.VEL!)], antennaM: 389 }
  }
  const live = (minutes: number, tilts: Tilt[], more: Partial<LiveTilts> = {}): LiveTilts => ({ startMs: at(minutes), tilts, velocities: tilts.flatMap((t) => t.byMoment.VEL ?? []), circles: 1, finished: false, ...more })
  /** Start times of what is on screen, in minutes. */
  const shown = (t: { service: RadarService }) => t.service.onScreen()!.tilts.map((x) => Object.values(x.byMoment).map((s) => (s.startMs - START) / MIN))

  function follow(over: Partial<RadarDeps> = {}) {
    const now = { file: 0 as number | null, ms: at(6) }
    const t = setup({
      latestKey: async () => (now.file === null ? null : key(now.file)), decode: async (file) => whole(Number(new TextDecoder().decode(file).slice(-8, -6))),
      nowMs: () => now.ms, ...over,
    })
    return { ...t, now, check: async () => { t.waits.at(-1)!.run(); await settle() } }
  }

  it('appears circle by circle over the scan before, each time under another name', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    expect(t.last().scan).toMatchObject({ id: key(0) })
    expect(t.last().scan).not.toHaveProperty('live')
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6), ['REF'])]))
    expect(t.last()).toMatchObject({ problem: null, loading: false, scan: { live: true, startMs: at(6), antennaM: 389, tilts: [{ elevationDeg: 0.5, moments: ['REF', 'VEL'] }, { elevationDeg: 0.9 }] } })
    const first = t.last().scan!.id
    expect(shown(t)).toEqual([[6, 0], [1, 1]])
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    expect(shown(t)).toEqual([[6, 6], [1, 1]])
    expect(t.last().scan!.id).not.toBe(first)
    for (const id of [first, t.last().scan!.id]) expect(id).toMatch(/^live\/KTLX\/\d+$/)
    expect(t.service.newestKey()).toBe(key(0)) // Loops go by files.
    expect(t.service.onScreen()!.velocities.map((s) => s.elevationDeg)).toEqual([0.5, 0.9]) // Each once.
  })

  it('gives way to its own file', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6)), tilt(0.9, at(7))], { finished: true }))
    expect(shown(t)).toEqual([[6, 6], [7, 7]])
    expect(t.last().scan).not.toHaveProperty('live')
    t.now.file = 6
    await t.check()
    expect(t.last()).toMatchObject({ problem: null, scan: { id: key(6) } })
    const seen = t.seen.length
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))])) // A late piece.
    expect(t.seen.length).toBe(seen)
    expect(t.service.onScreen()!.id).toBe(key(6))
  })

  it('never hides a newer file when it has stalled', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6), ['REF'])]))
    t.now.file = 12
    await t.check()
    expect(t.last().scan!.id).toBe(key(12))
    expect(shown(t)).toEqual([[12, 12], [13, 13]])
  })

  it('no longer says that it is being made after minutes without a new circle', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6), ['REF'])]))
    await t.check()
    expect(t.last().scan).toHaveProperty('live')
    t.now.ms += 4 * MIN
    await t.check()
    expect(t.last().scan).toMatchObject({ id: t.service.onScreen()!.id })
    expect(t.last().scan).not.toHaveProperty('live')
  })

  it('takes the file of the scan before when that comes later, and goes on from there', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    t.service.receive('KTLX', live(12, [tilt(0.5, at(12))]))
    expect(shown(t)).toEqual([[12, 12], [1, 1]]) // Scan 6 was cut off.
    const before = t.last().scan!.id
    t.now.file = 6
    await t.check()
    expect(shown(t)).toEqual([[12, 12], [7, 7]])
    expect(t.last().scan).toMatchObject({ live: true })
    expect(t.last().scan!.id).not.toBe(before)
    expect(t.last().problem).toBeNull()
    expect(t.service.newestKey()).toBe(key(6))
  })

  it('is shown alone while no file has loaded, and keeps a useless file off the screen', async () => {
    const t = follow({ decode: async () => { throw new Error('incomplete') } })
    t.service.select('KTLX')
    t.service.receive('KTLX', live(6, []))
    expect(t.seen).toHaveLength(1) // Nothing to see yet.
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    expect(t.last()).toMatchObject({ loading: true, scan: { live: true } })
    t.now.file = 6
    await settle()
    await t.check()
    expect(t.last()).toMatchObject({ loading: false, problem: null, scan: { startMs: at(6) } })
    expect(t.service.newestKey()).toBeNull()
    t.now.file = 12 // Newer than the pieces, and also broken.
    await t.check()
    expect(t.last().problem).toMatch(/damaged.*earlier/)
  })

  it('no longer says that the feed cannot be reached once pieces of a new scan come', async () => {
    let down = false
    const t = follow({ latestKey: async () => { if (down) throw new Error('offline'); return key(0) } })
    t.service.select('KTLX')
    await settle()
    down = true
    await t.check()
    expect(t.last().problem).toMatch(/could not reach/i)
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    expect(t.last()).toMatchObject({ problem: null, scan: { live: true } })
  })

  it('says nothing about scan files that fail while pieces keep coming, and says it again when they stop', async () => {
    let down = false
    const t = follow({ latestKey: async () => { if (down) throw new Error('offline'); return key(0) } })
    t.service.select('KTLX')
    await settle()
    down = true
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    await t.check()
    expect(t.last()).toMatchObject({ problem: null, scan: { live: true } })
    t.now.ms += 4 * MIN // Nothing has come for longer than the slowest turn of the dish.
    await t.check()
    expect(t.last().problem).toMatch(/could not reach/i)
    expect(t.last().scan).not.toHaveProperty('live')
  })

  it('looks for the scan files at once when pieces come after a long outage', async () => {
    let down = true
    let lists = 0
    const t = follow({ latestKey: async () => { lists++; if (down) throw new Error('offline'); return key(0) } })
    t.service.select('KTLX')
    await settle()
    await t.check()
    await t.check()
    expect(t.waits.at(-1)!.ms).toBe(120_000) // It has failed three times.
    down = false
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    await settle()
    expect(lists).toBe(4)
    expect(t.service.newestKey()).toBe(key(0))
    expect(t.waits.at(-1)!.ms).toBe(30_000)
    expect(t.waits.at(-2)).toMatchObject({ ms: 120_000, cancelled: true }) // So only one check runs on.
    // One failure is the usual pace already, so nothing is hurried then.
    down = true
    await t.check()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6)), tilt(0.9, at(7))]))
    await settle()
    expect(lists).toBe(5)
  })

  it('hurries only once for scan files that keep failing, however many pieces come', async () => {
    const SECOND = 1000
    let down = false
    const failedAt: number[] = []
    const timers: { dueMs: number; run: () => void; cancelled: boolean }[] = []
    const t = follow({
      latestKey: async () => { if (!down) return key(0); failedAt.push((t.now.ms - at(6)) / SECOND); throw new Error('offline') },
      after: (ms, run) => { const timer = { dueMs: t.now.ms + ms, run, cancelled: false }; timers.push(timer); return () => { timer.cancelled = true } },
    })
    /** Lets the clock run, with a piece of the scan every ten seconds. */
    const pass = async (seconds: number) => {
      for (const end = t.now.ms + seconds * SECOND; t.now.ms < end; ) {
        t.now.ms += 10 * SECOND
        const due = timers.filter((timer) => !timer.cancelled && timer.dueMs <= t.now.ms)
        for (const timer of due) timers.splice(timers.indexOf(timer), 1)
        for (const timer of due) timer.run()
        await settle()
        t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
        await settle()
      }
    }
    t.service.select('KTLX')
    await settle()
    down = true
    await pass(30 * 60)
    const gaps = failedAt.slice(1).map((s, i) => s - failedAt[i]!)
    expect(gaps).toEqual([30, 0, 30, 60, 120, 240, 300, 300, 300, 300]) // The one hurry is the 0.
    expect(t.last().problem).toBeNull() // The pieces are new, so nothing is said meanwhile.

    // Once the files have answered, the next outage is hurried once again.
    down = false
    await pass(5 * 60)
    down = true
    failedAt.length = 0
    await pass(3 * 60)
    expect(failedAt.slice(1).map((s, i) => s - failedAt[i]!)).toEqual([30, 0, 30, 60])
  })

  it('of another site is ignored', async () => {
    const t = follow()
    t.service.select('KTLX')
    await settle()
    const seen = t.seen.length
    t.service.receive('KVNX', live(6, [tilt(0.5, at(6))]))
    t.service.stop()
    t.service.receive('KTLX', live(6, [tilt(0.5, at(6))]))
    expect(t.seen.length).toBe(seen)
    expect(t.service.onScreen()).toBeNull()
  })
})

describe('RadarService', () => {
  it('reports loading, then the scan, then checks again in 30 seconds', async () => {
    const t = setup()
    t.service.select('KTLX')
    expect(t.last()).toEqual({ site: 'KTLX', scan: null, loading: true, problem: null, nowMs: 1000 })
    await settle()
    expect(t.last()).toMatchObject({ loading: false, problem: null, scan: { id: 'KTLX-1', startMs: 5, tilts: [{ elevationDeg: 0.5, moments: ['REF'] }] } })
    expect(t.held('KTLX-1')).toBe(sweep)
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('does not download a scan it already has', async () => {
    const t = setup()
    t.service.select('KTLX')
    await settle()
    t.waits.at(-1)!.run()
    await settle()
    expect(t.calls.fetch).toBe(1)
    expect(t.last().scan!.id).toBe('KTLX-1')
  })

  it('keeps the last good scan when a newer file is damaged, and moves on to the next', async () => {
    let n = 1
    const t = setup({
      latestKey: async () => `KTLX-${n}`,
      decode: async (file) => {
        if (new TextDecoder().decode(file) === 'KTLX-2') throw new Error('A radial is cut off')
        return { startMs: n, tilts, velocities: [] }
      },
    })
    t.service.select('KTLX')
    await settle()
    n = 2
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last().scan!.id).toBe('KTLX-1')
    expect(t.last().problem).toMatch(/damaged/i)
    expect(t.held('KTLX-1')).toBe(sweep)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.calls.fetch).toBe(2) // The damaged file is not fetched again.
    n = 3
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last()).toMatchObject({ problem: null, scan: { id: 'KTLX-3' } })
  })

  it('starts from an earlier scan when the newest is unusable', async () => {
    const scans = ['KTLX-1', 'KTLX-2', 'KTLX-3']
    const t = setup({
      latestKey: async (_site, _signal, before) => scans.filter((k) => !before || k < before).at(-1) ?? null,
      decode: async (file) => {
        if (new TextDecoder().decode(file) !== 'KTLX-1') throw new Error('incomplete')
        return { startMs: 1, tilts, velocities: [] }
      },
    })
    t.service.select('KTLX')
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: expect.stringMatching(/earlier one/) })
    t.waits.at(-1)!.run()
    await settle()
    expect(t.calls.fetch).toBe(3) // Nothing is downloaded twice.
    expect(t.last().problem).toMatch(/earlier one/)
  })

  it('gives up after a few unusable scans and waits for a new one', async () => {
    let n = 50
    const t = setup({
      latestKey: async (_site, _signal, before) => `KTLX-${before ? Number(before.slice(5)) - 1 : n}`,
      decode: async () => { throw new Error('incomplete') },
    })
    t.service.select('KTLX')
    for (let i = 0; i < 8; i++) await settle()
    expect(t.calls.fetch).toBe(12)
    expect(t.last()).toMatchObject({ scan: null, loading: false, problem: expect.stringMatching(/waiting/i) })
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('backs off to 5 minutes while the feed is down, then returns to 30 seconds', async () => {
    let down = true
    const t = setup({ latestKey: async () => { if (down) throw new Error('HTTP 503'); return 'KTLX-1' } })
    t.service.select('KTLX')
    const waits: number[] = []
    for (let i = 0; i < 6; i++) { await settle(); waits.push(t.waits.at(-1)!.ms); t.waits.at(-1)!.run() }
    await settle()
    expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 300_000, 300_000])
    expect(t.last().problem).toMatch(/could not reach/i)
    down = false
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last().problem).toBeNull()
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('says so when a site has no recent scans', async () => {
    const t = setup({ latestKey: async () => null })
    t.service.select('KTLX')
    await settle()
    expect(t.last()).toMatchObject({ scan: null, loading: false, problem: expect.stringMatching(/no scans/i) })
  })

  it('shows the last scan of a radar that has been down for days, and looks back only once', async () => {
    let searched = 0
    let newest: string | null = null
    const t = setup({ latestKey: async () => newest, olderKey: async () => { searched++; return 'KTLX-0' } })
    t.service.select('KTLX')
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-0' }, problem: expect.stringMatching(/offline/i), loading: false })
    t.waits.at(-1)!.run()
    await settle()
    expect(searched).toBe(1)
    expect(t.last().scan!.id).toBe('KTLX-0')
    newest = 'KTLX-1' // It is back.
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: null })
  })

  it('looks past the broken scans a radar sends as it fails', async () => {
    const t = setup({
      latestKey: async () => null,
      olderKey: async (_site, _signal, before) => `KTLX-${before ? Number(before.slice(5)) - 1 : 20}`,
      decode: async (file) => { if (new TextDecoder().decode(file) !== 'KTLX-13') throw new Error('incomplete'); return { startMs: 1, tilts, velocities: [] } },
    })
    t.service.select('KTLX')
    for (let i = 0; i < 8; i++) await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-13' }, problem: expect.stringMatching(/offline/i) })
  })

  it('tries only a few scans when one is already on screen', async () => {
    let n = 1
    const t = setup({
      latestKey: async (_site, _signal, before) => `KTLX-${before ? Number(before.slice(5)) - 1 : n}`,
      decode: async (file) => { if (new TextDecoder().decode(file) !== 'KTLX-1') throw new Error('incomplete'); return { startMs: 1, tilts, velocities: [] } },
    })
    t.service.select('KTLX')
    await settle()
    n = 9
    t.waits.at(-1)!.run()
    await settle()
    await settle()
    expect(t.calls.fetch).toBe(1 + 3)
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: expect.stringMatching(/earlier one/) })
  })

  it('does not look back when it already shows a scan', async () => {
    let searched = 0
    let newest: string | null = 'KTLX-1'
    const t = setup({ latestKey: async () => newest, olderKey: async () => { searched++; return 'KTLX-0' } })
    t.service.select('KTLX')
    await settle()
    newest = null
    t.waits.at(-1)!.run()
    await settle()
    expect(searched).toBe(0)
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: expect.stringMatching(/offline/i) })
  })

  it('still says the radar may be offline when its last scan is unusable, and looks again after a failed search', async () => {
    const bad = setup({ latestKey: async () => null, olderKey: async () => 'KTLX-0', decode: async () => { throw new Error('cut off') } })
    bad.service.select('KTLX')
    await settle()
    expect(bad.last()).toMatchObject({ scan: null, loading: false, problem: expect.stringMatching(/offline/i) })
    let tries = 0
    const down = setup({ latestKey: async () => null, olderKey: async () => { if (++tries === 1) throw new Error('HTTP 503'); return 'KTLX-0' } })
    down.service.select('KTLX')
    await settle()
    expect(down.last().problem).toMatch(/could not reach/i)
    down.waits.at(-1)!.run()
    await settle()
    expect(down.last().scan!.id).toBe('KTLX-0')
  })

  it('ignores a slow first site once a second is chosen', async () => {
    let release!: (key: string) => void
    let firstSignal: AbortSignal | undefined
    const t = setup({
      latestKey: (site, signal) => {
        if (site !== 'KTLX') return Promise.resolve(`${site}-1`)
        firstSignal = signal
        return new Promise((done) => (release = done))
      },
    })
    t.service.select('KTLX')
    t.service.select('KLOT')
    await settle()
    release('KTLX-1')
    await settle()
    expect(firstSignal!.aborted).toBe(true)
    expect(t.last()).toMatchObject({ site: 'KLOT', scan: { id: 'KLOT-1' } })
    expect(t.seen.filter((s) => s.site === 'KTLX' && s.scan)).toEqual([])
    expect(t.held('KTLX-1')).toBeNull()
  })

  it('stops checking after stop()', async () => {
    const t = setup()
    t.service.select('KTLX')
    await settle()
    t.service.stop()
    expect(t.waits.at(-1)!.cancelled).toBe(true)
  })

  it('skips a newest file that is not a scan at all', async () => {
    const t = setup({
      latestKey: async (_site, _signal, before) => (before ? 'KTLX-1' : 'KTLX-2'),
      fetchScan: async (key) => {
        if (key === 'KTLX-2') throw new BadScanError('Downloaded file is not a Level 2 scan')
        return new TextEncoder().encode(key)
      },
    })
    t.service.select('KTLX')
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: expect.stringMatching(/earlier one/) })
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('tries again at once when the decoder stops, without blaming the scan', async () => {
    let n = 0
    const t = setup({ decode: async () => { if (++n === 1) throw new DecoderStoppedError('out of memory'); return { startMs: 5, tilts, velocities: [] } } })
    t.service.select('KTLX')
    await settle()
    expect(t.last()).toMatchObject({ problem: null, scan: { id: 'KTLX-1' } })
  })

  it('keeps retrying a stopped decoder for a while, then moves to an earlier scan', async () => {
    const t = setup({
      latestKey: async (_site, _signal, before) => (before ? 'KTLX-1' : 'KTLX-2'),
      decode: async (file) => {
        if (new TextDecoder().decode(file) === 'KTLX-2') throw new DecoderStoppedError('took too long')
        return { startMs: 1, tilts, velocities: [] }
      },
    })
    t.service.select('KTLX')
    await settle()
    expect(t.last().scan).toBeNull()
    expect(t.last().problem).toMatch(/could not read/i)
    expect(t.last().problem).not.toMatch(/damaged|feed/i)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' } })
  })

  it('keeps the scan on screen when its own site is chosen again', async () => {
    let down = false
    const t = setup({ latestKey: async () => { if (down) throw new Error('HTTP 503'); return 'KTLX-1' } })
    t.service.select('KTLX')
    await settle()
    down = true
    const before = t.seen.length
    t.service.select('KTLX')
    expect(t.seen.length).toBe(before + 1) // A page that reloaded needs the current status.
    expect(t.last().scan!.id).toBe('KTLX-1')
    await settle()
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-1' }, problem: expect.stringMatching(/could not reach/i) })
    expect(t.held('KTLX-1')).toBe(sweep)
  })

  it('checks at once on refresh, and never runs two checks side by side', async () => {
    let listed = 0
    let release: (() => void) | undefined
    const t = setup({ latestKey: () => { listed++; return new Promise((done) => (release = () => done('KTLX-1'))) } })
    t.service.refresh() // Nothing chosen yet: nothing to do.
    t.service.select('KTLX')
    t.service.refresh()
    t.service.select('KTLX')
    expect(listed).toBe(1)
    release!()
    await settle()
    const waiting = t.waits.at(-1)!
    t.service.refresh()
    expect(waiting.cancelled).toBe(true)
    expect(listed).toBe(2)
  })

  it('reports the feed time with every status, so that ages stay right', async () => {
    let now = 1000
    const t = setup({ nowMs: () => now })
    t.service.select('KTLX')
    await settle()
    now = 31_000
    t.waits.at(-1)!.run() // Nothing new, but the page still needs the time.
    await settle()
    expect(t.last()).toMatchObject({ nowMs: 31_000, scan: { id: 'KTLX-1' } })
    now = 50_000
    t.service.select('KTLX') // The page reloaded: an old time would make the scan look newer.
    expect(t.last().nowMs).toBe(50_000)
  })

  it('finds good scans behind several broken ones, over as many checks as it takes', async () => {
    let newest = 1
    const good = new Set([1, 5])
    const t = setup({
      latestKey: async (_site, _signal, before) => `KTLX-${before ? Number(before.slice(5)) - 1 : newest}`,
      decode: async (file) => { if (!good.has(Number(new TextDecoder().decode(file).slice(5)))) throw new Error('incomplete'); return { startMs: 1, tilts, velocities: [] } },
    })
    t.service.select('KTLX')
    await settle()
    newest = 9 // The PC slept. 6 to 9 are broken, 5 is good.
    for (let i = 0; i < 2; i++) { t.waits.at(-1)!.run(); await settle(); await settle() }
    expect(t.last()).toMatchObject({ scan: { id: 'KTLX-5' }, problem: expect.stringMatching(/earlier one/) })
    const fetched = t.calls.fetch
    t.waits.at(-1)!.run()
    await settle()
    expect(t.calls.fetch).toBe(fetched)
  })

  it('goes back to the usual pace when asked to look again', async () => {
    const t = setup({ latestKey: async () => { throw new Error('offline') } })
    t.service.select('KTLX')
    for (let i = 0; i < 5; i++) { await settle(); if (i < 4) t.waits.at(-1)!.run() }
    expect(t.waits.at(-1)!.ms).toBe(300_000)
    t.service.refresh()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('does not call a scan damaged when only the decoder failed', async () => {
    const t = setup({
      latestKey: async (_site, _signal, before) => (before ? null : 'KTLX-2'),
      decode: async () => { throw new DecoderStoppedError('took too long') },
    })
    t.service.select('KTLX')
    await settle()
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last().problem).toMatch(/could not read the newest scan/i)
    expect(t.last().problem).not.toMatch(/damaged/i)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last().problem).not.toMatch(/damaged/i)
  })

  it('tries again soon when the PC wakes up during a check that then fails', async () => {
    let fail!: () => void
    const t = setup({ latestKey: () => new Promise((_done, reject) => (fail = () => reject(new Error('offline')))) })
    t.service.select('KTLX')
    for (let i = 0; i < 5; i++) { fail(); await settle(); if (i < 4) t.waits.at(-1)!.run() }
    expect(t.waits.at(-1)!.ms).toBe(300_000)
    t.waits.at(-1)!.run()
    t.service.refresh()
    fail()
    await settle()
    expect(t.waits.at(-1)!.ms).toBeLessThanOrEqual(2000)
    t.waits.at(-1)!.run()
    fail()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(30_000) // Then the usual pace, from the start.
  })

  it('passes on the antenna height', async () => {
    const t = setup({ decode: async () => ({ startMs: 5, tilts, velocities: [], antennaM: 389 }) })
    t.service.select('KTLX')
    await settle()
    expect(t.last().scan!.antennaM).toBe(389)
  })

  // Every place where work can be under way when the user moves on.
  const stages = ['latestKey', 'fetchScan', 'decode'] as const
  for (const stage of stages) for (const outcome of ['finishes', 'fails', 'stops'] as const) for (const move of ['another site', 'stop'] as const) {
    it(`${move} while ${stage} is under way: the old site stays silent when it ${outcome}`, async () => {
      let settleOld!: () => void
      const good = { latestKey: 'KTLX-1', fetchScan: new Uint8Array(1), decode: { startMs: 5, tilts, velocities: [] } }[stage]
      let held = false
      const calls: string[] = []
      const t = setup({
        latestKey: async (site) => { calls.push('latestKey ' + site); return site + '-1' },
        fetchScan: async (key) => { calls.push('fetchScan ' + key); return new Uint8Array(1) },
        decode: async () => { calls.push('decode'); return { startMs: 5, tilts, velocities: [] } },
        [stage]: () => {
          if (held) return Promise.resolve(stage === 'latestKey' ? 'KLOT-1' : good)
          held = true
          return new Promise((done, fail) => {
            settleOld = () => outcome === 'finishes' ? done(good) : fail(outcome === 'stops' ? new DecoderStoppedError('x') : new Error('x'))
          })
        },
      })
      t.service.select('KTLX')
      await settle()
      if (move === 'stop') t.service.stop()
      else t.service.select('KLOT')
      await settle()
      const [seen, waits, called] = [t.seen.length, t.waits.length, calls.length]
      settleOld()
      await settle()
      expect([t.seen.length, t.waits.length, calls.length]).toEqual([seen, waits, called])
      expect(t.held('KTLX-1')).toBeNull()
      if (move !== 'stop') expect(t.last()).toMatchObject({ site: 'KLOT', scan: { id: 'KLOT-1' } })
    })
  }
})
