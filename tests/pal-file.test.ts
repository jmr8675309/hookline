import { describe, expect, it } from 'vitest'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { MAX_NAME, MAX_STOPS, addStop, cleanPalette, toHex, withBand, withFolded, withHideBelow, withStepped, withStop, withoutStop } from '../src/core/color-settings'
import { FOLDED, parseColor, rgbaAt, type Palette, type Stop } from '../src/core/colors'
import { MAX_PAL_BYTES, canUsePal, readPal, writePal, type PalRead } from '../src/core/pal-file'
import { SLOTS, nativeTicks, slotInfo, type Slot } from '../src/core/palettes'

// Every color and value in these files is made up for the tests. None is taken from a color table of any program.

const file = (...lines: string[]) => lines.join('\n')

function read(text: string, slot: Slot): PalRead {
  const result = readPal(text, slot)
  if ('error' in result) throw new Error(`Not read: ${result.error}`)
  return result
}
function refusal(text: string, slot: Slot): string {
  const result = readPal(text, slot)
  if (!('error' in result)) throw new Error('Read, though it should have been refused')
  return result.error
}
const valuesOf = (text: string, slot: Slot) => read(text, slot).palette.stops.map(([v]) => v)

/**
 * A palette as a file holds it: with its values to nine decimals. A stop with more, such
 * as one put a third of the way between two others, comes back less than a billionth
 * beside itself.
 */
const held = (palette: Palette): Palette => ({ ...palette, stops: palette.stops.map(([v, color, end]): Stop => (end === undefined ? [Number(v.toFixed(9)), color] : [Number(v.toFixed(9)), color, end])) })

/**
 * The values at which a palette differs in color from what came back from its file: of
 * 1000 from below the lowest stop to above the highest, and of every stop of both with the
 * values right below and above it, which is where a color can break.
 */
function differences(palette: Palette, b: Palette): string[] {
  const a = held(palette)
  const [low, high] = [a.stops[0]![0], a.stops.at(-1)![0]]
  const values = Array.from({ length: 1000 }, (_, i) => low - (high - low) * 0.1 + ((high - low) * 1.2 * i) / 999)
  const beside = (high - low) * 1e-7
  for (const [value] of [...a.stops, ...b.stops]) values.push(value - beside, value, value + beside)
  const found: string[] = []
  for (const value of values) {
    const [was, is] = [rgbaAt(a, value), rgbaAt(b, value)]
    if (was.join() !== is.join()) found.push(`${value}: ${was.join()} became ${is.join()}`)
  }
  return found
}

/** Writes a palette, reads it again and checks that nothing that can be seen has changed. */
function roundTrip(palette: Palette, slot: Slot): Palette {
  const back = read(writePal(palette, slot, 'A test'), slot).palette
  expect(differences(palette, back)).toEqual([])
  expect(back.hideBelow).toBe(palette.hideBelow)
  expect(back.folded ?? FOLDED).toBe(palette.folded ?? FOLDED)
  expect(cleanPalette(back, slot)).toEqual(back)
  return back
}

const usable = SLOTS.map((s) => s.slot).filter(canUsePal)
const first = (slot: Slot) => BUILT_IN[slot][0]!.palette

describe('canUsePal', () => {
  it('is for amounts that have a product code in color table files', () => {
    expect(usable).toEqual(expect.arrayContaining(['reflectivity', 'velocity', 'width', 'zdr', 'rho', 'tops', 'rain', 'hail']))
    for (const slot of ['class', 'debris', 'shear', 'rotation', 'sat-IR', 'sat-VISIBLE'] as const) expect(canUsePal(slot)).toBe(false)
  })
})

describe('writing and reading again', () => {
  const builtIn = usable.flatMap((slot) => BUILT_IN[slot].map((b) => [slot, b.id, b.palette] as const))

  it.each(builtIn)('%s, built-in palette "%s": the same colors, lowest value and range-folded color', (slot, _id, palette) => {
    roundTrip(palette, slot)
  })

  it.each(usable)('%s: Hookline\'s own colors come back exactly as they were', (slot) => {
    expect(roundTrip(first(slot), slot)).toEqual(first(slot))
  })

  it.each(usable)('%s: a stepped palette', (slot) => {
    const stepped = withStepped(first(slot), true)
    expect(roundTrip(stepped, slot)).toEqual(stepped)
  })

  it.each(usable)('%s: with every value drawn', (slot) => {
    const all = withHideBelow(first(slot))
    expect(roundTrip(all, slot).hideBelow).toBeUndefined()
  })

  it('flat bands made in the simple view, such as a color for heavy rain', () => {
    const heavy = withBand(first('reflectivity'), 45, 55, '#ff00c8')
    const back = roundTrip(heavy, 'reflectivity')
    expect(back).toEqual(heavy)
    expect(rgbaAt(back, 50)).toEqual([255, 0, 200, 255])
    const bands = withBand(withBand(withBand(heavy, 20, 35, '#102030'), 35, 45, '#405060'), 65, 500, '#ffffff')
    expect(roundTrip(bands, 'reflectivity')).toEqual(bands)
    // The wind steps are not round numbers in metres per second. Miles per hour in one metre per second,
    // exact by definition: 3600 / 1609.344 (NIST Special Publication 811 (2008), appendix B.8: 1 mile = 1609.344 m).
    const MPH = 3600 / 1609.344
    const wind = withBand(first('velocity'), -60 / MPH, -30 / MPH, '#123456')
    roundTrip(wind, 'velocity')
  })

  it('colors that let the map show through', () => {
    const faint: Palette = {
      unit: first('reflectivity').unit,
      hideBelow: -10,
      stops: [[-10, '#10203040'], [5, '#506070', '#8090a0c0'], [20, '#aabbcc80', '#aabbcc80'], [35, '#ddeeff80', '#112233'], [50, '#445566'], [70, '#778899e6']],
    }
    expect(roundTrip(faint, 'reflectivity')).toEqual(faint)
    expect(rgbaAt(read(writePal(faint, 'reflectivity', 'Faint'), 'reflectivity').palette, -10)[3]).toBe(0x40)
    const steppedFaint = withStepped(faint, true)
    roundTrip(steppedFaint, 'reflectivity')
  })

  it('another range-folded color, a lowest value away from every stop, and very small values', () => {
    const purple = withFolded(first('velocity'), '#5a1e96')
    expect(roundTrip(purple, 'velocity').folded).toBe('#5a1e96')
    const hidden = withHideBelow(first('reflectivity'), 12.5)
    expect(roundTrip(hidden, 'reflectivity')).toEqual(hidden)
    const tiny: Palette = { unit: first('rho').unit, stops: [[0.0000001, '#000000'], [0.5, '#808080'], [1.05, '#ffffff']] }
    expect(writePal(tiny, 'rho', 'Tiny')).toContain('Color: 0.0000001 0 0 0')
    expect(roundTrip(tiny, 'rho')).toEqual(tiny)
  })

  it('two stops at one value, which are a sharp break', () => {
    const broken: Palette = { unit: first('reflectivity').unit, stops: [[0, '#000000'], [30, '#ff0000'], [30, '#0000ff'], [60, '#ffffff']] }
    const back = roundTrip(broken, 'reflectivity')
    expect(back.stops).toEqual([[0, '#000000', '#ff0000'], [30, '#0000ff'], [60, '#ffffff']])
  })
})

