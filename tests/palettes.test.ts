import { describe, expect, it } from 'vitest'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { PALETTES, type Palette } from '../src/core/colors'
import { CLASH, clashes, distance, lab } from '../src/core/contrast'
import { SLOTS, SLOT_OF, bandsOf, nativeTicks, productsOf, shareOf, slotIn, slotInfo, stepAt, tidy, valueAtShare, type Slot } from '../src/core/palettes'
import { PRODUCTS } from '../src/core/products/catalog'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m.
const M_PER_MILE = 1609.344

describe('what can be colored', () => {
  it('every product has a slot, and every slot of radar pictures has a product', () => {
    for (const product of PRODUCTS) expect(SLOTS.some((s) => s.slot === SLOT_OF[product]), product).toBe(true)
    for (const { slot } of SLOTS) expect(productsOf(slot).length > 0, slot).toBe(!slot.startsWith('sat-'))
    expect(productsOf('velocity').sort()).toEqual(['CLEAN', 'SRV', 'VEL'])
    expect(productsOf('reflectivity').sort()).toEqual(['CREF', 'REF'])
  })

  it('the legend values rise, and cover what the first palette draws', () => {
    for (const info of SLOTS) {
      const ticks = nativeTicks(info)
      const { kinds, stops } = BUILT_IN[info.slot][0]!.palette
      if (kinds) {
        expect(ticks, info.slot).toEqual([])
        expect(Object.keys(info.kinds!).map(Number).sort((a, b) => a - b)).toEqual(stops.map(([v]) => v))
        continue
      }
      for (let i = 1; i < ticks.length; i++) expect(ticks[i]!, `${info.slot} tick ${i}`).toBeGreaterThan(ticks[i - 1]!)
      expect(ticks.length).toBeGreaterThanOrEqual(5)
      // No more than a small part of the palette lies off either end of the bar.
      const [low, high] = [stops[0]![0], stops.at(-1)![0]]
      expect(ticks[0]!, `${info.slot} low`).toBeLessThanOrEqual(low + (high - low) * 0.05)
      expect(ticks.at(-1)!, `${info.slot} high`).toBeGreaterThanOrEqual(high - (high - low) * 0.15)
    }
  })

  it('can be shown in another of their units, with round values that reach about as far', () => {
    for (const slot of ['velocity', 'width'] as const) {
      const usual = slotInfo(slot)
      const [low, high] = [nativeTicks(usual)[0]!, nativeTicks(usual).at(-1)!]
      for (const unit of ['m/s', 'kt']) {
        const other = slotIn(usual, unit)
        expect(other.units[other.shown]!.name, `${slot} ${unit}`).toBe(unit)
        // Nothing else is changed, but the names of the steps of wind: see the test of those below.
        expect({ ...other, shown: usual.shown, ticks: usual.ticks, steps: usual.steps }, `${slot} ${unit}`).toEqual(usual)
        // Round values, evenly spaced, with zero among them.
        const step = other.ticks[1]! - other.ticks[0]!
        expect(step % (unit === 'kt' ? 10 : 5), `${slot} ${unit}`).toBe(0)
        other.ticks.forEach((t, i) => expect(t).toBe(other.ticks[0]! + i * step))
        expect(other.ticks).toContain(0)
        // The same stretch of values as the usual bar, to within the next round value.
        const [first, last] = [nativeTicks(other)[0]!, nativeTicks(other).at(-1)!]
        expect(Math.abs(first - low), `${slot} ${unit} low`).toBeLessThanOrEqual(usual.units[other.shown]!.toNative(step))
        expect(Math.abs(last - high), `${slot} ${unit} high`).toBeLessThanOrEqual(usual.units[other.shown]!.toNative(step))
        // The same object every time, so that nothing is drawn again for nothing.
        expect(slotIn(usual, unit)).toBe(other)
      }
      // The unit it leads with already, and one it does not have, give the slot itself.
      expect(slotIn(usual, 'mph')).toBe(usual)
      expect(slotIn(usual, 'furlongs')).toBe(usual)
      expect(usual.units[usual.shown]!.name).toBe('mph')
    }
    expect(slotIn(slotInfo('velocity'), 'kt').ticks).toEqual([-120, -80, -40, 0, 40, 80, 120])
    expect(slotIn(slotInfo('width'), 'm/s').ticks).toEqual([0, 5, 10, 15, 20, 25, 30])
    // A slot without speeds is not changed by asking for one.
    for (const info of SLOTS) if (!['velocity', 'width'].includes(info.slot)) for (const unit of ['kt', 'm/s', 'mph', 'km']) expect(slotIn(info, unit), info.slot).toBe(info)
  })

  it('units convert there and back, by the exact definitions', () => {
    for (const info of SLOTS) for (const unit of info.units) for (const v of [-40, 0, 12.5, 100]) expect(unit.toNative(unit.fromNative(v)), `${info.slot} ${unit.name}`).toBeCloseTo(v, 9)
    const [ms, mph, kt, kph] = slotInfo('velocity').units
    expect(ms!.fromNative(10)).toBe(10)
    expect(mph!.fromNative(10)).toBeCloseTo(22.36936, 5) // 1 mile is 1609.344 m.
    expect(kt!.fromNative(10)).toBeCloseTo(19.43844, 5) // 1 nautical mile is 1852 m.
    expect(kph!.fromNative(10)).toBeCloseTo(36, 9)
    expect(slotInfo('hail').units[1]!.fromNative(25.4)).toBeCloseTo(1, 9)
    expect(slotInfo('tops').units[1]!.fromNative(10)).toBeCloseTo(3.048, 9)
    const [, kelvin, fahrenheit] = slotInfo('sat-IR').units
    expect(kelvin!.fromNative(-40)).toBeCloseTo(233.15, 9)
    expect(fahrenheit!.fromNative(-40)).toBeCloseTo(-40, 9)
    expect(fahrenheit!.toNative(32)).toBeCloseTo(0, 9)
  })

  it('has feet for echo tops, a thousand to the unit that palettes hold', () => {
    const [kft, km, ft] = slotInfo('tops').units
    expect([kft!.name, km!.name, ft!.name]).toEqual(['kft', 'km', 'ft'])
    expect(ft!.fromNative(35)).toBe(35000)
    expect(ft!.toNative(45000)).toBe(45)
    // Color tables count from kilometers, so that unit has to keep its place. See SlotInfo.palUnit.
    expect(slotInfo('tops').palUnit).toBe(1)
  })

  it('palettes hold the same unit as ever', () => {
    expect(Object.fromEntries(SLOTS.map((s) => [s.slot, s.units[0]!.name]))).toEqual({
      reflectivity: 'dBZ', velocity: 'm/s', width: 'm/s', zdr: 'dB', rho: '', phi: '°', kdp: '°/km', shear: '/ks', rotation: '/ks', tops: 'kft', vil: 'kg/m²', rate: 'in/h', rain: 'in', hail: 'mm',
      class: '', debris: '', 'sat-IR': '°C', 'sat-VAPOR': '°C', 'sat-VISIBLE': '',
    })
    for (const info of SLOTS) expect(info.units[0]!.fromNative(12.5), info.slot).toBe(12.5)
  })

  it('every unit has a word for a sentence, since "in" and "" read badly in one', () => {
    const words: Record<string, string> = {
      dBZ: 'dBZ', 'm/s': 'meters per second', mph: 'miles per hour', kt: 'knots', 'km/h': 'kilometers per hour', in: 'inches', mm: 'millimeters', cm: 'centimeters', kft: 'thousands of feet',
      km: 'kilometers', ft: 'feet', '°C': 'degrees Celsius', K: 'kelvins', '°F': 'degrees Fahrenheit', '%': 'percent', dB: 'decibels', '°': 'degrees', '°/km': 'degrees per kilometer',
      'kg/m²': 'kilograms per square meter', 'in/h': 'inches per hour', 'mm/h': 'millimeters per hour', '/ks': 'thousandths per second', 'per second': 'per second', '': 'a plain number',
    }
    const seen = new Set<string>()
    for (const info of SLOTS) for (const unit of info.units) {
      expect(unit.word, `${info.slot} ${unit.name}`).toBe(words[unit.name])
      seen.add(unit.name)
    }
    expect([...seen].sort()).toEqual(Object.keys(words).sort())
  })

  it('knows the everyday spellings of units in color table files', () => {
    const named = (slot: Slot, spelling: string) => slotInfo(slot).units.find((u) => u.pal.includes(spelling))?.name
    expect([named('rho', '%'), named('rho', 'PERCENT'), named('rho', 'PCT'), named('rho', 'NONE')]).toEqual(['%', '%', '%', ''])
    for (const slot of ['velocity', 'width'] as const) expect(['KPH', 'KM/H', 'KM/HR', 'KMH', 'KT', 'KTS', 'KNOTS', 'MPH', 'MPS'].map((s) => named(slot, s)), slot).toEqual(['km/h', 'km/h', 'km/h', 'km/h', 'kt', 'kt', 'kt', 'mph', 'm/s'])
    for (const slot of ['rain', 'hail'] as const) expect(['IN', 'IN.', 'INCH', 'INCHES', 'MM'].map((s) => named(slot, s)), slot).toEqual(['in', 'in', 'in', 'in', 'mm'])
    expect(['KFT', 'KM', 'FT', 'FEET'].map((s) => named('tops', s))).toEqual(['kft', 'km', 'ft', 'ft'])
    expect(['IN/HR', 'MM/HR'].map((s) => named('rate', s))).toEqual(['in/h', 'mm/h'])
    for (const info of SLOTS) {
      const spellings = info.units.flatMap((u) => u.pal)
      // A file's unit is looked up in capitals, and may name one unit only.
      for (const spelling of spellings) expect(spelling, info.slot).toBe(spelling.toUpperCase())
      expect(new Set(spellings).size, info.slot).toBe(spellings.length)
    }
    // What is written first into a file that Hookline exports stays as it was.
    expect(SLOTS.filter((s) => s.pal.length > 0).map((s) => s.units[0]!.pal[0])).toEqual(['DBZ', 'MPS', 'MPS', 'DB', 'NONE', 'DEG', 'DEG/KM', 'KFT', 'KG/M^2', 'IN', 'MM'])
  })

  it('places values on the bar evenly by legend value, and back', () => {
    const ticks = nativeTicks(slotInfo('rain'))
    expect(shareOf(ticks, 0.01)).toBe(0)
    expect(shareOf(ticks, 12)).toBe(1)
    expect(shareOf(ticks, 99)).toBe(1)
    expect(shareOf(ticks, -1)).toBe(0)
    expect(shareOf(ticks, 0.1)).toBeCloseTo(1 / 9, 9) // The second of ten values.
    expect(shareOf(ticks, 1.5)).toBeCloseTo(4.5 / 9, 9)
    for (const info of SLOTS) {
      const t = nativeTicks(info)
      if (t.length < 2) continue
      for (let s = 0; s <= 1; s += 0.01) expect(shareOf(t, valueAtShare(t, s)), `${info.slot} ${s}`).toBeCloseTo(s, 9)
    }
  })

  it('names the steps of the simple view without gaps, inside the legend', () => {
    for (const info of SLOTS) {
      const bands = bandsOf(info)
      const ticks = nativeTicks(info)
      if (ticks.length === 0) {
        expect(bands).toEqual([])
        continue
      }
      expect(bands.length, info.slot).toBeGreaterThanOrEqual(3)
      expect(bands[0]!.from).toBe(ticks[0])
      expect(bands.at(-1)!.to).toBe(ticks.at(-1))
      for (let i = 1; i < bands.length; i++) expect(bands[i]!.from, `${info.slot} ${i}`).toBe(bands[i - 1]!.to)
      expect(new Set(bands.map((b) => b.name)).size).toBe(bands.length)
    }
    expect(bandsOf(slotInfo('zdr'))[0]!.name).toBe('-4 to -2 dB')
  })

  it('the lowest and the highest named step are open, as the cursor reading is', () => {
    for (const info of SLOTS) {
      const bands = bandsOf(info)
      const ticks = nativeTicks(info)
      if (!info.steps) {
        // Stretches between two legend values end at both.
        for (const band of bands) expect(band.open, `${info.slot} ${band.name}`).toBeUndefined()
        continue
      }
      expect(bands.map((b) => b.open), info.slot).toEqual(['below', ...bands.slice(2).map(() => undefined), 'above'])
      // Far beyond the legend the reading still gives the name of the open step.
      expect(stepAt(info.steps, ticks[0]! - 1e6).name, info.slot).toBe(bands[0]!.name)
      expect(stepAt(info.steps, ticks.at(-1)! + 1e6).name, info.slot).toBe(bands.at(-1)!.name)
      // The row is still drawn only as far as the legend goes.
      expect([bands[0]!.from, bands.at(-1)!.to], info.slot).toEqual([ticks[0], ticks.at(-1)])
      for (const band of bands) expect(Number.isFinite(band.from) && Number.isFinite(band.to) && band.to > band.from, `${info.slot} ${band.name}`).toBe(true)
    }
    expect(bandsOf(slotInfo('hail')).at(-1)).toEqual({ from: 69.85, to: 101.6, name: 'Baseball-size hail possible', open: 'above' })
    expect(bandsOf(slotInfo('reflectivity'))[0]).toEqual({ from: 0, to: 20, name: 'Very weak echo: drizzle, flurries, or not weather at all', open: 'below' })
    expect(bandsOf(slotInfo('reflectivity'))[1]).toEqual({ from: 20, to: 35, name: 'Light rain or snow' })
    expect(stepAt(slotInfo('reflectivity').steps!, 44.9).short).toBe('Steady')
    expect(stepAt(slotInfo('reflectivity').steps!, -30).short).toBe('Very weak')
  })

  it('names the rows of wind and spectrum width in the unit they are shown in, at the same limits', () => {
    const rows = (slot: Slot, unit: string) => bandsOf(slotIn(slotInfo(slot), unit))
    const names = (slot: Slot, unit: string) => rows(slot, unit).map((b) => b.name)
    // Spectrum width has no named steps: its rows are the stretches between the values of the bar on the map.
    expect(names('width', 'mph')).toEqual(['0 to 10 mph', '10 to 20 mph', '20 to 30 mph', '30 to 40 mph', '40 to 50 mph', '50 to 60 mph'])
    expect(names('width', 'kt')).toEqual(['0 to 10 kt', '10 to 20 kt', '20 to 30 kt', '30 to 40 kt', '40 to 50 kt', '50 to 60 kt'])
    expect(names('width', 'm/s')).toEqual(['0 to 5 m/s', '5 to 10 m/s', '10 to 15 m/s', '15 to 20 m/s', '20 to 25 m/s', '25 to 30 m/s'])
    // The steps of wind are at 30 and 60 mph in every unit: 26.07 and 52.14 knots, 13.41 and 26.82 m/s.
    // They are written as speeds are everywhere: whole miles per hour and knots, a tenth of a meter per second.
    const sides = (slow: string, mid: string, fast: string) => [
      `${fast} toward the radar`, `${mid} toward the radar`, `${slow} toward the radar`, `${slow} away from the radar`, `${mid} away from the radar`, `${fast} away from the radar`,
    ]
    expect(names('velocity', 'mph')).toEqual(sides('Up to 30 mph', '30 to 60 mph', 'Over 60 mph'))
    expect(names('velocity', 'kt')).toEqual(sides('Up to 26 kt', '26 to 52 kt', 'Over 52 kt'))
    expect(names('velocity', 'm/s')).toEqual(sides('Up to 13.4 m/s', '13.4 to 26.8 m/s', 'Over 26.8 m/s'))
    expect(slotIn(slotInfo('velocity'), 'kt').steps!.map((s) => s.short)).toEqual(['52+', '26 to 52', 'to 26', 'to 26', '26 to 52', '52+'])
    for (const slot of ['velocity', 'width'] as const) for (const unit of ['kt', 'm/s']) {
      for (const name of names(slot, unit)) {
        expect(name, `${slot} ${unit}`).not.toContain('mph')
        expect(name, `${slot} ${unit}`).toContain(` ${unit}`)
      }
      // Without gaps, from one end of that unit's bar to the other.
      const [bands, ticks] = [rows(slot, unit), nativeTicks(slotIn(slotInfo(slot), unit))]
      expect([bands[0]!.from, bands.at(-1)!.to], `${slot} ${unit}`).toEqual([ticks[0], ticks.at(-1)])
      for (let i = 1; i < bands.length; i++) expect(bands[i]!.from, `${slot} ${unit} ${i}`).toBe(bands[i - 1]!.to)
      expect(new Set(bands.map((b) => b.name)).size).toBe(bands.length)
    }
    // Only the names differ. The steps start at the very same values, which palettes hold in meters per second.
    const usual = slotInfo('velocity').steps!.map((s) => s.from)
    expect(usual.slice(1).map((ms) => (ms * 3600) / M_PER_MILE)).toEqual([-60, -30, 0, 30, 60].map((mph) => expect.closeTo(mph, 9)))
    for (const unit of ['kt', 'm/s']) {
      expect(slotIn(slotInfo('velocity'), unit).steps!.map((s) => s.from), unit).toEqual(usual)
      expect(rows('velocity', unit).slice(1).map((b) => b.from), unit).toEqual(usual.slice(1))
      expect(rows('velocity', unit).map((b) => b.open), unit).toEqual(['below', undefined, undefined, undefined, undefined, 'above'])
    }
    // The simple view's names, and the slot itself, are as they were.
    expect(bandsOf(slotInfo('velocity')).map((b) => b.name)).toEqual(sides('Up to 30 mph', '30 to 60 mph', 'Over 60 mph'))
    expect(slotInfo('velocity').steps!.map((s) => s.short)).toEqual(['60+', '30 to 60', 'to 30', 'to 30', '30 to 60', '60+'])
  })

  it('writes numbers as short as they can be', () => {
    expect([tidy(5), tidy(0.25), tidy(-0), tidy(1 / 3), tidy(12.50001), tidy(1 / 3, 6)]).toEqual(['5', '0.25', '0', '0.333', '12.5', '0.333333'])
  })
})

