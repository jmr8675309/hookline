import { describe, expect, it } from 'vitest'
import { isSiteId, parseSites } from '../src/core/sites'

const feature = (over: object = {}, coords: unknown = [-97.27775, 35.33305]) => ({
  geometry: { type: 'Point', coordinates: coords },
  properties: { id: 'KTLX', name: 'Norman', stationType: 'WSR-88D', elevation: { value: 369.72 }, ...over },
})

describe('parseSites', () => {
  it('reads a NEXRAD site', () => {
    expect(parseSites({ features: [feature()] })).toEqual([
      { id: 'KTLX', name: 'Norman', lat: 35.33305, lon: -97.27775, elevM: 369.72 },
    ])
  })
  it('takes airport radars too, and leaves out profilers and names that are not four letters', () => {
    const airport = (id: string) => feature({ stationType: 'TDWR', id })
    const features = [airport('TOKC'), airport('TOK2'), airport('KOKC'), feature({ stationType: 'Profiler' }), feature()]
    expect(parseSites({ features }).map((s) => s.id)).toEqual(['KTLX', 'TOKC'])
  })
  it('skips damaged entries and keeps the rest', () => {
    const features = [null, {}, feature({ id: '../x' }), feature({}, ['a', 1]), feature({ elevation: null }), feature()]
    expect(parseSites({ features })).toHaveLength(1)
  })
  it('sorts by id', () => {
    const features = [feature({ id: 'KTLX' }), feature({ id: 'KABR' })]
    expect(parseSites({ features }).map((s) => s.id)).toEqual(['KABR', 'KTLX'])
  })
  it('throws when the response is not a station list', () => {
    expect(() => parseSites({ title: 'Bad Request' })).toThrow(/station list/)
  })
})

describe('isSiteId', () => {
  it('accepts four capital letters only', () => {
    expect(isSiteId('KTLX')).toBe(true)
    for (const bad of ['ktlx', 'KTL', 'KTLX1', '../K', '', null, 7]) expect(isSiteId(bad)).toBe(false)
  })
})
