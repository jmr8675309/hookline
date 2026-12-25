import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SatelliteBand, SatelliteImage } from '../src/core/satellite'
import { Sky, type SkyDeps, type SkyWish } from '../src/renderer/sky'
import type { FlashAnswer } from '../src/shared/api'

const MIN = 60_000
const NOW = Date.UTC(2026, 11, 24, 20)
const imageAt = (startMs: number, band: SatelliteBand = 'IR') => ({ band, startMs, satellite: 'GOES-19' }) as SatelliteImage
const wish = (more: Partial<SkyWish> = {}): SkyWish => ({ site: 'KTLX', band: 'IR', lightning: false, atMs: null, ...more })
const settle = () => vi.advanceTimersByTimeAsync(0)

function make(more: Partial<SkyDeps> = {}) {
  const deps = {
    image: vi.fn(async (_site: string, band: SatelliteBand, atMs: number | null) => ({ image: imageAt((atMs ?? Date.now()) - 2 * MIN, band) })),
    flashes: vi.fn(async (_site: string, atMs: number | null): Promise<FlashAnswer | null> => ({ flashes: [{ lat: 1, lon: 2, timeMs: atMs ?? Date.now() }], newestMs: atMs ?? Date.now() })),
    changed: vi.fn(), nowMs: () => Date.now(), ...more,
  } satisfies SkyDeps
  return { deps, sky: new Sky(deps) }
}
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(NOW); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('Sky', () => {
  it('asks for nothing until someone wants it', async () => {
    const { deps, sky } = make()
    sky.want(wish({ band: null }))
    await settle()
    expect(deps.image).not.toHaveBeenCalled()
    expect(deps.flashes).not.toHaveBeenCalled()
    expect(sky.look()).toEqual({ image: null, flashes: [], problem: null })
  })
  it('looks for a newer picture every minute, and for lightning every half minute', async () => {
    const { deps, sky } = make()
    sky.want(wish({ lightning: true }))
    await settle()
    expect(sky.look()).toMatchObject({ image: { startMs: NOW - 2 * MIN }, flashes: [{ lat: 1 }], problem: null })
    await vi.advanceTimersByTimeAsync(61_000)
    expect(deps.image).toHaveBeenCalledTimes(2)
    expect(deps.flashes).toHaveBeenCalledTimes(3)
    sky.want(wish({ band: null }))
    await vi.advanceTimersByTimeAsync(300_000)
    expect(deps.image).toHaveBeenCalledTimes(2)
    expect(deps.flashes).toHaveBeenCalledTimes(3)
  })
  it('puts the picture of its own time beneath each past scan, and loads each one once', async () => {
    const { deps, sky } = make()
    for (let round = 0; round < 3; round++) for (const ago of [30, 20, 10]) {
      sky.want(wish({ atMs: NOW - ago * MIN }))
      await settle()
      expect(sky.look().image!.startMs).toBe(NOW - (ago + 2) * MIN)
    }
    expect(deps.image).toHaveBeenCalledTimes(3)
  })
  it('loads every scan that a fast loop passed, one after the other', async () => {
    const { deps, sky } = make({ image: vi.fn(async (_s, _b, atMs: number | null) => {
      await new Promise((done) => setTimeout(done, 1000))
      return { image: imageAt(atMs!) }
    }) })
    for (const ago of [30, 20, 10]) sky.want(wish({ atMs: NOW - ago * MIN }))
    await vi.advanceTimersByTimeAsync(3100)
    expect(deps.image).toHaveBeenCalledTimes(3)
  })
  it('never shows a picture more than 20 minutes from the scan', async () => {
    const { sky } = make({ image: vi.fn((_s, _b, atMs: number | null) => (atMs === null ? Promise.resolve({ image: imageAt(NOW) }) : new Promise<never>(() => {}))) })
    sky.want(wish())
    await settle()
    sky.want(wish({ atMs: NOW - 10 * MIN }))
    expect(sky.look().image).toMatchObject({ startMs: NOW })
    sky.want(wish({ atMs: NOW - 30 * MIN }))
    expect(sky.look().image).toBeNull()
  })
  it('drops everything of another place or kind of picture, also when it comes late', async () => {
    let answer: (a: { image: SatelliteImage }) => void = () => {}
    const { sky } = make({ image: vi.fn((_s: string, band: SatelliteBand) => (band === 'IR' ? new Promise<{ image: SatelliteImage }>((done) => { answer = done }) : Promise.resolve({ image: imageAt(NOW, band) }))) })
    sky.want(wish())
    sky.want(wish({ band: 'VAPOR' }))
    await settle()
    answer({ image: imageAt(NOW) })
    await settle()
    expect(sky.look().image).toMatchObject({ band: 'VAPOR' })
    sky.want(wish({ band: 'VAPOR', site: 'KJAX' }))
    expect(sky.look().image).toBeNull()
  })
  it('says why there is no picture, and takes an old one away', async () => {
    let none = false
    const { sky } = make({ image: vi.fn(async () => (none ? { none: 'It is dark there.' } : { image: imageAt(NOW) })) })
    sky.want(wish())
    await settle()
    none = true
    await vi.advanceTimersByTimeAsync(61_000)
    expect(sky.look()).toMatchObject({ image: null, problem: 'It is dark there.' })
  })
  it('keeps the last picture through trouble, says so, and tries again', async () => {
    let down = false
    const { deps, sky } = make({ image: vi.fn(async () => { if (down) throw new Error('offline'); return { image: imageAt(NOW) } }) })
    sky.want(wish())
    await settle()
    down = true
    await vi.advanceTimersByTimeAsync(61_000)
    expect(sky.look()).toMatchObject({ image: { startMs: NOW }, problem: expect.stringContaining('Trying again') })
    down = false
    await vi.advanceTimersByTimeAsync(16_000)
    expect(sky.look().problem).toBeNull()
    expect(deps.image).toHaveBeenCalledTimes(3)
  })
  it('lets go of a picture that has become too old while nothing newer came', async () => {
    const { sky } = make({ image: vi.fn(async () => ({ image: imageAt(NOW) })) })
    sky.want(wish())
    await vi.advanceTimersByTimeAsync(41 * MIN)
    expect(sky.look()).toMatchObject({ image: null, problem: expect.stringContaining('old') })
  })
  it('does not call "no lightning sensor here" no lightning', async () => {
    const { sky } = make({ flashes: vi.fn(async () => null) })
    sky.want(wish({ band: null, lightning: true }))
    await settle()
    expect(sky.look()).toMatchObject({ flashes: [], problem: expect.stringContaining('do not watch for lightning') })
  })
  it('says that lightning is still on its way', () => {
    const { sky } = make({ flashes: vi.fn(() => new Promise<never>(() => {})) })
    sky.want(wish({ band: null, lightning: true }))
    expect(sky.look().problem).toContain('Loading lightning')
  })
  it('asks for the site it was told', async () => {
    const { deps, sky } = make()
    sky.want(wish({ site: 'KJAX', lightning: true }))
    await settle()
    expect(deps.image).toHaveBeenCalledWith('KJAX', 'IR', null)
    expect(deps.flashes).toHaveBeenCalledWith('KJAX', null)
  })
  it('says that it could not load only for the time that failed', async () => {
    const [good, bad] = [NOW - 30 * MIN, NOW - 10 * MIN]
    let down = true
    const fails = (atMs: number | null) => { if (down && atMs === bad) throw new Error('offline') }
    const { deps, sky } = make({
      image: vi.fn(async (_s, _b, atMs: number | null) => { fails(atMs); return { image: imageAt(atMs ?? NOW) } }),
      flashes: vi.fn(async (_s, atMs: number | null) => { fails(atMs); return { flashes: [], newestMs: atMs ?? NOW } }),
    })
    const at = async (atMs: number | null) => { sky.want(wish({ lightning: true, atMs })); await settle(); return sky.look().problem }
    expect(await at(good)).toBeNull()
    expect(await at(bad)).toBe('Could not load the satellite picture. Trying again. Could not load lightning. Trying again.')
    expect(await at(good)).toBeNull()
    expect(await at(bad)).toContain('Trying again')
    expect(deps.image).toHaveBeenCalledTimes(2) // Not again at once.
    down = false
    await vi.advanceTimersByTimeAsync(16_000)
    expect(sky.look()).toMatchObject({ image: { startMs: bad }, problem: null })
  })
  it('asks for the newest one no more often while a loop plays', async () => {
    const { deps, sky } = make()
    for (let ms = 0; ms < 120_000; ms += 500) {
      sky.want(wish({ lightning: true, atMs: ms % 2000 === 0 ? null : NOW - (ms % 2000) / 500 * 5 * MIN }))
      await vi.advanceTimersByTimeAsync(500)
    }
    const newest = (load: unknown) => vi.mocked(load as () => void).mock.calls.filter((c: unknown[]) => c.at(-1) === null).length
    expect(newest(deps.image)).toBeGreaterThanOrEqual(2)
    expect(newest(deps.image)).toBeLessThanOrEqual(3)
    expect(newest(deps.flashes)).toBeGreaterThanOrEqual(3)
    expect(newest(deps.flashes)).toBeLessThanOrEqual(5)
  })
  it('does not call missing lightning files no lightning', async () => {
    let newestMs: number | null = null
    const { sky } = make({ flashes: vi.fn(async () => ({ flashes: [], newestMs })) })
    const at = async (atMs: number | null) => { sky.want(wish({ band: null, lightning: true, atMs })); await settle(); return sky.look().problem }
    expect(await at(null)).toBe('No lightning data is coming from the satellite.')
    expect(await at(NOW - 60 * MIN)).toBe('There is no lightning data for this time.')
    newestMs = NOW - 80 * MIN
    expect(await at(NOW - 70 * MIN)).toBe('There is no lightning data for this time.')
    expect(await at(NOW - 78 * MIN)).toBeNull()
    newestMs = NOW
    await at(null)
    await vi.advanceTimersByTimeAsync(31_000)
    expect(sky.look().problem).toBeNull()
    await vi.advanceTimersByTimeAsync(6 * MIN) // The same newest file, again and again.
    expect(sky.look().problem).toBe('No lightning data is coming from the satellite.')
  })
  it('does not blame the satellite for an answer that is only old here', async () => {
    let slow = false
    const wait = async () => { if (slow) await new Promise((done) => setTimeout(done, 3000)) }
    const { sky } = make({
      image: vi.fn(async (_s, _b, atMs: number | null) => { await wait(); return { image: imageAt(atMs ?? Date.now()) } }),
      flashes: vi.fn(async (_s, atMs: number | null) => { await wait(); return { flashes: [], newestMs: atMs ?? Date.now() } }),
    })
    sky.want(wish({ lightning: true }))
    await settle()
    sky.want(wish({ lightning: true, atMs: NOW - 60 * MIN })) // Someone looks at the past for a while.
    await vi.advanceTimersByTimeAsync(50 * MIN)
    slow = true
    sky.want(wish({ lightning: true }))
    expect(sky.look()).toMatchObject({ image: null, problem: 'Loading the satellite picture Loading lightning' })
    await vi.advanceTimersByTimeAsync(4000)
    expect(sky.look().problem).toBeNull()
  })
})
