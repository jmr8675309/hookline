import { beforeEach, expect, it, vi } from 'vitest'
import type { Report, Station } from '../src/core/buoys'
import { BuoyService, type BuoyDeps } from '../src/main/buoy-service'
import type { BuoyStatus } from '../src/shared/api'

const NOW = Date.UTC(2026, 11, 29, 0, 47)
const report = (minutesOld: number, values: Record<string, number>): Report => ({ id: '41004', timeMs: NOW - minutesOld * 60_000, lat: 32.5, lon: -79.1, of: (c) => values[c] ?? null })
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

function make() {
  const told: BuoyStatus[] = []
  const waits: { ms: number; run: () => void }[] = []
  const newest = vi.fn<BuoyDeps['newest']>(async () => [report(10, { WSPD: 9 })])
  const hour = vi.fn<BuoyDeps['hour']>(async (h) => (h === 23 ? [report(60, { WVHT: 1.2 })] : []))
  const stations = vi.fn<BuoyDeps['stations']>(async () => new Map<string, Station>([['41004', { name: 'EDISTO', owner: 'NDBC', type: 'buoy', lat: 0, lon: 0 }]]))
  const service = new BuoyService({ newest, hour, stations, nowMs: () => NOW, emit: (s) => told.push(s), after: (ms, run) => { const w = { ms, run }; waits.push(w); return () => void waits.splice(waits.indexOf(w), 1) } })
  return { told, waits, newest, hour, stations, service, next: async () => { waits.shift()!.run(); await settle() }, last: () => told.at(-1)! }
}
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))

it('joins the newest readings with those of three hours, and asks for the names once', async () => {
  const t = make()
  t.service.start()
  expect(t.last()).toMatchObject({ buoys: [], agoMs: null })
  await settle()
  expect(t.hour.mock.calls.map(([h]) => h)).toEqual([0, 23, 22])
  expect(t.last()).toMatchObject({ buoys: [{ id: '41004', name: 'EDISTO', wind: { ms: 9 }, waves: { m: 1.2 } }], failed: false })
  expect(t.waits[0]!.ms).toBe(600_000)
  await t.next()
  expect(t.newest).toHaveBeenCalledTimes(2)
  expect(t.stations).toHaveBeenCalledTimes(1)
})
it('shows what there is without names or waves, and tries again soon', async () => {
  const t = make()
  t.stations.mockRejectedValueOnce(new Error('offline'))
  t.hour.mockRejectedValueOnce(new Error('offline'))
  t.service.start()
  await settle()
  expect(t.last()).toMatchObject({ buoys: [{ name: null, wind: { ms: 9 } }], failed: false })
  expect(t.waits[0]!.ms).toBe(60_000)
  await t.next()
  expect(t.last().buoys[0]!.name).toBe('EDISTO')
})
it('keeps the readings when the newest cannot be loaded, and says that it failed', async () => {
  const t = make()
  t.service.start()
  await settle()
  t.newest.mockRejectedValueOnce(new Error('offline'))
  await t.next()
  expect(t.last()).toMatchObject({ buoys: [{ id: '41004' }], failed: true })
  expect(t.waits[0]!.ms).toBe(60_000)
})
it('says nothing more once it is stopped', async () => {
  const t = make()
  t.service.start()
  t.service.stop()
  const said = t.told.length
  await settle()
  t.service.refresh()
  expect(t.told).toHaveLength(said)
  expect(t.waits).toHaveLength(0)
})