describe('what writePal writes', () => {
  it('starts with the name, who wrote it and the lowest value drawn', () => {
    const text = writePal(first('reflectivity'), 'reflectivity', '  My\r\nstorm ; colors  ')
    expect(text.split('\n').slice(0, 3)).toEqual(['; My storm ; colors', '; Color table written by Hookline.', `; hookline lowest=${first('reflectivity').hideBelow}`])
    expect(writePal(withHideBelow(first('reflectivity')), 'reflectivity', '').split('\n').slice(0, 3)).toEqual(['; Reflectivity', '; Color table written by Hookline.', '; hookline lowest=none'])
    expect(text.endsWith('\n')).toBe(true)
    expect(text).not.toContain('\r')
  })

  it('a name that looks like Hookline\'s own comment changes nothing', () => {
    const text = writePal(first('reflectivity'), 'reflectivity', 'hookline lowest=none')
    expect(read(text, 'reflectivity').palette).toEqual(first('reflectivity'))
  })

  it('names the product and the unit, and gives a legend spacing', () => {
    const lines = writePal(first('reflectivity'), 'reflectivity', 'A').split('\n')
    expect(lines).toContain('Product: BR')
    expect(lines).toContain('Units: DBZ')
    expect(lines).toContain('Step: 10')
    expect(lines.some((l) => /^(Scale|Offset|RF):/.test(l))).toBe(false)
    expect(writePal(first('rho'), 'rho', 'A').split('\n')).toContain('Units: NONE')
  })

  it('writes a Scale only where its unit is not the one of the Gibson Ridge programs', () => {
    // 1 foot = 0.3048 m and 1 inch = 25.4 mm exactly: NIST Special Publication 811 (2008), appendix B.
    expect(writePal(first('tops'), 'tops', 'A').split('\n')).toContain('Scale: 3.280839895013123')
    expect(writePal(first('rain'), 'rain', 'A').split('\n')).toContain(`Scale: ${1 / 25.4}`)
    for (const slot of ['velocity', 'reflectivity', 'hail'] as const) expect(writePal(first(slot), slot, 'A')).not.toContain('Scale:')
    expect(writePal(first('hail'), 'hail', 'A').split('\n')).toContain('Units: MM')
  })

  it('writes the range-folded color where there is range folding', () => {
    expect(writePal(first('velocity'), 'velocity', 'A').split('\n')).toContain(`RF: ${parseColor(FOLDED).slice(0, 3).join(' ')}`)
    expect(writePal(withFolded(first('width'), '#0a141e'), 'width', 'A').split('\n')).toContain('RF: 10 20 30')
  })

  it('uses the plainest statement that says each stop', () => {
    const mixed: Palette = { unit: 'dBZ', stops: [[0, '#010203'], [10, '#0a0b0c', '#141516'], [20, '#1e1f20', '#1e1f20'], [30, '#28292a80'], [40, '#323334', '#3c3d3e40'], [50, '#46474880', '#46474880'], [60, '#505152']] }
    const colors = writePal(mixed, 'reflectivity', 'A').split('\n').filter((l) => /^(Solid)?Color4?:/.test(l))
    expect(colors).toEqual([
      'Color: 0 1 2 3',
      'Color: 10 10 11 12 20 21 22',
      'SolidColor: 20 30 31 32',
      'Color4: 30 40 41 42 128',
      'Color4: 40 50 51 52 255 60 61 62 64',
      'SolidColor4: 50 70 71 72 128',
      'Color: 60 80 81 82',
    ])
    const stepped = writePal(withStepped(mixed, true), 'reflectivity', 'A').split('\n').filter((l) => /^(Solid)?Color4?:/.test(l))
    expect(stepped.map((l) => l.split(':')[0])).toEqual(['SolidColor', 'SolidColor', 'SolidColor', 'SolidColor4', 'SolidColor', 'SolidColor4', 'SolidColor'])
  })

  it.each(['class', 'debris', 'shear', 'rate', 'sat-IR'] as const)('throws for %s, which has no color table files', (slot) => {
    expect(() => writePal(first(slot), slot, 'A')).toThrow()
  })
})

describe('reading the statements', () => {
  it('one color blends to the next entry, two colors blend to the second, a solid color is flat', () => {
    const { palette } = read(file('Product: BR', 'Color: 0 10 20 30', 'Color: 20 40 50 60 70 80 90', 'SolidColor: 40 100 110 120', 'Color4: 60 1 2 3 128', 'Color4: 70 4 5 6 255 7 8 9 0', 'SolidColor4: 80 130 140 150 64', 'Color: 90 200 210 220'), 'reflectivity')
    expect(palette.stops).toEqual([
      [0, '#0a141e'], [20, '#28323c', '#46505a'], [40, '#646e78', '#646e78'], [60, '#01020380'],
      [70, '#040506', '#07080900'], [80, '#828c9640', '#828c9640'], [90, '#c8d2dc'],
    ])
    expect(palette.stepped).toBeUndefined()
    expect(rgbaAt(palette, 10)).toEqual([25, 35, 45, 255])
    expect(rgbaAt(palette, 30)).toEqual([55, 65, 75, 255])
    expect(rgbaAt(palette, 59.9)).toEqual([100, 110, 120, 255])
  })

  it('a file of nothing but solid colors is a stepped palette', () => {
    const { palette } = read(file('SolidColor: 0 10 20 30', 'SolidColor4: 20 40 50 60 128', 'SolidColor: 40 100 110 120'), 'reflectivity')
    expect(palette.stepped).toBe(true)
    expect(palette.stops).toEqual([[0, '#0a141e'], [20, '#28323c80'], [40, '#646e78']])
  })

  it('does not use a second color on SolidColor4, and says so', () => {
    const { palette, notes } = read(file('SolidColor4: 0 10 20 30 255 1 2 3 255', 'Color: 20 40 50 60'), 'reflectivity')
    expect(palette.stops).toEqual([[0, '#0a141e', '#0a141e'], [20, '#28323c']])
    expect(notes.join(' ')).toMatch(/Line 1: the second color was not used/)
    // Once, however many such lines there are, and not at all when the two colors are the same.
    const many = read(file('SolidColor4: 0 10 20 30 255 1 2 3 255', 'SolidColor4: 10 10 20 30 255 1 2 3 255', 'Color: 20 40 50 60'), 'reflectivity')
    expect(many.notes.filter((n) => /second color/.test(n))).toHaveLength(1)
    const same = read(file('SolidColor4: 0 10 20 30 128 10 20 30 128', 'Color: 20 40 50 60'), 'reflectivity')
    expect(same.notes.join(' ')).not.toMatch(/second color/)
  })

  it('reads keywords in any case, tabs, comments, any order, Windows line ends and a byte-order mark', () => {
    const text = `\uFEFF${['; a comment', 'PRODUCT:\tbr ; another', 'units: dbz', '  sTeP : 5', '', 'COLOR:\t60\t255 255 255;top', 'solidcolor: 40 9 8 7', ' color4:20  1 2 3 4   ; x', 'Color: 0 0 0 0'].join('\r\n')}\r\n`
    const { palette } = read(text, 'reflectivity')
    expect(palette.stops).toEqual([[0, '#000000'], [20, '#01020304'], [40, '#090807', '#090807'], [60, '#ffffff']])
  })

  it('leaves out the statements that only change a legend', () => {
    const { palette } = read(file('ND: 0 0 0', 'Decimals: 1', 'Label: 30 "Rain: steady"', 'Step: 2.5', 'Color: 0 0 0 0', 'Color: 60 9 9 9'), 'reflectivity')
    expect(palette.stops).toHaveLength(2)
  })

  it('reads the range-folded color where there is range folding, and says when there is none', () => {
    const lines = ['RF: 90 30 150', 'Color: -30 0 0 200', 'Color: 30 200 0 0']
    expect(read(file('Product: BV', ...lines), 'velocity').palette.folded).toBe('#5a1e96')
    const echo = read(file('Product: BR', ...lines), 'reflectivity')
    expect(echo.palette.folded).toBeUndefined()
    expect(echo.notes.join(' ')).toMatch(/range-folded.*not used/)
  })

  it('says what it took the file to be for when the product is missing or unknown', () => {
    const colors = ['Color: 0 0 0 0', 'Color: 60 9 9 9']
    expect(read(file(...colors), 'reflectivity').notes.join(' ')).toMatch(/does not say which kind of picture.*read as reflectivity/)
    expect(read(file('Product: XQ9', ...colors), 'reflectivity').notes.join(' ')).toMatch(/does not know the product "XQ9".*read as reflectivity/)
    expect(read(file('Product: cr', ...colors), 'reflectivity').notes.join(' ')).not.toMatch(/product/)
  })
})

