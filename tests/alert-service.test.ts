import { describe, expect, it } from 'vitest'
import { isActive } from '../src/core/alerts'
import { SleepClocks } from '../src/core/steady-time'
import { AlertService } from '../src/main/alert-service'
import type { AlertStatus } from '../src/shared/api'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const one = { type: 'FeatureCollection', features: [{ geometry: null, properties: { id: 'a', event: 'Tornado Warning', sent: '2026-12-24T22:00:00Z', ends: '2026-12-24T23:00:00Z' } }] }

function setup(replies: (() => Promise<Response>)[]) {
  const seen: AlertStatus[] = []
  const waits: { ms: number; run: () => void; cancelled: boolean }[] = []
  const urls: string[] = []
  /** `up`: the time since the PC was switched on, which goes on while it sleeps. */
  const pc = { wall: 100, steady: 0, up: 50_000 }
  const clocks = new SleepClocks(() => pc.up, { wall: () => pc.wall, steady: () => pc.steady })
  /**
   * The steady clock stands still meanwhile, as on Linux. `upStops`: so does the time since
   * switching on. `clockMovedMs`: the PC's clock was changed by this much while it slept.
   */
  const doze = (ms: number, { upStops = false, clockMovedMs = 0 } = {}) => {
    pc.wall += ms + clockMovedMs
    if (!upStops) pc.up += ms
  }
  /** With a notice before and after, as the system gives them when all goes by the book. */
  const sleep = (ms: number, how = {}) => {
    clocks.suspend()
    doze(ms, how)
    clocks.resume()
  }
  const service = new AlertService({
    fetch: (async (url: string, init: RequestInit) => {
      urls.push(url)
      init.signal!.throwIfAborted()
      return (replies.length > 1 ? replies.shift()! : replies[0]!)()
    }) as unknown as typeof fetch,
    clocks,
    emit: (s) => void seen.push(s),
    after: (ms, run) => { const w = { ms, run, cancelled: false }; waits.push(w); return () => { w.cancelled = true } },
  })
  return { service, seen, waits, urls, pc, clocks, doze, sleep, tick: (ms: number) => { pc.wall += ms; pc.steady += ms; pc.up += ms }, last: () => seen.at(-1)! }
}
const T = Date.UTC(2026, 11, 24, 22, 10)
const HOUR = 3_600_000
const ok = async () => Response.json(one, { headers: { date: 'Thu, 24 Dec 2026 22:10:00 GMT' } })

it('says at once that nothing is known yet, then reports, and checks again in 30 seconds', async () => {
  const t = setup([ok])
  t.service.start()
  expect(t.last()).toEqual({ alerts: [], agoMs: null, missed: 0, nowMs: 100, atLeastMs: 100 })
  await settle()
  expect(t.last()).toMatchObject({ alerts: [{ kind: 'tornado' }], agoMs: 0, nowMs: T })
  expect(t.waits.at(-1)!.ms).toBe(30_000)
  expect(new URL(t.urls[0]!).searchParams.get('event')).toContain('Tornado Warning,Extreme Wind Warning')
})

it('keeps the warnings when a check fails, with the time of the last good one', async () => {
  const failures = [async () => new Response('', { status: 503 }), async () => Response.json({ title: 'Oops' }), async () => { throw new Error('offline') }]
  const t = setup([ok, ...failures, ok])
  t.service.start()
  await settle()
  for (const [i] of failures.entries()) {
    t.tick(30_000)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.last()).toMatchObject({ alerts: [{ kind: 'tornado' }], agoMs: 30_000 * (i + 1), missed: i + 1, nowMs: T + 30_000 * (i + 1) })
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  }
  t.waits.at(-1)!.run()
  await settle()
  expect(t.last()).toMatchObject({ agoMs: 0, missed: 0 })
})

it('counts a check that never got an answer as missed, but not one that was dropped for a newer one', async () => {
  const t = setup([() => new Promise<Response>(() => {}), async () => { throw new DOMException('Too slow', 'TimeoutError') }, ok])
  t.service.start()
  await settle()
  t.service.refresh() // The first check is dropped. That is no failure of the feed.
  await settle()
  expect(t.last()).toMatchObject({ agoMs: null, missed: 1 })
  t.waits.at(-1)!.run()
  await settle()
  expect(t.last()).toMatchObject({ agoMs: 0, missed: 0 })
})