describe('outlines that are hard to see', () => {
  it('finds the stretch of a palette that has nearly the color of an outline', () => {
    const orange = PALETTES.REF.stops.find(([v]) => v === 50)![1]
    const found = clashes(orange, PALETTES.REF)
    expect(found).toHaveLength(1)
    expect(found[0]!.from).toBeLessThan(50)
    expect(found[0]!.to).toBeGreaterThan(50)
    expect(found[0]!.to - found[0]!.from).toBeLessThan(12)
    expect(clashes('#00e1ff', PALETTES.REF)).toEqual([])
  })

  it('ignores values that are not drawn, and names kinds one by one', () => {
    const lowest = PALETTES.REF.stops[0]![1]
    expect(clashes(lowest, PALETTES.REF).length).toBeGreaterThan(0)
    expect(clashes(lowest, { ...PALETTES.REF, hideBelow: 20 })).toEqual([])
    const rain = PALETTES.CLASS.stops.find(([v]) => v === 6)![1]
    expect(clashes(rain, PALETTES.CLASS)).toEqual([{ from: 6, to: 6 }])
  })

  // Hookline's own gray and colors next to it, so that these do not move when a palette does.
  const gray = (stops: Palette['stops'], more: Partial<Palette> = {}): Palette => ({ unit: 'dBZ', stops, ...more })
  const allGray = gray([[0, '#808080'], [80, '#808080']])

  it('draws the line between near and far at CLASH, for colors that are close but not the same', () => {
    // One channel moved until the difference passes the limit: the last step inside it, and the first outside.
    const pairs: [inside: string, outside: string][] = [['#a38080', '#a48080'], ['#588080', '#578080'], ['#809480', '#809580'], ['#806d80', '#806c80'], ['#808099', '#80809a'], ['#808066', '#808065']]
    for (const [inside, outside] of pairs) {
      expect(clashes(inside, allGray), inside).toEqual([{ from: 0, to: 80 }])
      expect(clashes(outside, allGray), outside).toEqual([])
      expect(distance(lab([0x80, 0x80, 0x80]), lab(inside.match(/\w\w/g)!.map((h) => Number.parseInt(h, 16)))), inside).toBeLessThan(CLASH)
      expect(distance(lab([0x80, 0x80, 0x80]), lab(outside.match(/\w\w/g)!.map((h) => Number.parseInt(h, 16)))), outside).toBeGreaterThanOrEqual(CLASH)
    }
    // The closest of these lie at 14.97 and 15.01, which is where the limit has to be.
    expect(distance(lab([0x80, 0x80, 0x80]), lab([0x80, 0x94, 0x80]))).toBeCloseTo(14.97, 2)
    expect(distance(lab([0x80, 0x80, 0x80]), lab([0x80, 0x80, 0x9a]))).toBeCloseTo(15.01, 2)
    // On a palette that passes through the gray, the stretch around it is found, and it is wider for a nearer color.
    const through = gray([[0, '#000000'], [40, '#808080'], [80, '#ffffff']])
    const [exact, near] = [clashes('#808080', through), clashes('#a38080', through)]
    expect(exact).toHaveLength(1)
    expect(near).toHaveLength(1)
    expect(exact[0]!.from).toBeLessThan(near[0]!.from)
    expect(near[0]!.from).toBeLessThanOrEqual(40)
    expect(near[0]!.to).toBeGreaterThanOrEqual(40)
    expect(exact[0]!.to).toBeGreaterThan(near[0]!.to)
  })

  it('gives one value, never a backwards range, when the lowest value shown is at or above the last point', () => {
    const red = gray([[0, '#000000'], [80, '#ff3347']])
    expect(clashes('#ff3347', { ...red, hideBelow: 80 })).toEqual([{ from: 80, to: 80 }])
    expect(clashes('#ff3347', { ...red, hideBelow: 90 })).toEqual([{ from: 90, to: 90 }])
    expect(clashes('#f03347', { ...red, hideBelow: 90 })).toEqual([{ from: 90, to: 90 }])
    expect(clashes('#000000', { ...red, hideBelow: 90 })).toEqual([])
    for (const palette of [red, allGray, PALETTES.REF, PALETTES.VEL]) for (const hideBelow of [-1000, 0, 40, 79.99, 80, 1000]) for (const outline of ['#ff3347', '#808080', '#000000']) {
      for (const { from, to } of clashes(outline, { ...palette, hideBelow })) {
        expect(to, `${outline} over ${JSON.stringify(palette.stops[0])} from ${hideBelow}`).toBeGreaterThanOrEqual(from)
        expect(from).toBeGreaterThanOrEqual(hideBelow)
      }
    }
  })

  it('finds a band or a step that is narrower than the distance between two samples', () => {
    // A tenth of a dBZ of red in 80 of black, and a short step of a stepped palette.
    const narrow = gray([[0, '#000000'], [41, '#000000'], [41, '#ff3347', '#ff3347'], [41.1, '#000000'], [80, '#000000']])
    expect(clashes('#ff3347', narrow)).toEqual([{ from: 41, to: 41 }])
    const step = gray([[0, '#000000'], [50.1, '#ff3347'], [50.2, '#ffffff'], [80, '#ffffff']], { stepped: true })
    expect(clashes('#ff3347', step)).toEqual([{ from: 50.1, to: 50.1 }])
    // Only the part of it that is drawn counts.
    expect(clashes('#ff3347', { ...step, hideBelow: 50.15 })).toEqual([{ from: 50.15, to: 50.15 }])
    expect(clashes('#ff3347', { ...step, hideBelow: 50.2 })).toEqual([])
  })

  it('measures color difference as CIELAB does', () => {
    expect(lab([255, 255, 255])[0]).toBeCloseTo(100, 1)
    expect(lab([0, 0, 0])).toEqual([0, 0, 0])
    // Pure sRGB red: L* 53.2, a* 80.1, b* 67.2 (IEC 61966-2-1 primaries under D65).
    const red = lab([255, 0, 0])
    expect([red[0], red[1], red[2]].map((v) => Math.round(v))).toEqual([53, 80, 67])
    expect(distance(lab([10, 20, 30]), lab([10, 20, 30]))).toBe(0)
    // Delta E*ab is the straight distance: 3, 4 and 12 apart make 13.
    expect(distance([50, 0, 0], [53, 4, 12])).toBe(13)
  })
})