describe('past the two ends of a file', () => {
  const colors = ['Color: 10 0 0 100', 'Color: 60 250 250 250']

  it('reflectivity: nothing is drawn below the lowest value of the file, and the notes say so', () => {
    const { palette, notes } = read(file('Product: BR', 'Units: DBZ', ...colors), 'reflectivity')
    expect(palette.hideBelow).toBe(10)
    expect(notes).toContain('In dBZ, nothing is drawn below 10, and the top color continues above 60.')
    expect(rgbaAt(palette, 75)).toEqual([250, 250, 250, 255])
  })

  it('velocity never vanishes: the lowest color continues', () => {
    const { palette, notes } = read(file('Product: BV', 'Color: -20 0 0 100', 'Color: 20 250 250 250'), 'velocity')
    expect(palette.hideBelow).toBeUndefined()
    expect(rgbaAt(palette, -70)).toEqual([0, 0, 100, 255])
    expect(notes).toContain('In miles per hour, the lowest color continues below -44.739, and the top color continues above 44.739.')
  })

  it('Hookline\'s own comment decides instead', () => {
    expect(read(file('; hookline lowest=none', 'Product: BR', ...colors), 'reflectivity').palette.hideBelow).toBeUndefined()
    expect(read(file('; hookline lowest=12.5', 'Product: BR', ...colors), 'reflectivity').palette.hideBelow).toBe(12.5)
    expect(read(file('; hookline lowest=-5', 'Product: BV', ...colors), 'velocity').palette.hideBelow).toBe(-5)
    // Anything else is a comment like any other.
    expect(read(file(';hookline lowest=none', '; hookline lowest=soon', ';; hookline lowest=3', 'Product: BR', ...colors), 'reflectivity').palette.hideBelow).toBe(10)
  })
})

describe('units', () => {
  const stops = (text: string, slot: Slot) => valuesOf(text, slot)
  const notes = (text: string, slot: Slot) => read(text, slot).notes.join(' ')
  // Exact by definition: NIST Special Publication 811 (2008), appendix B.
  const MPH_PER_MS = 3600 / 1609.344
  const KT_PER_MS = 3600 / 1852

  it('velocity in knots with the Scale of the specification', () => {
    const text = file('Product: BV', 'Units: KTS', 'Scale: 1.9426', 'Color: -38.852 0 0 200', 'Color: 0 40 40 40', 'Color: 38.852 200 0 0')
    const [low, zero, high] = stops(text, 'velocity')
    expect(Math.abs(high! - 20)).toBeLessThan(1e-6)
    expect(Math.abs(low! + 20)).toBeLessThan(1e-6)
    expect(zero).toBe(0)
    expect(notes(text, 'velocity')).toMatch(/converted to meters per second with the Scale line/)
  })

  it('the Scale of the file is used as written, not a better one', () => {
    // 1.9 is not the number of knots in a metre per second, and it is what the file says.
    expect(stops(file('Units: KTS', 'Scale: 1.9', 'Color: 0 0 0 0', 'Color: 38 9 9 9'), 'velocity')[1]).toBe(20)
  })

  it('velocity with Units and no Scale is in that unit', () => {
    const mph = file('Product: BV', 'Units: MPH', 'Color: 0 0 0 0', 'Color: 44.7387258 9 9 9')
    expect(Math.abs(stops(mph, 'velocity')[1]! - 20)).toBeLessThan(1e-6)
    expect(notes(mph, 'velocity')).toMatch(/read as miles per hour, as the Units line of the file says/)
    const knots = file('Product: BV', 'Units: kts', 'Color: 0 0 0 0', 'Color: 40 9 9 9')
    expect(stops(knots, 'velocity')[1]).toBeCloseTo(40 / KT_PER_MS, 8)
    expect(notes(knots, 'velocity')).toMatch(/read as knots, as the Units line/)
    expect(stops(file('Units: KPH', 'Color: 0 0 0 0', 'Color: 72 9 9 9'), 'velocity')[1]).toBe(20)
    expect(MPH_PER_MS * 20).toBeCloseTo(44.7387258, 6)
  })

  it('velocity with neither is in metres per second, and the notes say that this was assumed', () => {
    const text = file('Product: BV', 'Color: -20 0 0 200', 'Color: 20 200 0 0')
    expect(stops(text, 'velocity')).toEqual([-20, 20])
    expect(notes(text, 'velocity')).toMatch(/names no unit, so the values were read as meters per second\./)
    const odd = file('Product: BV', 'Units: FURLONGS', 'Color: -20 0 0 200', 'Color: 20 200 0 0')
    expect(stops(odd, 'velocity')).toEqual([-20, 20])
    expect(notes(odd, 'velocity')).toMatch(/does not know the unit "FURLONGS", so the values were read as meters per second\./)
  })

  it('echo tops: the Gibson Ridge programs hold kilometres, Hookline thousands of feet', () => {
    const scaled = stops(file('Product: ET', 'Units: KFT', 'Scale: 3.281', 'Color: 0 0 0 0', 'Color: 32.81 9 9 9'), 'tops')
    expect(scaled[1]).toBeCloseTo(10 / 0.3048, 8)
    const bare = stops(file('Product: ET', 'Color: 0 0 0 0', 'Color: 10 9 9 9'), 'tops')
    expect(bare[1]).toBeCloseTo(10 / 0.3048, 8)
    expect(stops(file('Product: ET', 'Units: KFT', 'Color: 0 0 0 0', 'Color: 30 9 9 9'), 'tops')[1]).toBe(30)
    expect(stops(file('Product: EET', 'Units: KM', 'Color: 0 0 0 0', 'Color: 3.048 9 9 9'), 'tops')[1]).toBe(10)
  })

  it('rainfall: the Gibson Ridge programs hold millimetres, Hookline inches', () => {
    const scaled = stops(file('Product: STP', 'Units: IN', 'Scale: 0.03937', 'Color: 0 0 0 0', 'Color: 1 9 9 9'), 'rain')
    expect(scaled[1]).toBeCloseTo(1 / 0.03937 / 25.4, 8)
    expect(scaled[1]).not.toBe(1)
    expect(stops(file('Product: STP', 'Color: 0 0 0 0', 'Color: 25.4 9 9 9'), 'rain')[1]).toBe(1)
    expect(stops(file('Product: OHP', 'Units: MM', 'Color: 0 0 0 0', 'Color: 50.8 9 9 9'), 'rain')[1]).toBe(2)
    expect(stops(file('Product: DTA', 'Units: IN', 'Color: 0 0 0 0', 'Color: 2 9 9 9'), 'rain')[1]).toBe(2)
  })

  it('correlation in percent', () => {
    expect(stops(file('Product: CC', 'Units: %', 'Scale: 100', 'Color: 20 0 0 0', 'Color: 95 9 9 9'), 'rho')).toEqual([0.2, 0.95])
    expect(stops(file('Product: CC', 'Units: %', 'Color: 20 0 0 0', 'Color: 95 9 9 9'), 'rho')).toEqual([0.2, 0.95])
    expect(stops(file('Product: CC', 'Units: NONE', 'Color: 0.2 0 0 0', 'Color: 0.95 9 9 9'), 'rho')).toEqual([0.2, 0.95])
    expect(notes(file('Product: CC', 'Color: 0.2 0 0 0', 'Color: 0.95 9 9 9'), 'rho')).toMatch(/read as plain numbers with no unit/)
  })

  it('Offset: internal value = (file value - Offset) / Scale', () => {
    expect(stops(file('Product: BV', 'Scale: 2', 'Offset: 10', 'Color: 10 0 0 0', 'Color: 50 9 9 9'), 'velocity')).toEqual([0, 20])
    expect(stops(file('Product: BV', 'Offset: -5.5', 'Color: -5.5 0 0 0', 'Color: 14.5 9 9 9'), 'velocity')).toEqual([0, 20])
    expect(stops(file('Product: ET', 'Scale: 3.281', 'Offset: 1', 'Color: 1 0 0 0', 'Color: 33.81 9 9 9'), 'tops')[1]).toBeCloseTo(10 / 0.3048, 8)
  })

  it('hail: the documents do not say what a Scale converts from, so the file has to name its unit', () => {
    const colors = ['Color: 0 0 0 0', 'Color: 2 9 9 9']
    expect(stops(file('Product: MEHS', 'Units: IN', ...colors), 'hail')).toEqual([0, 50.8])
    expect(stops(file('Product: MESH', 'Units: mm', ...colors), 'hail')).toEqual([0, 2])
    const scaled = read(file('Product: MEHS', 'Units: IN', 'Scale: 0.03937', ...colors), 'hail')
    expect(scaled.palette.stops.map(([v]) => v)).toEqual([0, 50.8])
    expect(scaled.notes.join(' ')).toMatch(/Scale line could not be used/)
    expect(refusal(file('Product: MEHS', ...colors), 'hail')).toBe('This file does not say which unit its values are in. For hail size (MESH), add a line that says "Units: MM" or "Units: IN".')
    expect(refusal(file('Product: MEHS', 'Scale: 0.03937', ...colors), 'hail')).toMatch(/does not say which unit.*"Units: MM" or "Units: IN"/)
    expect(refusal(file('Product: MEHS', 'Units: CUBITS', 'Scale: 2', ...colors), 'hail')).toBe('Line 2: Hookline does not know the unit "CUBITS". For hail size (MESH), change that line to "Units: MM" or "Units: IN".')
  })

  it('takes away the dust that converting leaves', () => {
    const values = stops(file('Product: BV', 'Units: KTS', 'Scale: 1.9426', 'Color: 0.1 0 0 0', 'Color: 0.3 5 5 5', 'Color: 19.426 9 9 9'), 'velocity')
    for (const v of values) expect(v).toBe(Number(v.toFixed(9)))
    expect(values[2]).toBe(10)
  })
})