it('stops when told, and starts again', async () => {
  const t = setup([ok])
  t.service.start()
  t.service.stop()
  await settle()
  expect(t.waits).toHaveLength(0)
  t.service.start()
  await settle()
  expect(t.last().agoMs).toBe(0)
  t.service.refresh()
  expect(t.waits[0]!.cancelled).toBe(true)
  await settle()
  expect(t.urls).toHaveLength(3)
})

it('goes by the date of the reply itself, however wrong the PC is', async () => {
  const t = setup([ok])
  t.pc.wall = T + 5 * HOUR
  t.service.start()
  await settle()
  expect(t.last()).toMatchObject({ agoMs: 0, nowMs: T })
})

it('never says that more time has surely passed because the PC clock was moved', async () => {
  const t = setup([ok, async () => { throw new Error('offline') }])
  t.service.start()
  await settle()
  const next = async (ms: number) => { t.tick(ms); t.waits.at(-1)!.run(); await settle(); return t.last() }
  t.pc.wall += HOUR
  expect(await next(30_000)).toMatchObject({ atLeastMs: T + 30_000, nowMs: T + HOUR + 30_000, agoMs: HOUR + 30_000 })
  expect(await next(20 * 60_000)).toMatchObject({ atLeastMs: T + 20.5 * 60_000 })
  t.pc.wall -= 2 * HOUR
  expect(await next(0)).toMatchObject({ atLeastMs: T + 20.5 * 60_000, nowMs: T + 20.5 * 60_000 })
})

it('checks at once when the PC wakes up, also when an older check is still open', async () => {
  let late = (_: Response) => {}
  const t = setup([() => new Promise<Response>((done) => { late = done }), ok])
  t.service.start()
  await settle()
  t.service.refresh()
  await settle()
  expect(t.urls).toHaveLength(2)
  expect(t.last().alerts).toHaveLength(1)
  late(Response.json({ type: 'FeatureCollection', features: [] })) // The old answer no longer counts.
  await settle()
  expect(t.last().alerts).toHaveLength(1)
  expect(t.waits).toHaveLength(1)
})

