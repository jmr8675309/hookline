import { describe, expect, it } from 'vitest'
import { CATALOG, describeReading, describeSimply, legendEnds, MAKERS, PRODUCTS, SIMPLE } from '../src/core/products/catalog'
import { PALETTES } from '../src/core/colors'
import type { Product } from '../src/core/types'

const say = (product: Product, value: number) => describeReading(product, { kind: 'value', value })

describe('describeReading', () => {
  it('names the direction of velocity: negative is toward the radar', () => {
    expect(say('VEL', -20)).toBe('45 mph toward (-20.0 m/s)')
    expect(say('VEL', 20)).toBe('45 mph away (20.0 m/s)')
    expect(say('VEL', 0)).toBe('0 mph (0.0 m/s)')
  })
  it('uses the right unit for each product', () => {
    expect(say('REF', 52.5)).toBe('52.5 dBZ')
    expect(say('REF', -8.5)).toBe('-8.5 dBZ')
    expect(say('SW', 10)).toBe('22 mph (10.0 m/s)')
    expect(say('ZDR', 1.25)).toBe('1.25 dB')
    expect(say('RHO', 0.9817)).toBe('0.982')
    expect(say('PHI', 246.1)).toBe('246°')
  })
  it('never gives a number for folded or empty gates', () => {
    for (const m of PRODUCTS) {
      expect(describeReading(m, { kind: 'folded' })).toBe('Range folded')
      // The hail maps mark places that no radar covers, so there an empty cell was looked at.
      expect(describeReading(m, { kind: 'none' })).toBe(m === 'MESH' || m === 'MESHMAX' ? 'No hail found' : 'No data')
    }
  })
})

describe('legendEnds', () => {
  it('uses the same leading unit as the readout, and names the velocity directions', () => {
    expect(legendEnds('VEL')).toEqual(['134 mph toward', '134 mph away'])
    expect(legendEnds('SW')).toEqual(['0', '67 mph'])
    expect(legendEnds('REF')).toEqual(['5', '80 dBZ'])
    expect(legendEnds('ZDR')).toEqual(['-4', '8 dB'])
    expect(legendEnds('PHI')).toEqual(['0', '360°'])
    expect(legendEnds('RHO')).toEqual(['0.2', '1.05'])
  })
})

it('every product has a palette, its own names, and an explanation for newcomers', () => {
  expect(new Set(PRODUCTS)).toEqual(new Set(Object.keys(PALETTES)))
  for (const key of ['id', 'name', 'plain'] as const) expect(new Set(CATALOG.map((p) => p[key])).size).toBe(CATALOG.length)
  for (const p of CATALOG) expect(p.help.length).toBeGreaterThan(20)
  for (const id of SIMPLE) expect(PRODUCTS).toContain(id)
})

it('says readings in everyday words', () => {
  const simply = (product: Product, value: number) => describeSimply(product, { kind: 'value', value })
  expect(simply('REF', 12)).toMatch(/^Very light/)
  expect(simply('REF', 37)).toBe('Steady rain or snow') // The echo alone does not tell them apart.
  expect(simply('REF', 47)).toBe('Heavy rain or snow')
  expect(simply('CLEAN', -20)).toBe('Wind 45 mph toward the radar')
  expect(simply('MESHMAX', 45)).toMatch(/^Golf/)
  expect(simply('CLASS', 4)).toBe('Dry snow')
  expect(describeReading('TOPS', { kind: 'value', value: 52, atLeast: true })).toBe('at least 52,000 ft')
})

it('says where no radar looks, which is not the same as nothing there', () => {
  for (const say of [describeReading, describeSimply]) expect(say('MESH', { kind: 'uncovered' })).toBe('No radar covers this place')
  expect(CATALOG.find((p) => p.id === 'ROTATION')!.help).toMatch(/no radar covers also look empty/)
})

it('says that what Hookline works out is its own estimate', () => {
  for (const id of ['CLEAN', 'SRV', 'CREF', 'SHEAR', 'DEBRIS'] as const) expect(MAKERS[CATALOG.find((p) => p.id === id)!.by]).toMatch(/Hookline.*not official/)
})
