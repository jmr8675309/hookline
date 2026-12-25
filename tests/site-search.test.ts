import { describe, expect, it } from 'vitest'
import { findSites } from '../src/renderer/site-search'
import type { Site } from '../src/shared/api'

const site = (id: string, name: string, lat: number, lon: number): Site => ({ id, name, lat, lon, elevM: 300 })
const SITES = [
  site('KTLX', 'Oklahoma City', 35.33, -97.28), site('KVNX', 'Vance AFB', 36.74, -98.13), site('KFDR', 'Frederick', 34.36, -98.98),
  site('KINX', 'Tulsa', 36.18, -95.56), site('TOKC', 'Oklahoma City', 35.28, -97.51), site('KOKX', 'New York City', 40.87, -72.86),
  site('KBOX', 'Boston', 41.96, -71.14), site('KENX', 'Albany', 42.59, -74.06), site('KTWX', 'Topeka', 38.99, -96.23),
  site('KLOT', 'Chicago', 41.6, -88.08), site('KFWS', 'Dallas/Fort Worth', 32.57, -97.3), site('PAEC', 'Nome', 64.51, -165.3),
]
const NORMAN = { lat: 35.2, lon: -97.4 }
const ids = (typed: string, near: { lat: number; lon: number } | null = NORMAN, most?: number) => findSites(SITES, typed, near, most).map((s) => s.id)

describe('finding a radar by typing', () => {
  it('puts the radar with that very ID first, in capitals or not', () => {
    expect(ids('KTLX')[0]).toBe('KTLX')
    expect(ids('  ktlx ')).toEqual(['KTLX'])
  })

  it('finds an ID by its start, and by its letters without the first one', () => {
    expect(ids('KT')).toEqual(['KTLX', 'KTWX'])
    expect(ids('tlx')).toEqual(['KTLX'])
    expect(ids('OK')).toEqual(['TOKC', 'KOKX', 'KTLX']) // Two IDs without their first letter, then a name.
  })

  it('finds a name by its start, by the start of any of its words, and by a part', () => {
    expect(ids('okla').sort()).toEqual(['KTLX', 'TOKC'])
    expect(ids('york')).toEqual(['KOKX'])
    expect(ids('fort')).toEqual(['KFWS'])
    expect(ids('city')).toEqual(['TOKC', 'KTLX', 'KOKX'])
    expect(ids('icag')).toEqual(['KLOT'])
    expect(ids('new   york')).toEqual(['KOKX'])
  })

  it('ranks an ID above a name, and a start above a part', () => {
    // "to": the start of an ID, the start of a name, then the letters inside other names.
    expect(ids('to')).toEqual(['TOKC', 'KTWX', 'KBOX'])
    expect(ids('al')).toEqual(['KENX', 'KFWS'])
  })

  it('lists the nearest first among equal fits', () => {
    expect(ids('okla', { lat: 35.28, lon: -97.6 })).toEqual(['TOKC', 'KTLX'])
    expect(ids('okla', { lat: 35.4, lon: -97.1 })).toEqual(['KTLX', 'TOKC'])
    expect(ids('k', { lat: 42, lon: -71 }).slice(0, 3)).toEqual(['KBOX', 'KOKX', 'KENX'])
  })

  it('lists the nearest radars when nothing is typed, and no more than fit', () => {
    expect(ids('', NORMAN, 3)).toEqual(['TOKC', 'KTLX', 'KFDR'])
    expect(ids('   ', { lat: 64, lon: -165 }, 1)).toEqual(['PAEC'])
    expect(ids('')).toHaveLength(8)
    expect(ids('k')).toHaveLength(8)
  })

  it('goes by the ID when it is not told where the map is', () => {
    expect(ids('okla', null)).toEqual(['KTLX', 'TOKC'])
    expect(ids('', null, 2)).toEqual(['KBOX', 'KENX'])
  })

  it('finds nothing for what fits no radar, and treats what is typed as plain text', () => {
    expect(ids('zzz')).toEqual([])
    expect(ids('.*')).toEqual([])
    expect(ids('k(')).toEqual([])
    expect(findSites([], 'ktlx', NORMAN)).toEqual([])
  })
})
