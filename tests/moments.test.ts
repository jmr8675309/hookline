import { describe, expect, it } from 'vitest'
import { CATALOG, describeLimit, describeReading, describeSimply, MAKERS, PRODUCTS, SIMPLE } from '../src/core/products/catalog'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { buildLookup, colorAt, PALETTES, type Palette } from '../src/core/colors'
import { distance, lab } from '../src/core/contrast'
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
  it('says the limit of a beam of raw velocity in both units', () => {
    expect(describeLimit(26.4)).toBe('limit 59 mph (26.4 m/s)')
    expect(describeLimit(Math.fround(32.1))).toBe('limit 72 mph (32.1 m/s)')
    // The help of raw velocity speaks of this limit.
    expect(CATALOG.find((p) => p.id === 'VEL')!.help).toMatch(/above the radar's limit wraps around/)
  })
  it('gives wind in the unit that was chosen, with the measured meters per second behind any other', () => {
    const wind = (product: Product, value: number, unit: 'mph' | 'kt' | 'm/s') => describeReading(product, { kind: 'value', value }, undefined, unit)
    for (const product of ['VEL', 'CLEAN', 'SRV'] as const) {
      expect(wind(product, 20, 'mph')).toBe('45 mph away (20.0 m/s)')
      expect(wind(product, 20, 'kt')).toBe('39 kt away (20.0 m/s)')
      expect(wind(product, -20, 'kt')).toBe('39 kt toward (-20.0 m/s)')
      expect(wind(product, 20, 'm/s')).toBe('20.0 m/s away')
      expect(wind(product, -20.5, 'm/s')).toBe('20.5 m/s toward')
      expect(wind(product, 0, 'kt')).toBe('0 kt (0.0 m/s)')
      expect(wind(product, 0, 'm/s')).toBe('0.0 m/s')
    }
    expect(wind('SW', 10, 'kt')).toBe('19 kt (10.0 m/s)')
    expect(wind('SW', 10, 'm/s')).toBe('10.0 m/s')
    expect(describeLimit(26.4, 'kt')).toBe('limit 51 kt (26.4 m/s)')
    expect(describeLimit(26.4, 'm/s')).toBe('limit 26.4 m/s')
    expect(describeLimit(26.4, 'mph')).toBe(describeLimit(26.4))
    // What is not a speed stays as it is.
    expect(wind('REF', 52.5, 'kt')).toBe('52.5 dBZ')
    expect(wind('ZDR', 1.25, 'm/s')).toBe('1.25 dB')
    // A value that is not drawn still says so, without two brackets in a row.
    const hidden: Palette = { ...PALETTES.CLEAN, hideBelow: -10 }
    expect(describeReading('CLEAN', { kind: 'value', value: -20 }, hidden, 'kt')).toBe('39 kt toward (-20.0 m/s), not drawn')
    expect(describeReading('CLEAN', { kind: 'value', value: -20 }, hidden, 'm/s')).toBe('20.0 m/s toward (not drawn)')
    // The simple view has no choice of units.
    expect(describeSimply('CLEAN', { kind: 'value', value: 20 })).toBe('Moving away from the radar at 45 mph')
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

describe('a value that the palette on the map does not draw', () => {
  const at = (value: number) => ({ kind: 'value' as const, value })
  /** The palette of a product, drawn from this value up. */
  const from = (product: Product, hideBelow: number): Palette => ({ ...PALETTES[product], hideBelow })
  const usual = PALETTES.REF
  const NOT_DRAWN = /^(Too \w+ to be drawn|Not drawn in these colors)$/

  it('is never given the name of something falling in the simple view', () => {
    expect(usual.hideBelow).toBe(5)
    for (const product of ['REF', 'CREF'] as const) {
      for (const dbz of [-20, -5, 0, 4.5]) expect(describeSimply(product, at(dbz), usual), `${dbz} dBZ`).toBe('Too weak to be drawn')
      expect(describeSimply(product, at(5), usual)).toBe('Very weak echo: drizzle, flurries, or not weather at all')
    }
    expect(describeSimply('MESHMAX', at(2), PALETTES.MESHMAX)).toBe('Too small to be drawn')
    expect(describeSimply('ROTATION', at(2), PALETTES.ROTATION)).toBe('Too weak to be drawn')
    expect(describeSimply('RAINT', at(0.004), PALETTES.RAINT)).toBe('Too little to be drawn')
    expect(describeSimply('TOPS', at(0.5), PALETTES.TOPS)).toBe('Too low to be drawn')
  })
  it('says so beside the number in the full view', () => {
    expect(describeReading('REF', at(-5), usual)).toBe('-5.0 dBZ (not drawn)')
    expect(describeReading('REF', at(5), usual)).toBe('5.0 dBZ')
    expect(describeReading('RAINT', at(0.004), PALETTES.RAINT)).toBe('0.00 in (not drawn)')
    // No two brackets in a row.
    expect(describeReading('SW', at(1), from('SW', 2))).toBe('2 mph (1.0 m/s), not drawn')
  })
  it('follows the lowest value that someone sets', () => {
    expect(describeSimply('REF', at(30), from('REF', 35))).toBe('Too weak to be drawn')
    expect(describeReading('REF', at(30), from('REF', 35))).toBe('30.0 dBZ (not drawn)')
    expect(describeSimply('REF', at(-5), from('REF', -10))).toBe('Very weak echo: drizzle, flurries, or not weather at all')
    expect(describeSimply('REF', at(-5))).toBe('Very weak echo: drizzle, flurries, or not weather at all')
    expect(describeReading('REF', at(-5), from('REF', -10))).toBe('-5.0 dBZ')
  })
  it('is not called weak where a low value is not a weak one', () => {
    // Wind toward the radar is below zero: 20 m/s toward is strong, and hidden by a lowest value of -10 m/s.
    for (const product of ['VEL', 'CLEAN', 'SRV', 'ZDR', 'KDP', 'SHEAR'] as const) {
      expect(describeSimply(product, at(-20), from(product, -10)), product).toBe('Not drawn in these colors')
    }
    expect(describeReading('CLEAN', at(-20), from('CLEAN', -10))).toBe('45 mph toward (-20.0 m/s), not drawn')
  })
  it('leaves what is not a value as it was', () => {
    for (const kind of ['folded', 'none', 'uncovered'] as const) {
      for (const say of [describeReading, describeSimply]) expect(say('REF', { kind }, usual)).toBe(say('REF', { kind }))
    }
  })

  describe('because its color is fully see-through', () => {
    // Clear from 5 to 20 dBZ and again from 40 to 50 dBZ: a second color holds up to the next point.
    const holes: Palette = { unit: 'dBZ', hideBelow: 5, stops: [[5, '#24414d00', '#24414d00'], [20, '#38a187'], [40, '#f0cf4e00', '#f0cf4e00'], [50, '#f08a35'], [80, '#ffffff']] }

    it('says "not drawn" too, though the value is above the lowest one shown', () => {
      expect(buildLookup(holes, 2, 66)[(10 * 2 + 66) * 4 + 3]).toBe(0)
      expect(describeReading('REF', at(10), holes)).toBe('10.0 dBZ (not drawn)')
      expect(describeReading('CREF', at(45), holes)).toBe('45.0 dBZ (not drawn)')
      expect(describeReading('REF', at(30), holes)).toBe('30.0 dBZ')
      expect(describeReading('REF', at(50), holes)).toBe('50.0 dBZ')
    })
    it('is never given the name of something falling, nor called too weak', () => {
      expect(describeSimply('REF', at(10), holes)).toBe('Not drawn in these colors')
      // Stronger than the echo that is drawn below it, so "too weak" would be wrong.
      expect(describeSimply('REF', at(45), holes)).toBe('Not drawn in these colors')
      expect(describeSimply('REF', at(30), holes)).toBe('Light rain or snow')
      expect(describeSimply('REF', at(50), holes)).toBe('Heavy rain or snow')
      // Under the lowest value shown it is still too weak.
      expect(describeSimply('REF', at(2), holes)).toBe('Too weak to be drawn')
    })
    it('a faint color is still drawn, so it keeps its name', () => {
      const faint: Palette = { ...usual, stops: usual.stops.map(([v, c]) => [v, `${c}03`]) }
      expect(buildLookup(faint, 2, 66)[(30 * 2 + 66) * 4 + 3]).toBe(3)
      expect(describeReading('REF', at(30), faint)).toBe('30.0 dBZ')
      expect(describeSimply('REF', at(30), faint)).toBe('Light rain or snow')
    })
    it('holds for a kind that someone has made see-through', () => {
      const noBirds: Palette = { ...PALETTES.CLASS, stops: PALETTES.CLASS.stops.map(([v, c]) => [v, v === 1 ? `${c}00` : c]) }
      expect(describeReading('CLASS', at(1), noBirds)).toBe('Birds or insects (not drawn)')
      expect(describeSimply('CLASS', at(1), noBirds)).toBe('Not drawn in these colors')
      expect(describeReading('CLASS', at(6), noBirds)).toBe('Rain')
      expect(describeSimply('CLASS', at(6), noBirds)).toBe('Rain')
    })
  })

  /** The same palette with its middle point fully see-through, up to the next point. */
  const withHole = (palette: Palette): Palette => {
    const middle = Math.floor(palette.stops.length / 2)
    return { ...palette, stops: palette.stops.map(([v, c], i) => (i === middle ? [v, `${c}00`, `${c}00`] : [v, c])) }
  }
  it.each(PRODUCTS.flatMap((p) => [[p, 'the usual colors', PALETTES[p]], [p, 'a see-through point', withHole(PALETTES[p])]] as const))(
    '%s, %s: the reading says "not drawn" exactly where the map is left clear', (product, _which, palette) => {
      const [low, high] = [palette.stops[0]![0], palette.stops.at(-1)![0]]
      // Codes 2 to 255 run from well below the palette to well above it.
      const scale = 253 / ((high - low) * 1.4)
      const offset = 2 - (low - (high - low) * 0.2) * scale
      const lut = buildLookup(palette, scale, offset)
      let clears = 0
      for (let code = 2; code < 256; code++) {
        const clear = lut[code * 4 + 3] === 0
        if (clear) clears++
        const reading = at((code - offset) / scale)
        expect(/not drawn\)?$/.test(describeReading(product, reading, palette)), `${product} code ${code}, full`).toBe(clear)
        expect(NOT_DRAWN.test(describeSimply(product, reading, palette)), `${product} code ${code}, simple`).toBe(clear)
      }
      // The hole is really there, or this would prove nothing.
      if (palette !== PALETTES[product]) expect(clears).toBeGreaterThan(palette.hideBelow === undefined ? 0 : 36)
    })
})

describe('hail sizes', () => {
  // National Weather Service hail size comparison chart: inches across.
  const SIZES = [['Pea', 0.25], ['Penny', 0.75], ['Quarter', 1], ['Golf ball', 1.75], ['Baseball', 2.75]] as const
  const { steps, units } = slotInfo('hail')
  const inch = units.find((u) => u.name === 'in')!

  it('get their names from the real size on, not from just under it', () => {
    expect(steps!.slice(1).map((s) => [s.short, s.from])).toEqual(SIZES.map(([name, inches]) => [name, Number((inches * 25.4).toFixed(2))]))
    SIZES.forEach(([name, inches], i) => {
      const step = steps![i + 1]!
      expect(step.name).toBe(`${name}-size hail possible`.replace('Golf ball', 'Golf-ball'))
      // The size as someone types it in inches is the very start of the step.
      expect(inch.toNative(inches), name).toBe(step.from)
      expect(simply('MESH', inch.toNative(inches)), name).toBe(step.name)
      expect(simply('MESHMAX', inch.toNative(inches) - 0.1), name).toBe(steps![i]!.name)
    })
    // 25.0 mm is 0.98 inches: not yet a quarter.
    expect(simply('MESH', 25)).toBe('Penny-size hail possible')
    expect(simply('MESH', 44)).toBe('Quarter-size hail possible')
  })
  it('are an estimate, so the full view says "about" and stops at a tenth of an inch', () => {
    expect(say('MESH', 25.4)).toBe('about 1.0 in hail (25 mm)')
    expect(say('MESHMAX', 44.45)).toBe('about 1.8 in hail (44 mm)')
    expect(say('MESH', 50)).toBe('about 2.0 in hail (50 mm)')
    for (const product of ['MESH', 'MESHMAX'] as const) expect(say(product, 31.7)).not.toMatch(/\d\.\d\d/)
  })
  it('the Traditional colors change family exactly where the name changes', () => {
    const { palette } = BUILT_IN.hail.find((b) => b.id === 'traditional')!
    const apart = (a: number, b: number) => distance(lab(colorAt(palette, a)), lab(colorAt(palette, b)))
    for (const [name, inches] of SIZES) {
      const size = inch.toNative(inches)
      // A point of the palette lies on the size itself, and the color jumps there instead of blending across it.
      expect(palette.stops.map(([v]) => v), name).toContain(size)
      expect(apart(size - 0.01, size), `${name}: the color just under ${size} mm and the one on it`).toBeGreaterThan(25)
      expect(simply('MESH', size - 0.01), name).not.toBe(simply('MESH', size))
    }
    // From one jump of color to the next the name stays the same, so no family carries two names.
    const jumps = palette.stops.map(([v]) => v).filter((v) => apart(v - 0.01, v) > 25)
    expect(jumps.length).toBeGreaterThanOrEqual(SIZES.length)
    jumps.slice(0, -1).forEach((from, i) => {
      const to = jumps[i + 1]!
      const names = new Set(Array.from({ length: 200 }, (_, n) => simply('MESH', from + ((to - from) * n) / 200)))
      expect([...names], `from ${from} mm to ${to} mm`).toHaveLength(1)
    })
  })
  it('where the simple view names a size, the full view gives no smaller number', () => {
    for (const [name, inches] of SIZES) {
      const said = Number(/^about ([\d.]+) in hail/.exec(say('MESH', inch.toNative(inches)))![1])
      expect(said, name).toBeGreaterThanOrEqual(Number(inches.toFixed(1)) - 0.051)
      expect(Math.abs(said - inches), name).toBeLessThanOrEqual(0.05 + 1e-9)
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
