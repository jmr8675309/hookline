import { describe, expect, it, vi } from 'vitest'
import type { SatelliteImage } from '../src/core/satellite'
import { SkyService, type SkyDeps } from '../src/main/sky-service'

const NOON = Date.UTC(2026, 11, 24, 18)
const NIGHT = Date.UTC(2026, 11, 25, 5)
const site = { id: 'KTLX', name: 'Norman', lat: 35.33, lon: -97.28, elevM: 370 }
const picture = { band: 'IR', startMs: NOON } as SatelliteImage
const make = (more: Partial<SkyDeps> = {}) => {
  const [askedImage, askedFlashes] = [vi.fn<SkyDeps['image']>(async () => picture), vi.fn<SkyDeps['flashes']>(async () => ({ flashes: [], newestMs: NOON }))]
  const deps = { image: askedImage, flashes: askedFlashes, siteOf: async () => site, nowMs: () => NOON, ...more } 
  return { deps: { image: askedImage, flashes: askedFlashes }, sky: new SkyService(deps) }
}

describe('SkyService', () => {
  it('asks once when several ask at the same time', async () => {
    const { deps, sky } = make()
    const both = await Promise.all([sky.image('KTLX', 'IR', null), sky.image('KTLX', 'IR', null)])
    expect(both).toEqual([{ image: picture }, { image: picture }])
    expect(deps.image).toHaveBeenCalledTimes(1)
  })
  it('asks for the time of a past scan, never for one ahead of the feed', async () => {
    const { deps, sky } = make()
    await sky.image('KTLX', 'IR', NOON - 3_600_000)
    await sky.image('KTLX', 'VAPOR', NOON + 3_600_000)
    expect(deps.image.mock.calls.map(([q]) => q.atMs)).toEqual([NOON - 3_600_000, NOON])
  })
  it('says that it is dark instead of showing a black picture', async () => {
    const { deps, sky } = make({ nowMs: () => NIGHT })
    expect(await sky.image('KTLX', 'VISIBLE', null)).toEqual({ none: expect.stringContaining('dark') })
    expect(deps.image).not.toHaveBeenCalled()
    expect(await sky.image('KTLX', 'VISIBLE', NIGHT - 11 * 3_600_000)).toEqual({ image: picture })
  })
  it('says so when there is no picture, and passes trouble on', async () => {
    expect(await make({ image: async () => null }).sky.image('KTLX', 'IR', null)).toEqual({ none: expect.any(String) })
    await expect(make({ image: async () => { throw new Error('offline') } }).sky.image('KTLX', 'IR', null)).rejects.toThrow('offline')
  })
  it('loads the lightning of the minutes that stay on the map', async () => {
    const { deps, sky } = make()
    expect(await sky.flashes('KTLX', null)).toEqual({ flashes: [], newestMs: NOON })
    expect(deps.flashes.mock.calls[0]![0]).toMatchObject({ fromMs: NOON - 15 * 60_000, toMs: NOON })
    expect(await make({ flashes: async () => null }).sky.flashes('KTLX', null)).toBeNull()
  })
  it('cancels what is on its way when it stops', async () => {
    let signal: AbortSignal | undefined
    const { sky } = make({ image: (_q, s) => { signal = s; return new Promise(() => {}) } })
    void sky.image('KTLX', 'IR', null)
    await vi.waitFor(() => expect(signal).toBeDefined())
    sky.stop()
    expect(signal!.aborted).toBe(true)
  })
})