describe('after the PC has slept', () => {
  const offline = async () => { throw new Error('offline') }
  /** The one warning of these tests ends at 23:00. The last good reply came at 22:10. */
  const stillOn = (status: AlertStatus) => status.alerts.filter((a) => isActive(a, status.atLeastMs))

  it('a warning that ended meanwhile is over at once, also without a connection', async () => {
    const t = setup([ok, offline])
    t.service.start()
    await settle()
    expect(stillOn(t.last())).toHaveLength(1)
    t.sleep(3 * HOUR)
    const told = t.seen.length
    t.service.refresh() // What the main process does when the PC wakes up.
    expect(t.seen).toHaveLength(told + 1) // Told before any answer, which may never come.
    expect(t.last().atLeastMs).toBeGreaterThanOrEqual(T + 3 * HOUR - 1000)
    expect(t.last().atLeastMs).toBeLessThanOrEqual(T + 3 * HOUR)
    expect(stillOn(t.last())).toHaveLength(0)
    await settle()
    expect(stillOn(t.last())).toHaveLength(0) // The failed check changes nothing about that.
    expect(t.last()).toMatchObject({ agoMs: 3 * HOUR, missed: 1 })
  })

  it('a warning that still counts stays', async () => {
    const t = setup([ok, offline])
    t.service.start()
    await settle()
    t.sleep(40 * 60_000)
    t.service.refresh()
    expect(stillOn(t.last())).toHaveLength(1)
    t.sleep(11 * 60_000)
    t.service.refresh()
    expect(stillOn(t.last())).toHaveLength(0)
  })

  it('a PC clock that was changed during the sleep ends nothing early', async () => {
    const t = setup([ok, offline])
    t.service.start()
    await settle()
    t.sleep(10 * 60_000, { clockMovedMs: 5 * HOUR })
    t.service.refresh()
    expect(t.last().atLeastMs).toBeLessThanOrEqual(T + 10 * 60_000)
    expect(t.last().atLeastMs).toBeGreaterThanOrEqual(T + 10 * 60_000 - 1000)
    expect(stillOn(t.last())).toHaveLength(1)
    expect(t.last().nowMs).toBe(T + 5 * HOUR + 10 * 60_000) // The page calls it "may have ended".
  })

  it('nothing is taken away on a guess where no clock counted the sleep', async () => {
    const t = setup([ok, offline])
    t.service.start()
    await settle()
    t.sleep(3 * HOUR, { upStops: true })
    t.service.refresh()
    expect(t.last().atLeastMs).toBe(T)
    expect(stillOn(t.last())).toHaveLength(1)
  })

  describe('when it woke by itself for a moment, with no word of waking up', () => {
    const MIN = 60_000
    /** Dated 00:10, two hours into the sleep, with a warning until 03:00. */
    const newer = async () => Response.json(
      { type: 'FeatureCollection', features: [{ geometry: null, properties: { id: 'b', event: 'Tornado Warning', sent: '2026-12-25T00:05:00Z', ends: '2026-12-25T03:00:00Z' } }] },
      { headers: { date: 'Fri, 25 Dec 2026 00:10:00 GMT' } },
    )

    it('a list that came in that moment does not get the sleep before it added, and its warnings stay', async () => {
      const t = setup([ok, newer, offline])
      t.service.start()
      await settle()
      t.clocks.suspend()
      t.doze(2 * HOUR)
      t.waits.at(-1)!.run() // The check that was due. The network is there for a moment.
      await settle()
      expect(t.last()).toMatchObject({ alerts: [{ id: 'b' }], agoMs: 0, nowMs: T + 2 * HOUR, atLeastMs: T + 2 * HOUR })
      t.tick(20_000)
      t.doze(HOUR)
      t.clocks.resume()
      t.service.refresh()
      const truly = T + 3 * HOUR + 20_000 // 01:10:20
      expect(t.last().nowMs).toBe(truly)
      expect(t.last().atLeastMs).toBeLessThanOrEqual(truly)
      expect(t.last().atLeastMs).toBeGreaterThanOrEqual(truly - 1000)
      expect(t.last().agoMs).toBe(HOUR + 20_000)
      expect(stillOn(t.last())).toHaveLength(1) // It has 1 h 50 min left.
      t.sleep(109 * MIN)
      t.service.refresh()
      expect(stillOn(t.last())).toHaveLength(1)
      t.sleep(MIN)
      t.service.refresh()
      expect(stillOn(t.last())).toHaveLength(0)
    })

    it('a warning that ended in the sleep so far is over in that moment already, also without a connection', async () => {
      const t = setup([ok, offline])
      t.service.start()
      await settle()
      t.clocks.suspend()
      t.doze(2 * HOUR)
      t.waits.at(-1)!.run()
      await settle()
      expect(t.last()).toMatchObject({ missed: 1, agoMs: 2 * HOUR })
      expect(t.last().atLeastMs).toBeLessThanOrEqual(T + 2 * HOUR)
      expect(stillOn(t.last())).toHaveLength(0)
    })

    it('a PC clock that was wrong in that moment ends nothing early afterwards', async () => {
      const t = setup([ok, newer, offline])
      t.service.start()
      await settle()
      t.clocks.suspend()
      t.doze(2 * HOUR, { clockMovedMs: -HOUR })
      t.waits.at(-1)!.run()
      await settle()
      t.pc.wall += HOUR // Set right again, with no sleep since the list came.
      t.tick(MIN)
      t.clocks.resume()
      t.service.refresh()
      expect(t.last().atLeastMs).toBe(T + 2 * HOUR + MIN)
    })
  })

  it('failed checks are tried again every few seconds at first, because the network takes a while to come back', async () => {
    const t = setup([ok, offline, offline, offline, offline, offline, offline, ok])
    t.service.start()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(30_000)
    t.sleep(HOUR)
    t.service.refresh()
    const waits: number[] = []
    for (let i = 0; i < 6; i++) {
      await settle()
      waits.push(t.waits.at(-1)!.ms)
      t.waits.at(-1)!.run()
    }
    expect(waits).toEqual([3000, 3000, 3000, 3000, 30_000, 30_000])
    await settle()
    expect(t.last()).toMatchObject({ agoMs: 0, missed: 0 })
    expect(t.waits.at(-1)!.ms).toBe(30_000)
  })

  it('the hurry ends with the first good answer', async () => {
    const t = setup([ok, offline, ok, offline])
    t.service.start()
    await settle()
    t.service.refresh()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(3000)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(30_000)
    t.waits.at(-1)!.run()
    await settle()
    expect(t.waits.at(-1)!.ms).toBe(30_000) // A failure long after waking up is in no hurry.
  })
})
