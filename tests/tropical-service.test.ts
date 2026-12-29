import { describe, expect, it, vi } from 'vitest'
import type { Forecast, ListedStorm } from '../src/core/tropical'
import { TropicalService, type TropicalDeps } from '../src/main/tropical-service'
import type { TropicalStatus } from '../src/shared/api'

const storm = (id: string, advisory: string): ListedStorm => ({
  id, name: id, type: 'HU', windKt: 80, pressureMb: 970, lat: 25, lon: -80, move: null, asOfMs: 0, advisory,
  file: { url: `${id}_${advisory}`, advisory, issuedMs: 0, version: '1' },
})
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

function make() {
  const told: TropicalStatus[] = []
  const waits: { ms: number; run: () => void }[] = []
  const list = vi.fn<TropicalDeps['list']>(async () => ({ storms: [storm('al01', '1')], unread: 0 }))
  const forecast = vi.fn<TropicalDeps['forecast']>(async (file) => ({ advisory: file.advisory }) as Forecast)
  const service = new TropicalService({ list, forecast, nowMs: () => 1000, emit: (s) => told.push(s), after: (ms, run) => { const w = { ms, run }; waits.push(w); return () => void waits.splice(waits.indexOf(w), 1) } })
  const next = async () => { waits.shift()!.run(); await settle() }
  return { told, waits, list, forecast, service, next, last: () => told.at(-1)! }
}

describe('TropicalService', () => {
  it('reports the storms with their forecasts, and loads each forecast once', async () => {
    const t = make()
    t.service.start()
    expect(t.last()).toMatchObject({ storms: [], agoMs: null }) // Nothing is known yet, which is not the same as no storms.
    await settle()
    expect(t.last()).toMatchObject({ storms: [{ id: 'al01', forecast: { advisory: '1' }, forecastLate: false }], failed: false })
    expect(t.last().agoMs).not.toBeNull()
    expect(t.waits[0]!.ms).toBe(300_000)
    await t.next()
    expect(t.forecast).toHaveBeenCalledTimes(1)
  })

  it('keeps the old cone and says so when the new one cannot be loaded, and tries again soon', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = make()
    t.service.start()
    await settle()
    t.list.mockResolvedValue({ storms: [storm('al01', '2')], unread: 0 })
    t.forecast.mockRejectedValueOnce(new Error('offline'))
    await t.next()
    expect(t.last().storms[0]).toMatchObject({ advisory: '2', forecast: { advisory: '1' }, forecastLate: true })
    expect(t.waits[0]!.ms).toBe(60_000)
    await t.next()
    expect(t.last().storms[0]).toMatchObject({ forecast: { advisory: '2' }, forecastLate: false })
  })

  it('keeps the storms when the list cannot be loaded, and says that it failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const t = make()
    t.service.start()
    await settle()
    t.list.mockRejectedValueOnce(new Error('offline'))
    await t.next()
    expect(t.last()).toMatchObject({ storms: [{ id: 'al01' }], failed: true })
    expect(t.waits[0]!.ms).toBe(60_000)
  })

  it('drops a storm that is no longer active', async () => {
    const t = make()
    t.service.start()
    await settle()
    t.list.mockResolvedValue({ storms: [], unread: 0 })
    await t.next()
    expect(t.last()).toMatchObject({ storms: [], failed: false })
  })

  it('says that a storm whose file makes no sense has no newest cone', async () => {
    const t = make()
    t.list.mockResolvedValue({ storms: [{ ...storm('al01', '1'), file: 'unreadable' }, { ...storm('al02', '1'), file: null }], unread: 1 })
    t.service.start()
    await settle()
    expect(t.last()).toMatchObject({ unread: 1, storms: [{ forecast: null, forecastLate: true }, { forecast: null, forecastLate: false }] })
  })

  it('asks for nothing after it was stopped', async () => {
    const t = make()
    t.service.start()
    t.service.stop()
    await settle()
    expect(t.told).toHaveLength(1)
    expect(t.waits).toHaveLength(0)
    t.service.refresh()
    expect(t.list).toHaveBeenCalledTimes(1)
  })
})
