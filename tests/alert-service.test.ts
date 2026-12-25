import { expect, it } from 'vitest'
import { AlertService } from '../src/main/alert-service'
import type { AlertStatus } from '../src/shared/api'

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const one = { type: 'FeatureCollection', features: [{ geometry: null, properties: { id: 'a', event: 'Tornado Warning', sent: '2026-12-24T22:00:00Z', ends: '2026-12-24T23:00:00Z' } }] }

function setup(replies: (() => Promise<Response>)[]) {
  const seen: AlertStatus[] = []
  const waits: { ms: number; run: () => void; cancelled: boolean }[] = []
  const urls: string[] = []
  const pc = { wall: 100, steady: 0 }
  const service = new AlertService({
    fetch: (async (url: string, init: RequestInit) => {
      urls.push(url)
      init.signal!.throwIfAborted()
      return (replies.length > 1 ? replies.shift()! : replies[0]!)()
    }) as unknown as typeof fetch,
    clocks: { wall: () => pc.wall, steady: () => pc.steady },
    emit: (s) => void seen.push(s),
    after: (ms, run) => { const w = { ms, run, cancelled: false }; waits.push(w); return () => { w.cancelled = true } },
  })
  return { service, seen, waits, urls, pc, tick: (ms: number) => { pc.wall += ms; pc.steady += ms }, last: () => seen.at(-1)! }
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