describe('files that are refused', () => {
  const colors = ['Color: 0 0 0 0', 'Color: 60 9 9 9']
  const says = (text: string, slot: Slot = 'reflectivity') => refusal(text, slot)

  it('too large, or not text', () => {
    expect(says(`${'; padding\n'.repeat(MAX_PAL_BYTES / 10)}${file(...colors)}`)).toBe('This file is too large to be a color table.')
    expect(readPal(`;${' '.repeat(MAX_PAL_BYTES - 40)}\n${file(...colors)}`.slice(0, MAX_PAL_BYTES), 'reflectivity')).toHaveProperty('palette')
    expect(says(`Color: 0 0 0 0\0\n${colors[1]}`)).toBe('This is not a text file, so it cannot be a color table.')
  })

  it('no colors, or only one', () => {
    expect(says('')).toBe('This file has no colors in it.')
    expect(says(file('; nothing here', 'Product: BR', 'Units: DBZ'))).toBe('This file has no colors in it.')
    expect(says(file('Product: BR', 'Color: 10 1 2 3'))).toBe('This file has only one color. A color table needs at least two.')
  })

  it('more colors than a palette can hold', () => {
    const many = Array.from({ length: MAX_STOPS + 1 }, (_, i) => `Color: ${i} 1 2 3`)
    expect(says(file(...many))).toBe(`This file has ${MAX_STOPS + 1} colors. Hookline can use up to ${MAX_STOPS}.`)
    expect(readPal(file(...many.slice(1)), 'reflectivity')).toHaveProperty('palette')
  })

  it('a file for another kind of picture', () => {
    expect(says(file('Product: BV', ...colors))).toBe('This file is for velocity (BV). It cannot color reflectivity.')
    expect(says(file('product: br', ...colors), 'velocity')).toBe('This file is for reflectivity (BR). It cannot color velocity.')
    expect(says(file('Product: DVL', ...colors), 'tops')).toBe('This file is for VIL (DVL). It cannot color echo tops.')
  })

  it('a palette numbered by raw picture values', () => {
    expect(says(file('Product: BR', 'Units: ???', ...colors))).toMatch(/^Line 2: .*raw picture values.*Hookline cannot use that kind\.$/)
  })

  it.each(['RAIN', 'MIX', 'SNOW', 'TOPPED', 'snow'])('a color line that ends in %s', (word) => {
    const error = says(file('Product: BR', 'Color: 0 0 0 0', `Color: 30 1 2 3 ${word}`, 'Color: 60 9 9 9'))
    expect(error).toMatch(new RegExp(`^Line 3: this line ends in the word "${word}"`))
    expect(error).toMatch(/Hookline cannot use that kind\.$/)
  })

  it.each([
    ['ColorTable {', '  Category = "Reflectivity"', '  Color[10] = rgb(1, 2, 3)', '}'],
    ['; made elsewhere', 'colortable', '{', '}'],
    ['  Category="Velocity"'],
    ['Color[ 10 ] = rgba(1, 2, 3, 4)'],
  ])('a version 3 file', (...lines) => {
    expect(says(file(...lines))).toMatch(/^This is a version 3 color table \(\.pal3\).*Hookline reads only the older \.pal files\.$/)
  })

  it.each([
    ['Color: 25O 1 2 3', 'Line 3: "25O" is not a number.'],
    ['Color: 1e2 1 2 3', 'Line 3: "1e2" is not a number.'],
    ['Color: . 1 2 3', 'Line 3: "." is not a number.'],
    ['Color: +-5 1 2 3', 'Line 3: "+-5" is not a number.'],
    ['Color: 0x10 1 2 3', 'Line 3: "0x10" is not a number.'],
    ['Color: 1,5 1 2 3', 'Line 3: "1,5" is not a number.'],
    ['Color: NaN 1 2 3', 'Line 3: "NaN" is not a number.'],
    ['Color: Infinity 1 2 3', 'Line 3: "Infinity" is not a number.'],
    ['Scale: two', 'Line 3: "two" is not a number.'],
    ['Offset: 1..2', 'Line 3: "1..2" is not a number.'],
    ['Step: big', 'Line 3: "big" is not a number.'],
  ])('%s: a number that is not a plain decimal', (line, error) => {
    expect(says(file('Product: BR', 'Units: DBZ', line, ...colors))).toBe(error)
  })

  it.each([
    ['Color: 30 256 2 3', '"256"'],
    ['Color: 30 1 -2 3', '"-2"'],
    ['Color: 30 1 2 3.5', '"3.5"'],
    ['Color: 30 1 2 3 4 5 1000', '"1000"'],
    ['Color4: 30 1 2 3 300', '"300"'],
    ['SolidColor: 30 red 2 3', '"red"'],
    ['RF: 1 2 999', '"999"'],
  ])('%s: a color that is not a whole number from 0 to 255', (line, text) => {
    expect(says(file(line, ...colors), 'velocity')).toBe(`Line 1: ${text} is not a color number. Colors are whole numbers from 0 to 255.`)
  })

  it.each([
    ['Color: 30 1 2', 'Line 2: Color needs a value and three or six color numbers. This line has 3 entries after the colon.'],
    ['Color: 30 1 2 3 4', 'Line 2: Color needs a value and three or six color numbers. This line has 5 entries after the colon.'],
    ['Color: 30 1 2 3 4 5 6 7', 'Line 2: Color needs a value and three or six color numbers. This line has 8 entries after the colon.'],
    ['Color:', 'Line 2: Color needs a value and three or six color numbers. This line has nothing after the colon.'],
    ['Color4: 30 1 2 3', 'Line 2: Color4 needs a value and four or eight color numbers. This line has 4 entries after the colon.'],
    ['Color4: 30 1 2 3 4 5 6 7', 'Line 2: Color4 needs a value and four or eight color numbers. This line has 8 entries after the colon.'],
    ['SolidColor: 30 1 2 3 4 5 6', 'Line 2: SolidColor needs a value and three color numbers. This line has 7 entries after the colon.'],
    ['SolidColor4: 30 1 2 3', 'Line 2: SolidColor4 needs a value and four or eight color numbers. This line has 4 entries after the colon.'],
    ['RF: 1 2', 'Line 2: RF needs three color numbers. This line has 2 entries after the colon.'],
    ['Scale: 1 2', 'Line 2: Scale needs one number. This line has 2 entries after the colon.'],
    ['Offset:', 'Line 2: Offset needs one number. This line has nothing after the colon.'],
    ['Step: 5 10', 'Line 2: Step needs one number. This line has 2 entries after the colon.'],
    ['Product: BR BV', 'Line 2: Product needs one product code, such as BR. This line has 2 entries after the colon.'],
    ['Product:', 'Line 2: Product needs one product code, such as BR. This line has nothing after the colon.'],
    ['Color: 30', 'Line 2: Color needs a value and three or six color numbers. This line has 1 entry after the colon.'],
  ])('%s: the wrong number of entries', (line, error) => {
    expect(says(file('; a comment', line, ...colors))).toBe(error)
  })

  it('two entries with the same value', () => {
    expect(says(file('Product: BR', 'Color: 30 1 2 3', 'Color: 0 0 0 0', '', 'SolidColor: 30.0 4 5 6', 'Color: 60 9 9 9'))).toBe('Lines 2 and 5 both give a color for "30". Each value can have only one line.')
    // The same value after converting, though it is written in two ways.
    expect(says(file('Scale: 2', 'Color: 30 1 2 3', 'Color: 30.0000000001 4 5 6', 'Color: 60 9 9 9'), 'velocity')).toMatch(/^Lines 2 and 3 both give a color for/)
  })

  it('a keyword it does not know, so that a slip of the keyboard is not left out without a word', () => {
    expect(says(file('Product: BR', 'Colour: 30 1 2 3', ...colors))).toBe('Line 2: Hookline does not know "Colour". Check the spelling, or take the line out.')
    expect(says(file(...colors, 'Color 4: 30 1 2 3 4'))).toMatch(/^Line 3: Hookline does not know "Color 4"\./)
    expect(says(file(...colors, ': 30 1 2 3'))).toMatch(/^Line 3: Hookline cannot read ": 30 1 2 3"\./)
  })

  it('a line without a colon', () => {
    expect(says(file('Product: BR', ...colors, 'Color 30 1 2 3'))).toMatch(/^Line 4: Hookline cannot read "Color 30 1 2 3"\. A line needs a name, a colon and then its numbers/)
    expect(says('<!DOCTYPE html>\n<html></html>')).toMatch(/^Line 1: Hookline cannot read "<!DOCTYPE html>"/)
    expect(says(`${'x'.repeat(500)}\n`)).toHaveLength('Line 1: Hookline cannot read "". A line needs a name, a colon and then its numbers, such as "Color: 20 60 120 200".'.length + 43)
  })

  it('a negative Scale, which would turn every band of color around', () => {
    expect(says(file('Product: BV', 'Scale: -1', 'SolidColor: 10 200 0 0', 'SolidColor: 20 0 0 200', 'Color: 30 9 9 9'), 'velocity')).toBe('Line 2: Scale cannot be negative.')
    expect(says(file(...colors, 'Scale: -0.5'), 'velocity')).toBe('Line 3: Scale cannot be negative.')
    // Also where the Scale would not be used.
    expect(says(file('Units: IN', 'Scale: -2', ...colors), 'hail')).toBe('Line 2: Scale cannot be negative.')
  })

  it('a Scale of 0', () => {
    expect(says(file('Product: BV', 'Units: KTS', 'Scale: 0', ...colors), 'velocity')).toBe('Line 3: Scale cannot be 0.')
    expect(says(file('Scale: -0.0', ...colors), 'velocity')).toBe('Line 1: Scale cannot be 0.')
    expect(says(file('Units: IN', 'Scale: 0', ...colors), 'hail')).toBe('Line 2: Scale cannot be 0.')
  })

  it('a statement that can be there once and is there twice', () => {
    expect(says(file('Scale: 2', 'Product: BV', 'scale: 3', ...colors), 'velocity')).toBe('Line 3: Scale is already on line 1. It can be there only once.')
    expect(says(file('Units: KTS', 'Units: MPH', ...colors), 'velocity')).toBe('Line 2: Units is already on line 1. It can be there only once.')
    expect(says(file('Product: BR', ...colors, 'Product: BR'))).toBe('Line 4: Product is already on line 1. It can be there only once.')
  })

  it('a value too large for a palette', () => {
    expect(says(file('Color: 0 0 0 0', 'Color: 5000000 9 9 9'))).toBe('Line 2: the value "5000000" is too large for Hookline.')
    expect(says(file('Scale: 0.000001', 'Color: 0 0 0 0', 'Color: 5 9 9 9'), 'velocity')).toBe('Line 3: the value "5" is too large for Hookline.')
  })

  it('a slot that has no color table files', () => {
    expect(says(file(...colors), 'class')).toBe('There are no color table files for precipitation type.')
    expect(says(file(...colors), 'sat-IR')).toMatch(/^There are no color table files for/)
  })

  it('never throws, and never shows more than one short line, whatever the file holds', () => {
    const odd = ['\uFEFF\uFEFF', ':::', ';', 'Color:\n'.repeat(5), 'Color: 1 2 3 4\rColor: 5 6 7 8', '\u2028', 'Units:', 'Color: 0 0 0 0\nColor: 1 1 1 1\n__proto__: 1', 'constructor: 1', 'toString: 2']
    for (const text of odd) {
      for (const slot of usable) {
        const result = readPal(text, slot)
        if ('error' in result) {
          expect(result.error).not.toMatch(/\n|undefined|\bat \w+ \(/)
          expect(result.error.length).toBeLessThan(260)
        }
      }
    }
  })

  it('an empty Units line is only a missing label', () => {
    expect(read(file('Units:', ...colors), 'reflectivity').notes.join(' ')).toMatch(/names no unit, so the values were read as dBZ/)
  })
})

it('reads numbers that begin or end with the point, as files written by hand have them', () => {
  expect(valuesOf(file('Product: BR', 'Units: DBZ', 'Color: .5 1 2 3', 'Color: 5. 4 5 6', 'Color: +20 7 8 9'), 'reflectivity')).toEqual([0.5, 5, 20])
})

describe('writing and reading again, after changes made point by point', () => {
  const colorLines = (text: string) => text.split('\n').filter((l) => /^(Solid)?Color4?:/.test(l))

  it.each(usable)('%s: a point moved onto the next one, at the lowest value', (slot) => {
    const palette = first(slot)
    const moved = withStop(palette, 0, { value: palette.stops[1]![0] })
    expect(moved.stops[0]![0]).toBe(moved.stops[1]![0])
    for (const now of [moved, withStepped(moved, true)]) {
      const back = roundTrip(now, slot)
      // Everything below keeps the color of the first of the two.
      expect(rgbaAt(back, palette.stops[0]![0])).toEqual(parseColor(palette.stops[0]![1]))
      expect(rgbaAt(back, palette.stops[1]![0])).toEqual(parseColor(palette.stops[1]![1]))
    }
  })

  it('a palette that starts with two stops at one value', () => {
    const twins: Palette = { unit: 'dBZ', hideBelow: -20, stops: [[10, '#102030'], [10, '#405060'], [40, '#708090'], [70, '#ffffff']] }
    const text = writePal(twins, 'reflectivity', 'Twins')
    // The first of the two as a flat line a hair below: a millionth of the 60 between the two ends.
    expect(colorLines(text)).toEqual(['SolidColor: 9.99994 16 32 48', 'Color: 10 64 80 96', 'Color: 40 112 128 144', 'Color: 70 255 255 255'])
    const back = roundTrip(twins, 'reflectivity')
    expect(rgbaAt(back, -20)).toEqual([16, 32, 48, 255])
    expect(rgbaAt(back, 9.999999)).toEqual([16, 32, 48, 255])
    expect(rgbaAt(back, 10)).toEqual([64, 80, 96, 255])
    // Written again, it is the same file.
    expect(writePal(back, 'reflectivity', 'Twins')).toBe(text)
  })

  it('three stops at the lowest value, stepped colors, colors that let the map show through, and a very narrow palette', () => {
    const three: Palette = { unit: 'dBZ', stops: [[10, '#102030'], [10, '#00ff00'], [10, '#405060', '#40506080'], [40, '#708090']] }
    roundTrip(three, 'reflectivity')
    // The one in the middle is never seen, so it is not written.
    expect(colorLines(writePal(three, 'reflectivity', 'A'))).toEqual(['SolidColor: 9.99997 16 32 48', 'Color4: 10 64 80 96 255 64 80 96 128', 'Color: 40 112 128 144'])
    const stepped: Palette = { unit: 'dBZ', stepped: true, stops: [[10, '#102030'], [10, '#405060'], [40, '#708090']] }
    expect(roundTrip(stepped, 'reflectivity').stepped).toBe(true)
    const faint: Palette = { unit: 'dBZ', stops: [[10, '#10203040', '#ffffff'], [10, '#405060'], [40, '#708090']] }
    expect(colorLines(writePal(faint, 'reflectivity', 'A'))[0]).toBe('SolidColor4: 9.99997 16 32 48 64')
    expect(rgbaAt(roundTrip(faint, 'reflectivity'), 0)).toEqual([16, 32, 48, 64])
    // Narrower than a millionth can be written: the hair is then the smallest step that reads back as another value.
    const narrow: Palette = { unit: '', stops: [[0.5, '#000000'], [0.5, '#808080'], [0.5000001, '#ffffff']] }
    expect(colorLines(writePal(narrow, 'rho', 'A'))[0]).toBe('SolidColor: 0.49999999 0 0 0')
    roundTrip(narrow, 'rho')
  })

  it.each(usable)('%s: after points were moved, added and taken away', (slot) => {
    const palette = first(slot)
    const last = palette.stops.length - 1
    const value = (i: number) => palette.stops[i]![0]
    const between = (value(1) + value(2)) / 2
    const added = addStop(palette, value(0) + (value(last) - value(0)) * 0.37)
    const changed = [
      withStop(palette, 1, { value: between }),
      withStop(palette, 1, { value: value(2), color: '#123456' }),
      withStop(palette, 0, { value: between }),
      withStop(palette, last, { value: value(last - 1) }),
      withStop(palette, last, { value: between, color: '#fedcba', end: '#00112280' }),
      addStop(palette),
      addStop(addStop(palette)),
      added,
      withStop(added, added.stops.findIndex((s) => !palette.stops.includes(s)), { color: '#ff00c8' }),
      withoutStop(palette, 0),
      withoutStop(palette, 1),
      withoutStop(palette, last),
      withoutStop(withoutStop(palette, last), 0),
    ]
    for (const [i, now] of changed.entries()) {
      expect(now, `change ${i}`).not.toEqual(palette)
      expect(cleanPalette(now, slot), `change ${i}`).toEqual(now)
      roundTrip(now, slot)
      roundTrip(withStepped(now, true), slot)
    }
  })

  it.each(usable)('%s: made-up palettes of every shape come back with the same colors', (slot) => {
    // The same numbers on every run: the quick generator of Numerical Recipes in C, second edition (1992), section 7.1.
    let state = 20261225 + usable.indexOf(slot)
    const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
    const color = (clear: boolean) => toHex([random() * 255, random() * 255, random() * 255, clear ? random() * 254 : 255])
    const ticks = nativeTicks(slotInfo(slot))
    const [from, to] = [ticks[0]!, ticks.at(-1)!]
    const somewhere = () => Number((from + (to - from) * (random() * 1.2 - 0.1)).toFixed(4))
    let tried = 0
    for (let n = 0; n < 80; n++) {
      const stops: Stop[] = []
      const count = 2 + Math.floor(random() * 10)
      for (let i = 0; i < count; i++) {
        // Now and then on the value of the stop before it, the lowest one too.
        const value = i > 0 && random() < 0.25 ? stops[i - 1]![0] : somewhere()
        const own = color(random() < 0.2)
        const kind = random()
        stops.push(kind < 0.3 ? [value, own, color(random() < 0.2)] : kind < 0.4 ? [value, own, own] : [value, own])
      }
      stops.sort((a, b) => a[0] - b[0])
      const [low, high] = [stops[0]![0], stops.at(-1)![0]]
      // Not a palette, or one that lies beside everything the product can measure.
      if (low === high || high < from || low > to) continue
      const palette: Palette = { unit: first(slot).unit, stops }
      const hide = random()
      if (hide < 0.3) palette.hideBelow = low
      else if (hide < 0.6) palette.hideBelow = somewhere()
      if (random() < 0.2) palette.stepped = true
      if (slotInfo(slot).folds && random() < 0.5) palette.folded = color(false)
      expect(cleanPalette(palette, slot), JSON.stringify(palette)).toEqual(palette)
      const back = read(writePal(palette, slot, `Made up ${n}`), slot).palette
      expect(differences(palette, back), JSON.stringify(palette)).toEqual([])
      expect(back.hideBelow).toBe(palette.hideBelow)
      expect(back.folded ?? FOLDED).toBe(palette.folded ?? FOLDED)
      expect(cleanPalette(back, slot)).toEqual(back)
      // What came back is written as the same file again.
      expect(writePal(back, slot, `Made up ${n}`)).toBe(writePal(palette, slot, `Made up ${n}`))
      tried++
    }
    expect(tried).toBeGreaterThan(60)
  })
})

describe('the legend spacing that writePal gives', () => {
  const step = (slot: Slot, palette = first(slot)) => writePal(palette, slot, 'A').split('\n').find((l) => l.startsWith('Step:'))
  const builtIn = usable.flatMap((slot) => BUILT_IN[slot].map((b) => [slot, b.id, b.palette] as const))

  it('is a round number for every product, also where the legend is not evenly spaced', () => {
    expect(step('reflectivity')).toBe('Step: 10')
    expect(step('velocity')).toBe('Step: 20')
    expect(step('width')).toBe('Step: 5')
    expect(step('rho')).toBe('Step: 0.1')
    expect(step('phi')).toBe('Step: 50')
    expect(step('kdp')).toBe('Step: 1')
    expect(step('tops')).toBe('Step: 10')
    expect(step('rain')).toBe('Step: 2')
    expect(step('hail')).toBe('Step: 10')
  })

  it('comes from the palette\'s own range, not from the legend', () => {
    const of = (low: number, high: number) => step('reflectivity', { unit: 'dBZ', stops: [[low, '#000000'], [high, '#ffffff']] })
    expect(of(20, 22.5)).toBe('Step: 0.5')
    expect(of(0, 100)).toBe('Step: 10')
    expect(of(0, 100.5)).toBe('Step: 20')
    expect(of(-30, 70)).toBe('Step: 10')
    expect(of(0, 1000)).toBe('Step: 100')
    expect(of(0, 7)).toBe('Step: 1')
    expect(of(0, 0.03)).toBe('Step: 0.005')
    // Too narrow for any spacing that a file can hold: no line at all.
    expect(of(0, 0.000000001)).toBeUndefined()
  })

  it.each(builtIn)('%s, built-in palette "%s": one, two or five times a power of ten, and four to ten labels', (slot, _id, palette) => {
    const spacing = Number(step(slot, palette)!.slice('Step: '.length))
    const range = palette.stops.at(-1)![0] - palette.stops[0]![0]
    expect(range / spacing).toBeGreaterThan(4)
    expect(range / spacing).toBeLessThanOrEqual(10)
    const leading = spacing / 10 ** Math.floor(Math.log10(spacing))
    expect([1, 2, 5].some((round) => Math.abs(leading - round) < 1e-9)).toBe(true)
  })
})

describe('values that lie nowhere near what the product measures', () => {
  const black = '0 0 0'
  const gray = '9 9 9'

  it('correlation in percent: read when the file says so, refused when it does not', () => {
    expect(valuesOf(file('Product: CC', 'Units: PERCENT', `Color: 20 ${black}`, `Color: 105 ${gray}`), 'rho')).toEqual([0.2, 1.05])
    expect(valuesOf(file('Product: CC', 'Units: pct', `Color: 20 ${black}`, `Color: 105 ${gray}`), 'rho')).toEqual([0.2, 1.05])
    expect(refusal(file('Product: CC', `Color: 20 ${black}`, `Color: 105 ${gray}`), 'rho'))
      .toBe('These values run from 20 to 105, but the legend for correlation (CC) runs from 0.2 to 1.05. If the file is in percent, add the line "Units: %".')
    // A second Units line would be refused, so the advice is to change the one that is there.
    expect(refusal(file('Product: CC', 'Units: PER CENT', `Color: 20 ${black}`, `Color: 105 ${gray}`), 'rho'))
      .toBe('These values run from 20 to 105, but the legend for correlation (CC) runs from 0.2 to 1.05. If the file is in percent, change its Units line to "Units: %".')
    // From 0 to 100 the two ranges overlap, and the file is still a hundred times too wide.
    expect(refusal(file('Product: CC', `Color: 0 ${black}`, `Color: 100 ${gray}`), 'rho')).toMatch(/^These values run from 0 to 100, but the legend for correlation \(CC\) runs from 0\.2 to 1\.05\./)
    // The other way around: percent on the Units line, and values that are not.
    expect(refusal(file('Product: CC', 'Units: %', `Color: 2000 ${black}`, `Color: 10500 ${gray}`), 'rho'))
      .toBe('The values were read as percent. They run from 20 to 105, but the legend for correlation (CC) runs from 0.2 to 1.05. If the file is in plain numbers with no unit, change its Units line to "Units: NONE".')
  })

  it('echo tops in feet: read when the file says so, refused when it does not', () => {
    expect(valuesOf(file('Product: ET', 'Units: FT', `Color: 0 ${black}`, `Color: 30000 ${gray}`, `Color: 60000 ${gray}`), 'tops')).toEqual([0, 30, 60])
    expect(valuesOf(file('Product: ET', 'Units: feet', `Color: 30000 ${black}`, `Color: 60000 ${gray}`), 'tops')).toEqual([30, 60])
    expect(refusal(file('Product: ET', `Color: 30000 ${black}`, `Color: 60000 ${gray}`), 'tops'))
      .toBe('The values were read as kilometers. In thousands of feet, they run from 98425 to 196850, but the legend for echo tops runs from 0 to 70. If the file is in another unit, add the line "Units: KFT" or "Units: FT".')
    expect(refusal(file('Product: ET', 'Units: KFT', `Color: 0 ${black}`, `Color: 60000 ${gray}`), 'tops'))
      .toBe('In thousands of feet, these values run from 0 to 60000, but the legend for echo tops runs from 0 to 70. If the file is in another unit, change its Units line to "Units: KM" or "Units: FT".')
  })

  it('echo tops without a unit are still kilometres, never a guess at another unit', () => {
    const bare = read(file('Product: ET', `Color: 0 ${black}`, `Color: 30 ${gray}`, `Color: 60 ${gray}`), 'tops')
    expect(bare.palette.stops.map(([v]) => v)).toEqual([0, Number((30 / 0.3048).toFixed(9)), Number((60 / 0.3048).toFixed(9))])
    expect(bare.notes).toContain('The file names no unit, so the values were read as kilometers.')
    // 30 and 60 alone are 98 and 197 thousand feet, above every echo top. Hookline says how it read them, and does not turn them into something else.
    expect(refusal(file('Product: ET', `Color: 30 ${black}`, `Color: 60 ${gray}`), 'tops'))
      .toBe('The values were read as kilometers. In thousands of feet, they run from 98.4 to 197, but the legend for echo tops runs from 0 to 70. If the file is in another unit, add the line "Units: KFT" or "Units: FT".')
    expect(valuesOf(file('Product: ET', 'Units: KFT', `Color: 30 ${black}`, `Color: 60 ${gray}`), 'tops')).toEqual([30, 60])
  })

  it('names the Scale line when that is what the values were converted with', () => {
    expect(refusal(file('Product: BV', 'Units: KTS', 'Scale: 0.01', `Color: -50 ${black}`, `Color: 50 ${gray}`), 'velocity'))
      .toBe('The values were converted with the Scale line of the file. In miles per hour, they run from -11185 to 11185, but the legend for velocity runs from -135 to 135. Check the Scale line.')
    expect(refusal(file('Product: BV', 'Scale: 1', 'Offset: 5000', `Color: -50 ${black}`, `Color: 50 ${gray}`), 'velocity')).toMatch(/Check the Scale and Offset lines\.$/)
  })

  it('names every other unit of the product by its spelling in a file', () => {
    expect(refusal(file('Product: BV', `Color: -2000 ${black}`, `Color: 2000 ${gray}`), 'velocity'))
      .toBe('The values were read as meters per second. In miles per hour, they run from -4474 to 4474, but the legend for velocity runs from -135 to 135. If the file is in another unit, add the line "Units: MPH", "Units: KTS" or "Units: KPH".')
    expect(refusal(file('Product: STP', 'Units: IN', `Color: 0 ${black}`, `Color: 500 ${gray}`), 'rain'))
      .toBe('In inches, these values run from 0 to 500, but the legend for rain totals runs from 0.01 to 12. If the file is in another unit, change its Units line to "Units: MM" or "Units: CM".')
    // A product with one unit only: there is no other to name.
    expect(refusal(file('Product: BR', `Color: 300 ${black}`, `Color: 900 ${gray}`), 'reflectivity')).toBe('In dBZ, these values run from 300 to 900, but the legend for reflectivity runs from 0 to 80.')
  })

  it('takes a file that runs past the legend, as long as it meets it and is not more than 30 times as wide', () => {
    expect(valuesOf(file('Product: BR', `Color: -30 ${black}`, `Color: 95 ${gray}`), 'reflectivity')).toEqual([-30, 95])
    expect(valuesOf(file('Product: BR', `Color: 80 ${black}`, `Color: 95 ${gray}`), 'reflectivity')).toEqual([80, 95])
    expect(refusal(file('Product: BR', `Color: 80.5 ${black}`, `Color: 95 ${gray}`), 'reflectivity')).toMatch(/^In dBZ, these values run from 80\.5 to 95, but/)
    expect(valuesOf(file('Product: BR', `Color: -40 ${black}`, `Color: 0 ${gray}`), 'reflectivity')).toEqual([-40, 0])
    expect(refusal(file('Product: BR', `Color: -40 ${black}`, `Color: -0.5 ${gray}`), 'reflectivity')).toMatch(/^In dBZ, these values run from -40 to -0\.5, but/)
    // The legend for reflectivity is 80 wide.
    expect(valuesOf(file('Product: BR', `Color: -1000 ${black}`, `Color: 1400 ${gray}`), 'reflectivity')).toEqual([-1000, 1400])
    expect(refusal(file('Product: BR', `Color: -1000 ${black}`, `Color: 1401 ${gray}`), 'reflectivity')).toMatch(/^In dBZ, these values run from -1000 to 1401, but/)
  })

  it.each(usable)('%s: a palette that Hookline wrote itself comes back, however far from the legend it is', (slot) => {
    const [from, to] = [nativeTicks(slotInfo(slot))[0]!, nativeTicks(slotInfo(slot)).at(-1)!]
    const far: Palette = { unit: first(slot).unit, stops: [[to + 100 * (to - from), '#102030'], [to + 200 * (to - from), '#405060', '#708090'], [to + 300 * (to - from), '#ffffff']] }
    expect(cleanPalette(far, slot)).toEqual(far)
    expect(roundTrip(far, slot)).toEqual(held(far))
    // The same colors without Hookline's comment are a file like any other.
    const bare = writePal(far, slot, 'Far').split('\n').filter((l) => !l.startsWith(';')).join('\n')
    expect(refusal(bare, slot)).toMatch(/but the legend for /)
  })

  it.each(usable)('%s: the sentence is one short line, and every built-in palette is far from it', (slot) => {
    const error = refusal(file(`Product: ${slotInfo(slot).pal[0]}`, 'Units: none of these', `Color: 100000 ${black}`, `Color: 900000 ${gray}`), slot)
    expect(error).not.toMatch(/\n|undefined|NaN/)
    expect(error.length).toBeLessThan(260)
    for (const { palette } of BUILT_IN[slot]) expect(readPal(writePal(palette, slot, 'A'), slot)).toHaveProperty('palette')
  })
})

describe('the notes about a file', () => {
  it('name each unit as a word, and no unit where the product has none', () => {
    expect(read(file('Product: MEHS', 'Units: IN', 'Color: 0 0 0 0', 'Color: 3 9 9 9'), 'hail').notes)
      .toEqual(['The values were read as inches, as the Units line of the file says.', 'In inches, nothing is drawn below 0, and the top color continues above 3.'])
    expect(read(file('Product: STP', 'Units: IN', 'Scale: 0.03937', 'Color: 0 0 0 0', 'Color: 8 9 9 9'), 'rain').notes[0]).toBe('The values were converted to inches with the Scale line of the file.')
    expect(read(file('Product: STP', 'Color: 0 0 0 0', 'Color: 200 9 9 9'), 'rain').notes[0]).toBe('The file names no unit, so the values were read as millimeters.')
    // The word goes in front, so that it is right after no number: not "1 thousands of feet".
    expect(read(writePal(first('tops'), 'tops', 'A'), 'tops').notes.at(-1)).toBe('In thousands of feet, nothing is drawn below 1, and the top color continues above 70.')
    expect(read(file('Product: CC', 'Units: %', 'Scale: 100', 'Color: 20 0 0 0', 'Color: 95 9 9 9'), 'rho').notes)
      .toEqual(['The values were converted with the Scale line of the file.', 'The lowest color continues below 0.2, and the top color continues above 0.95.'])
    expect(read(file('Product: CC', 'Units: NONE', 'Color: 0.2 0 0 0', 'Color: 0.95 9 9 9'), 'rho').notes[0]).toBe('The values were read as plain numbers with no unit, as the Units line of the file says.')
  })

  it.each(usable)('%s: no note has a short sign for a unit that has a word', (slot) => {
    const info = slotInfo(slot)
    const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    const texts = [writePal(first(slot), slot, 'A'), ...info.units.filter((u) => u.pal.length > 0).map((u) => file(`Units: ${u.pal[0]}`, ...first(slot).stops.map(([v], i) => `Color: ${Number(u.fromNative(v).toFixed(6))} ${i} ${i} ${i}`)))]
    for (const text of texts) {
      const said = read(text, slot).notes.join(' ')
      expect(said).not.toMatch(/undefined|a plain number/)
      for (const { name, word } of info.units) {
        if (name && name !== word) expect(said).not.toMatch(new RegExp(`(\\d|read as|converted to) ${escaped(name)}([ ,.]|$)`))
      }
    }
  })
})

describe('the name of a palette', () => {
  const colors = ['Color: 0 0 0 0', 'Color: 60 9 9 9']

  it('comes back from a file that Hookline wrote', () => {
    expect(read(writePal(first('velocity'), 'velocity', 'Evening storms'), 'velocity').name).toBe('Evening storms')
    const text = writePal(first('reflectivity'), 'reflectivity', '  Tempête ; 雷达\t2 ')
    expect(read(text, 'reflectivity').name).toBe('Tempête ; 雷达 2')
    // Saved by another program in between, with its line ends and its mark.
    expect(read(`\uFEFF${text.replaceAll('\n', '\r\n')}`, 'reflectivity').name).toBe('Tempête ; 雷达 2')
    expect(read(text.replaceAll('\n', '\r'), 'reflectivity').name).toBe('Tempête ; 雷达 2')
    // Without a name, writePal puts the product's name there.
    expect(read(writePal(first('velocity'), 'velocity', ''), 'velocity').name).toBe('Velocity')
    // Never longer than the name of a kept palette can be.
    expect(read(writePal(first('velocity'), 'velocity', 'x'.repeat(100)), 'velocity').name).toBe('x'.repeat(MAX_NAME))
  })

  it('is never guessed from a file of another program', () => {
    const none = (...lines: string[]) => expect(read(file(...lines, ...colors), 'reflectivity')).not.toHaveProperty('name')
    none('; Evening storms', 'Product: BR')
    none('; Evening storms', '', '; Color table written by Hookline.')
    none('Product: BR', '; Color table written by Hookline.')
    none(';Evening storms', '; Color table written by Hookline.')
    none(';  ', '; Color table written by Hookline.')
    none('; Evening storms', '; color table written by hookline')
    none('; Color table written by Hookline.')
  })
})

describe('line ends and long entries', () => {
  const colors = ['Color: 0 0 0 0', 'Color: 60 9 9 9']

  it('reads the line ends of an old Mac, and counts its lines', () => {
    expect(valuesOf('Product: BR\rColor: 0 0 0 0\rColor: 60 9 9 9\r', 'reflectivity')).toEqual([0, 60])
    expect(refusal('Product: BR\rColor: 0 0 0 0\rColor: 6O 9 9 9\r', 'reflectivity')).toBe('Line 3: "6O" is not a number.')
    // Every kind of line end counts once, also when a file has them mixed.
    expect(refusal('Product: BR\r\nUnits: DBZ\rColor: 0 0 0 0\n\r\nColor: 6O 9 9 9', 'reflectivity')).toBe('Line 5: "6O" is not a number.')
    const own = writePal(first('reflectivity'), 'reflectivity', 'Storm').replaceAll('\n', '\r')
    expect(read(own, 'reflectivity').palette).toEqual(first('reflectivity'))
  })

  it('refuses an entry of 150,000 digits at once, wherever it stands', () => {
    const digits = '1'.repeat(150_000)
    const started = performance.now()
    expect(refusal(file('Product: BR', `Color: ${digits}x 1 2 3`, ...colors), 'reflectivity')).toBe(`Line 2: "${'1'.repeat(40)}..." is too long to be a number.`)
    expect(refusal(file(`Color: ${digits} 1 2 3`, ...colors), 'reflectivity')).toBe(`Line 1: "${'1'.repeat(40)}..." is too long to be a number.`)
    expect(refusal(file(`Scale: ${digits}x`, ...colors), 'velocity')).toBe(`Line 1: "${'1'.repeat(40)}..." is too long to be a number.`)
    expect(refusal(file(`Offset: -${digits}.x`, ...colors), 'velocity')).toMatch(/^Line 1: .* is too long to be a number\.$/)
    expect(refusal(file(`Color: 30 ${digits}x 2 3`, ...colors), 'reflectivity')).toMatch(/^Line 1: .* is not a color number\./)
    expect(refusal(file(`RF: 1 2 ${digits}x`, ...colors), 'velocity')).toMatch(/^Line 1: .* is not a color number\./)
    // In a comment it is only a comment, also where Hookline's own comment would be.
    expect(readPal(file(`; hookline lowest=${digits}x`, ...colors), 'reflectivity')).toHaveProperty('palette')
    expect(readPal(file(`; ${digits}x`, `Color: 0 0 0 0 ; ${digits.slice(0, 30_000)}x`, colors[1]!), 'reflectivity')).toHaveProperty('palette')
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it('reads a number of 40 characters, and no longer one', () => {
    expect(valuesOf(file(`Color: ${'0'.repeat(38)}30 1 2 3`, 'Color: 60 4 5 6'), 'reflectivity')).toEqual([30, 60])
    expect(refusal(file(`Color: ${'0'.repeat(39)}30 1 2 3`, ...colors), 'reflectivity')).toBe(`Line 1: "${'0'.repeat(39)}3..." is too long to be a number.`)
  })
})
