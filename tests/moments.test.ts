import { describe, expect, it } from 'vitest'
import { CATALOG, describeReading, describeSimply, MAKERS, PRODUCTS, SIMPLE } from '../src/core/products/catalog'
import { colorAt, PALETTES } from '../src/core/colors'
import { bandsOf, slotInfo } from '../src/core/palettes'
import type { Product } from '../src/core/types'

const say = (product: Product, value: number) => describeReading(product, { kind: 'value', value })
const simply = (product: Product, value: number) => describeSimply(product, { kind: 'value', value })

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

it('every product has a palette, its own names, and an explanation for newcomers', () => {
  expect(new Set(PRODUCTS)).toEqual(new Set(Object.keys(PALETTES)))
  for (const key of ['id', 'name', 'plain'] as const) expect(new Set(CATALOG.map((p) => p[key])).size).toBe(CATALOG.length)
  for (const p of CATALOG) expect(p.help.length).toBeGreaterThan(20)
  for (const id of SIMPLE) expect(PRODUCTS).toContain(id)
})

it('says readings in everyday words', () => {
  expect(simply('REF', 12)).toMatch(/^Very weak echo/)
  expect(simply('REF', 37)).toBe('Steady rain or snow') // The echo alone does not tell them apart.
  expect(simply('REF', 47)).toBe('Heavy rain or snow')
  expect(simply('MESHMAX', 45)).toMatch(/^Golf/)
  expect(simply('CLASS', 4)).toBe('Dry snow')
  expect(describeReading('TOPS', { kind: 'value', value: 52, atLeast: true })).toBe('at least 52,000 ft')
})

describe('the simple view never says more than the radar knows', () => {
  it('calls velocity movement toward or away from the radar, never the wind speed', () => {
    for (const product of ['VEL', 'CLEAN', 'SRV'] as const) {
      expect(simply(product, -20)).toBe('Moving toward the radar at 45 mph')
      expect(simply(product, 20)).toBe('Moving away from the radar at 45 mph')
      expect(simply(product, 20)).not.toMatch(/wind/i)
    }
  })
  it('gives no direction to a speed that rounds to nothing', () => {
    // Under half a mile per hour, which is 0.2235 m/s.
    for (const v of [0, 0.1, -0.1, 0.22, -0.22]) expect(simply('CLEAN', v)).toBe('No movement toward or away from the radar')
    expect(simply('CLEAN', 0.23)).toBe('Moving away from the radar at 1 mph')
    expect(simply('CLEAN', -0.23)).toBe('Moving toward the radar at 1 mph')
  })
  it('says beside every wind product that wind across the beam does not show', () => {
    for (const id of ['CLEAN', 'SRV', 'VEL'] as const) {
      const { help, helpOtherColors } = CATALOG.find((p) => p.id === id)!
      for (const text of [help, helpOtherColors ?? help]) expect(text, id).toContain('Wind blowing across the beam does not show')
    }
  })
  it('allows for the weakest echo not being weather at all', () => {
    for (const product of ['REF', 'CREF'] as const) {
      for (const dbz of [-20, -5, 4.5, 19.9]) expect(simply(product, dbz)).toBe('Very weak echo: drizzle, flurries, or not weather at all')
      expect(simply(product, 20)).toBe('Light rain or snow')
    }
  })
})

describe('the colors that the reflectivity help names', () => {
  /** Where each color word lies on the color wheel, in degrees. Red runs past 360. */
  const HUES: Record<string, readonly [from: number, to: number]> = { green: [75, 170], yellow: [45, 75], orange: [15, 45], red: [335, 375], purple: [260, 335] }
  /** The color word of the help, and the short name of the step that the reading gives those values. */
  const NAMED = [['green', 'Light'], ['yellow', 'Steady'], ['orange', 'Heavy'], ['red', 'Very heavy'], ['purple', 'Hail likely']] as const
  const hueOf = ([r, g, b]: readonly number[]) => {
    const [max, min] = [Math.max(r!, g!, b!), Math.min(r!, g!, b!)]
    const turn = max === r ? ((g! - b!) / (max - min)) % 6 : max === g ? (b! - r!) / (max - min) + 2 : (r! - g!) / (max - min) + 4
    return (turn * 60 + 360) % 360
  }
  const { help } = CATALOG.find((p) => p.id === 'REF')!
  const { steps } = slotInfo('reflectivity')
  const bands = bandsOf(slotInfo('reflectivity'))

  it('are the colors of the palette at the middle of the steps they are said to mean', () => {
    for (const [word, short] of NAMED) {
      const step = steps!.find((s) => s.short === short)!
      const band = bands.find((b) => b.name === step.name)!
      // The reading gives this very name to the value in the middle.
      expect(simply('REF', (band.from + band.to) / 2), word).toBe(step.name)
      const hue = hueOf(colorAt(PALETTES.REF, (band.from + band.to) / 2))
      const [from, to] = HUES[word]!
      expect(hue >= from && hue < to || hue + 360 >= from && hue + 360 < to, `${word} for "${short}" is at ${hue.toFixed(0)}°`).toBe(true)
    }
  })
  it('are called what the reading calls them', () => {
    for (const [word, short] of NAMED) {
      const said = short === 'Hail likely' ? 'likely hail' : short.toLowerCase()
      expect(help).toMatch(new RegExp(`\\b${word} is ${said}[,.]`, 'i'))
    }
    // Every step but the weakest, which may not be weather, has its color named. No other color is.
    expect(NAMED.map(([, short]) => short)).toEqual(steps!.slice(1).map((s) => s.short))
    const words = help.toLowerCase().match(/\b(green|yellow|orange|red|purple|pink|blue|teal|white|gray|brown)\b/g)
    expect(words).toEqual(NAMED.map(([word]) => word))
  })
})

it('says where no radar looks, which is not the same as nothing there', () => {
  for (const say of [describeReading, describeSimply]) expect(say('MESH', { kind: 'uncovered' })).toBe('No radar covers this place')
  expect(CATALOG.find((p) => p.id === 'ROTATION')!.help).toMatch(/no radar covers also look empty/)
})

it('says that what Hookline works out is its own estimate', () => {
  for (const id of ['CLEAN', 'SRV', 'CREF', 'SHEAR', 'DEBRIS'] as const) expect(MAKERS[CATALOG.find((p) => p.id === id)!.by]).toMatch(/Hookline.*not official/)
})
