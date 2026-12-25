import { describe, expect, it } from 'vitest'
import { BUILT_IN, DEFAULT_ID, type BuiltIn } from '../src/core/built-in-palettes'
import { cleanPalette } from '../src/core/color-settings'
import { colorAt, FOLDED, PALETTES, parseColor, type Palette } from '../src/core/colors'
import { distance, lab, type Lab } from '../src/core/contrast'
import { nativeTicks, slotInfo, SLOT_OF, SLOTS, type Slot } from '../src/core/palettes'
import { CATALOG } from '../src/core/products/catalog'
import { SATELLITE_PALETTES } from '../src/core/satellite-colors'

const SLOT_NAMES = SLOTS.map((s) => s.slot)
const ALL: [Slot, BuiltIn][] = SLOT_NAMES.flatMap((slot) => BUILT_IN[slot].map((b): [Slot, BuiltIn] => [slot, b]))
const label = ([slot, b]: [Slot, BuiltIn]) => `${slot}/${b.id}`
/** Every palette with this id, as rows for it.each. */
const withId = (id: string, slots: readonly Slot[] = SLOT_NAMES) =>
  slots.map((slot): [Slot, Palette] => [slot, BUILT_IN[slot].find((b) => b.id === id)?.palette ?? fail(`${slot} has no "${id}"`)])
function fail(message: string): never {
  throw new Error(message)
}

const MAP = lab(parseColor('#0c0d0e'))
const labAt = (palette: Palette, value: number): Lab => lab(colorAt(palette, value))
/** How strong a color is: its distance from the gray of the same lightness. */
const strength = ([, a, b]: Lab) => Math.hypot(a, b)
/** The values on the legend that are drawn. */
const legendValues = (slot: Slot, palette: Palette) => nativeTicks(slotInfo(slot)).filter((t) => t >= (palette.hideBelow ?? -Infinity))
/** The values that are drawn, lowest and highest. */
const drawn = (palette: Palette): [low: number, high: number] => [Math.max(palette.stops[0]![0], palette.hideBelow ?? -Infinity), palette.stops.at(-1)![0]]
/** 201 values from one to the other, in that order. */
const between = (from: number, to: number, count = 200) => Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count)
/** The largest fall of lightness along these values, and how much it rose in all. */
function climb(palette: Palette, values: readonly number[], see: (rgb: readonly number[]) => readonly number[] = (rgb) => rgb) {
  const light = values.map((v) => lab(see(colorAt(palette, v)))[0])
  return { dip: Math.max(0, ...light.slice(1).map((l, i) => light[i]! - l)), rise: light.at(-1)! - light[0]! }
}

// Machado, Oliveira and Fernandes (2009), "A physiologically-based model for simulation of color vision
// deficiency", IEEE Transactions on Visualization and Computer Graphics 15(6): full severity, applied to linear light.
const SIGHT = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
}
const seen = (rgb: readonly number[], m: readonly number[]) => {
  const line = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
  return [0, 3, 6].map((r) => {
    const v = Math.min(1, Math.max(0, m[r]! * line[0]! + m[r + 1]! * line[1]! + m[r + 2]! * line[2]!))
    return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
  })
}
const SIGHTS = Object.entries(SIGHT)

/** Amounts that only grow, and those with a middle that means "none" or "the same". */
const ONE_WAY: Slot[] = ['reflectivity', 'width', 'rho', 'phi', 'rotation', 'tops', 'vil', 'rate', 'rain', 'hail', 'sat-IR', 'sat-VAPOR', 'sat-VISIBLE']
const TWO_SIDED: Slot[] = ['velocity', 'zdr', 'kdp', 'shear']
const KINDS: Slot[] = ['class', 'debris']
const AMOUNTS = [...ONE_WAY, ...TWO_SIDED]
/**
 * Colder is lighter in these two, as in a photo from space and as in the colors Hookline
 * starts with: cloud is light and warm ground is dark. Everywhere else more is lighter.
 */
const LIGHTER_WHEN_LOWER: Slot[] = ['sat-IR', 'sat-VAPOR']

describe('the list of built-in palettes', () => {
  // Written out again on purpose: ids are kept in saved settings, so one that changes or goes must fail a test.
  const IDS: Record<Slot, string[]> = {
    reflectivity: ['hookline', 'traditional', 'contrast', 'colorblind'],
    velocity: ['hookline', 'greenred', 'contrast', 'colorblind'],
    width: ['hookline', 'contrast', 'colorblind'],
    zdr: ['hookline', 'traditional', 'contrast', 'colorblind'],
    rho: ['hookline', 'traditional', 'contrast', 'colorblind', 'lowstands'],
    phi: ['hookline', 'contrast', 'colorblind'],
    kdp: ['hookline', 'contrast', 'colorblind'],
    shear: ['hookline', 'contrast', 'colorblind'],
    rotation: ['hookline', 'contrast', 'colorblind'],
    tops: ['hookline', 'traditional', 'contrast', 'colorblind'],
    vil: ['hookline', 'traditional', 'contrast', 'colorblind'],
    rate: ['hookline', 'traditional', 'contrast', 'colorblind'],
    rain: ['hookline', 'traditional', 'contrast', 'colorblind'],
    hail: ['hookline', 'traditional', 'contrast', 'colorblind'],
    class: ['hookline', 'contrast', 'colorblind'],
    debris: ['hookline', 'contrast', 'colorblind'],
    'sat-IR': ['hookline', 'contrast', 'colorblind', 'gray', 'enhanced'],
    'sat-VAPOR': ['hookline', 'contrast', 'colorblind', 'gray'],
    'sat-VISIBLE': ['hookline', 'contrast', 'colorblind', 'gray'],
  }
  const NAMES: Record<string, string> = {
    hookline: 'Hookline', traditional: 'Traditional', contrast: 'High contrast', colorblind: 'Color-blind friendly',
    greenred: 'Green and red', gray: 'Plain gray', enhanced: 'Cold tops in color', lowstands: 'Low values stand out',
  }
  const USUAL: Record<Slot, Palette> = {
    reflectivity: PALETTES.REF, velocity: PALETTES.VEL, width: PALETTES.SW, zdr: PALETTES.ZDR, rho: PALETTES.RHO, phi: PALETTES.PHI, kdp: PALETTES.KDP,
    shear: PALETTES.SHEAR, rotation: PALETTES.ROTATION, tops: PALETTES.TOPS, vil: PALETTES.VIL, rate: PALETTES.RATE, rain: PALETTES.RAIN1, hail: PALETTES.MESH,
    class: PALETTES.CLASS, debris: PALETTES.DEBRIS, 'sat-IR': SATELLITE_PALETTES.IR, 'sat-VAPOR': SATELLITE_PALETTES.VAPOR, 'sat-VISIBLE': SATELLITE_PALETTES.VISIBLE,
  }

  it('covers every slot, and sorts each slot into amounts that grow, amounts with two sides, or kinds', () => {
    expect(Object.keys(BUILT_IN).toSorted()).toEqual(SLOT_NAMES.toSorted())
    expect([...AMOUNTS, ...KINDS].toSorted()).toEqual(SLOT_NAMES.toSorted())
    for (const slot of SLOT_NAMES) expect(BUILT_IN[slot][0]!.palette.kinds === true, slot).toBe(KINDS.includes(slot))
  })

  it.each(SLOT_NAMES)('%s: starts with the unchanged Hookline palette and has exactly the promised ones', (slot) => {
    expect(BUILT_IN[slot].map((b) => b.id)).toEqual(IDS[slot])
    expect(BUILT_IN[slot][0]!.id).toBe(DEFAULT_ID)
    expect(BUILT_IN[slot][0]!.palette).toBe(USUAL[slot])
    for (const b of BUILT_IN[slot]) expect(b.name, b.id).toBe(NAMES[b.id])
  })

  // Velocity has green and red in the place of a traditional one.
  it('gives every main product a traditional, a high-contrast and a color-blind friendly palette', () => {
    const main = [...new Set(CATALOG.filter((p) => p.group === 'Main').map((p) => SLOT_OF[p.id]))]
    expect(main.toSorted()).toEqual(['reflectivity', 'rho', 'velocity', 'zdr'])
    for (const slot of main) {
      const ids = BUILT_IN[slot].map((b) => b.id)
      expect(ids, slot).toEqual(expect.arrayContaining([slot === 'velocity' ? 'greenred' : 'traditional', 'contrast', 'colorblind']))
    }
  })

  it.each(SLOT_NAMES)('%s: ids and names are not used twice, and no two palettes are the same', (slot) => {
    const list = BUILT_IN[slot]
    expect(new Set(list.map((b) => b.id)).size).toBe(list.length)
    expect(new Set(list.map((b) => b.name)).size).toBe(list.length)
    expect(new Set(list.map((b) => JSON.stringify(b.palette))).size).toBe(list.length)
  })

  it.each(ALL.map((row) => [label(row), row[1]] as const))('%s: has a note of one sentence', (_label, b) => {
    expect(b.note).toMatch(/^[A-Z][^.!?]*(\.\d[^.!?]*)*\.$/)
    expect(b.note.length).toBeGreaterThan(20)
  })

  it.each(ALL.map((row) => [label(row), ...row] as const))('%s: fits its slot and is kept as it is when settings are read', (_label, slot, { palette }) => {
    const usual = USUAL[slot]
    expect(palette.unit).toBe(usual.unit)
    expect(palette.kinds).toBe(usual.kinds)
    expect(palette.hideBelow).toBe(usual.hideBelow)
    expect(palette.stepped).toBeUndefined()
    const values = palette.stops.map(([v]) => v)
    expect(values).toEqual(values.toSorted((a, b) => a - b))
    if (usual.kinds) expect(values).toEqual(usual.stops.map(([v]) => v))
    expect(values[0]!).toBeLessThanOrEqual(usual.stops[0]![0])
    expect(values.at(-1)!).toBeGreaterThanOrEqual(usual.stops.at(-1)![0])
    // Lower-case colors, real stops, and for kinds a solid color for every kind.
    expect(cleanPalette(palette, slot)).toEqual(palette)
    // The map never shows through a built-in palette.
    for (const [, color, end] of palette.stops) expect([color.length, end?.length ?? 7]).toEqual([7, 7])
  })
})

describe('color-blind friendly palettes of amounts that grow', () => {
  const rows = withId('colorblind', ONE_WAY)
  const values = (slot: Slot, palette: Palette) => {
    const [low, high] = drawn(palette)
    return LIGHTER_WHEN_LOWER.includes(slot) ? between(high, low) : between(low, high)
  }

  it.each(rows)('%s: lightness alone carries the amount', (slot, palette) => {
    const { dip, rise } = climb(palette, values(slot, palette))
    expect(dip).toBeLessThanOrEqual(0.5)
    expect(rise).toBeGreaterThanOrEqual(55)
  })

  it.each(rows)('%s: and still does for color-blind viewers', (slot, palette) => {
    for (const [name, matrix] of SIGHTS) {
      const { dip, rise } = climb(palette, values(slot, palette), (rgb) => seen(rgb, matrix))
      expect(dip, name).toBeLessThanOrEqual(0.5)
      expect(rise, name).toBeGreaterThanOrEqual(55)
    }
  })
})

describe('color-blind friendly palettes with two sides', () => {
  const rows = withId('colorblind', TWO_SIDED)

  it.each(rows)('%s: gets lighter away from zero on both sides', (_slot, palette) => {
    const [low, high] = drawn(palette)
    expect(low).toBeLessThan(0)
    expect(high).toBeGreaterThan(0)
    for (const end of [low, high]) {
      const { dip, rise } = climb(palette, between(0, end))
      expect(dip, `toward ${end}`).toBeLessThanOrEqual(0.5)
      expect(rise, `toward ${end}`).toBeGreaterThanOrEqual(25)
    }
  })

  // From a sixth of the shorter side, as the test of the usual velocity palette does, out to its end.
  it.each(rows)('%s: the two sides stay far apart for color-blind viewers', (_slot, palette) => {
    const [low, high] = drawn(palette)
    const short = Math.min(-low, high)
    for (const [name, matrix] of SIGHTS) {
      for (const size of between(short / 6, short, 20)) {
        const [below, above] = [-size, size].map((v) => lab(seen(colorAt(palette, v), matrix)))
        expect(distance(below!, above!), `${name} at ${size}`).toBeGreaterThan(25)
      }
    }
  })
})

describe('high-contrast palettes of amounts', () => {
  it.each(withId('contrast', AMOUNTS))('%s: neighbors on the legend are far apart, and all are far from the dark map', (slot, palette) => {
    // Every value on the legend that is drawn. One past the palette's end has the color of that end, so two of those would fail here.
    const ticks = legendValues(slot, palette)
    expect(ticks.length).toBeGreaterThanOrEqual(5)
    const colors = ticks.map((t) => labAt(palette, t))
    colors.forEach((color, i) => {
      expect(distance(color, MAP), `${ticks[i]} from the map`).toBeGreaterThanOrEqual(30)
      if (i > 0) expect(distance(color, colors[i - 1]!), `${ticks[i - 1]} and ${ticks[i]}`).toBeGreaterThanOrEqual(22)
    })
  })
})

describe('traditional palettes', () => {
  /** The family of a color, by which of red, green and blue lead it. */
  const kind = ([r, g, b]: readonly number[]): string =>
    r! > 235 && g! > 235 && b! > 235 ? 'white'
    : Math.max(r!, g!, b!) < 200 && Math.max(r!, g!, b!) - Math.min(r!, g!, b!) < 25 ? 'gray'
    : g! > r! + 40 && g! > b! + 40 ? 'green'
    : r! > 200 && g! > 160 && b! < 110 && Math.abs(r! - g!) < 60 ? 'yellow'
    : r! > 200 && g! > 80 && g! < 160 && b! < 110 ? 'orange'
    : r! > g! + 100 && r! > b! + 100 ? 'red'
    : r! > g! + 40 && b! > g! + 40 ? 'magenta'
    : b! > r! + 40 ? 'blue'
    : 'between'

  it('reflectivity is green near 25 dBZ, yellow near 40, red near 55 and magenta near 65', () => {
    const [[, palette]] = withId('traditional', ['reflectivity']) as [[Slot, Palette]]
    expect([12, 25, 40, 55, 65, 80].map((v) => kind(colorAt(palette, v)))).toEqual(['blue', 'green', 'yellow', 'red', 'magenta', 'white'])
  })

  it.each(withId('traditional', ['reflectivity', 'rain', 'rate', 'vil', 'tops', 'hail']))('%s: runs from blue through green, yellow, red and magenta to white', (slot, palette) => {
    // Along the legend, where small amounts get as much room as large ones.
    const ticks = nativeTicks(slotInfo(slot))
    const [low, high] = drawn(palette)
    const along = ticks.slice(1).flatMap((t, i) => between(ticks[i]!, t, 60)).filter((v) => v >= low && v <= high)
    const found = along.map((v) => kind(colorAt(palette, v)))
    const order = ['blue', 'green', 'yellow', 'red', 'magenta', 'white']
    const firsts = order.map((name) => found.indexOf(name))
    expect(firsts.every((at) => at >= 0), `${order.filter((_, i) => firsts[i]! < 0)} missing`).toBe(true)
    expect(firsts).toEqual(firsts.toSorted((a, b) => a - b))
    expect(kind(colorAt(palette, high))).toBe('white')
  })

  /** The families met along these values, each named once for every time it begins. */
  const families = (palette: Palette, values: readonly number[]) => {
    const named = values.map((v) => kind(colorAt(palette, v))).filter((name) => name !== 'between')
    return named.filter((name, i) => name !== named[i - 1])
  }

  it('differential reflectivity is cool and gray below zero, then blue, green, yellow, orange, red and white, each once', () => {
    const [[, palette]] = withId('traditional', ['zdr']) as [[Slot, Palette]]
    expect(drawn(palette)).toEqual([-4, 8])
    expect(families(palette, between(0, 8, 800))).toEqual(['blue', 'green', 'yellow', 'orange', 'red', 'white'])
    expect(families(palette, between(-4, -0.01, 399))).toEqual(['blue', 'gray'])
    // Nothing below zero is warm or strong, and what is next to zero has no color at all.
    for (const value of between(-4, -0.01)) {
      const color = labAt(palette, value)
      expect(color[2], `${value}`).toBeLessThan(0)
      expect(strength(color), `${value}`).toBeLessThan(35)
    }
    for (const value of between(-1, -0.01)) expect(strength(labAt(palette, value)), `${value}`).toBeLessThan(8)
  })

  it('correlation is dark and cool for low values, then green, yellow and orange, and red near 1, each once', () => {
    const [[, palette]] = withId('traditional', ['rho']) as [[Slot, Palette]]
    expect(drawn(palette)).toEqual([0.2, 1.05])
    expect(families(palette, between(0.2, 1.05, 850))).toEqual(['blue', 'green', 'yellow', 'orange', 'red'])
    for (const value of between(0.2, 0.49)) {
      const color = labAt(palette, value)
      expect(color[0], `${value}`).toBeLessThan(55)
      expect(color[2], `${value}`).toBeLessThan(0)
    }
    expect([0.85, 0.92, 0.96, 0.98, 1].map((v) => kind(colorAt(palette, v)))).toEqual(['green', 'yellow', 'orange', 'red', 'red'])
  })

  it.each(withId('traditional', SLOT_NAMES.filter((slot) => BUILT_IN[slot].some((b) => b.id === 'traditional'))))('%s: every value on the legend is far from the dark map', (slot, palette) => {
    for (const tick of legendValues(slot, palette)) expect(distance(labAt(palette, tick), MAP), `${tick}`).toBeGreaterThanOrEqual(30)
  })
})

describe('correlation with low values that stand out', () => {
  const [[, palette]] = withId('lowstands', ['rho']) as [[Slot, Palette]]
  /** From here up the colors are quiet, and from the second value down they are bright: see built-in-palettes.ts. */
  const [QUIET_FROM, BRIGHT_FROM] = [0.97, 0.95]
  const quiet = between(QUIET_FROM, 1.05)
  /** How everyone sees a color, and how viewers with each kind of color blindness do. */
  type See = (rgb: readonly number[]) => readonly number[]
  const sights: [string, See][] = [['everyone', (rgb) => rgb], ...SIGHTS.map(([name, m]): [string, See] => [name, (rgb) => seen(rgb, m)])]

  it('keeps values near 1 in dark blue-gray', () => {
    for (const value of quiet) {
      const color = labAt(palette, value)
      expect(color[0], `${value}`).toBeLessThanOrEqual(45)
      expect(color[2], `${value}`).toBeLessThan(0)
      expect(strength(color), `${value}`).toBeLessThanOrEqual(20)
    }
  })

  // The usual palette has, at 0.98, nearly the orange that the usual reflectivity has at 51 dBZ.
  it('never gives values near 1 a color that the usual reflectivity has from 35 to 65 dBZ', () => {
    const rain = between(35, 65, 300).map((dbz) => labAt(PALETTES.REF, dbz))
    for (const value of quiet) {
      const color = labAt(palette, value)
      expect(Math.min(...rain.map((r) => distance(color, r))), `${value}`).toBeGreaterThanOrEqual(25)
    }
  })

  it('gets lighter the lower the value, also for color-blind viewers', () => {
    expect(labAt(palette, 0.5)[0] - labAt(palette, 1)[0]).toBeGreaterThanOrEqual(25)
    const [low, high] = drawn(palette)
    for (const [name, see] of sights) {
      const { dip, rise } = climb(palette, between(high, low), see)
      expect(dip, name).toBeLessThanOrEqual(0.5)
      expect(rise, name).toBeGreaterThanOrEqual(55)
    }
  })

  it('gets warmer the lower the value, from violet to yellow', () => {
    // Yellow against blue, the third number of CIELAB, down to where the color pales toward white.
    const yellow = between(BRIGHT_FROM, 0.5).map((v) => labAt(palette, v)[2])
    expect(Math.max(0, ...yellow.slice(1).map((b, i) => yellow[i]! - b))).toBeLessThanOrEqual(0.5)
    expect(yellow.at(-1)! - yellow[0]!).toBeGreaterThanOrEqual(50)
    for (const value of between(drawn(palette)[0], 0.9)) {
      const [r, , b] = colorAt(palette, value)
      expect(r - b, `${value}`).toBeGreaterThanOrEqual(30)
    }
  })

  it('sets lower values clearly apart from those near 1, also for color-blind viewers', () => {
    for (const [name, see] of sights) {
      const at = (value: number) => lab(see(colorAt(palette, value)))
      expect(distance(at(0.8), at(1)), `${name}, 0.8 and 1`).toBeGreaterThanOrEqual(20)
      expect(distance(at(BRIGHT_FROM), at(QUIET_FROM)), `${name}, ${BRIGHT_FROM} and ${QUIET_FROM}`).toBeGreaterThanOrEqual(20)
    }
  })

  it('is far from the dark map at every value on the legend', () => {
    for (const tick of legendValues('rho', palette)) expect(distance(labAt(palette, tick), MAP), `${tick}`).toBeGreaterThanOrEqual(30)
  })
})

describe('green and red velocity', () => {
  it('is green toward the radar, red away from it and dark near zero', () => {
    const [[, palette]] = withId('greenred', ['velocity']) as [[Slot, Palette]]
    for (const speed of [15, 30, 45]) {
      const [toward, away] = [colorAt(palette, -speed), colorAt(palette, speed)]
      expect(toward[1], `${-speed}`).toBeGreaterThan(Math.max(toward[0], toward[2]) + 60)
      expect(away[0], `${speed}`).toBeGreaterThan(Math.max(away[1], away[2]) + 60)
    }
    expect(labAt(palette, 0)[0]).toBeLessThan(Math.min(labAt(palette, -30)[0], labAt(palette, 30)[0]))
    expect(Math.max(...colorAt(palette, 0)) - Math.min(...colorAt(palette, 0))).toBeLessThan(10)
  })

  it('gets lighter with speed on both sides', () => {
    const [[, palette]] = withId('greenred', ['velocity']) as [[Slot, Palette]]
    for (const end of drawn(palette)) expect(climb(palette, between(0, end)).dip, `toward ${end}`).toBeLessThanOrEqual(0.5)
  })
})

describe('range folded color', () => {
  const rows = (['velocity', 'width'] as Slot[]).flatMap((slot) => BUILT_IN[slot].map((b) => [`${slot}/${b.id}`, b.palette] as const))
  it.each(rows)('%s: cannot be mistaken for a value', (_label, palette) => {
    const folded = lab(parseColor(palette.folded ?? FOLDED))
    const { stops } = palette
    for (const value of between(stops[0]![0], stops.at(-1)![0])) expect(distance(labAt(palette, value), folded), `${value}`).toBeGreaterThanOrEqual(18)
  })
})

describe('palettes of kinds', () => {
  /** The least distance between two kinds, as everyone sees them and as color-blind viewers do. */
  function closest(palette: Palette, sights: readonly (readonly number[])[]) {
    const views = palette.stops.map(([v]) => [lab(colorAt(palette, v)), ...sights.map((m) => lab(seen(colorAt(palette, v), m)))])
    let least = Infinity
    views.forEach((one, i) => views.slice(i + 1).forEach((two) => one.forEach((color, k) => (least = Math.min(least, distance(color, two[k]!))))))
    return least
  }
  const matrices = SIGHTS.map(([, m]) => m)

  it.each(withId('contrast', KINDS))('%s, high contrast: every kind is far from every other and from the dark map', (_slot, palette) => {
    // The usual palette of kinds has to reach 28, see colors.test.ts.
    expect(closest(palette, [])).toBeGreaterThan(28)
    for (const [v] of palette.stops) expect(distance(labAt(palette, v), MAP), `${v}`).toBeGreaterThanOrEqual(30)
  })

  // Reached: 29.5 for the kinds of precipitation, where the usual palette has 5.0, and 121 for debris, where it has 63.
  // Thirteen kinds cannot be pushed much further apart: a search without any wish for a kind's color stops near 30.5.
  it.each([['class', 29], ['debris', 115]] as [Slot, number][])('%s, color-blind friendly: no two kinds look alike with any kind of color blindness', (slot, reached) => {
    const [[, palette]] = withId('colorblind', [slot]) as [[Slot, Palette]]
    const least = closest(palette, matrices)
    expect(least).toBeGreaterThan(closest(BUILT_IN[slot][0]!.palette, matrices))
    expect(least).toBeGreaterThan(reached)
    for (const [v] of palette.stops) expect(distance(labAt(palette, v), MAP), `${v}`).toBeGreaterThanOrEqual(30)
  })
})

describe('satellite palettes', () => {
  it.each(withId('gray', ['sat-IR', 'sat-VAPOR', 'sat-VISIBLE']))('%s, plain gray: has no color at all and one direction', (slot, palette) => {
    const [low, high] = drawn(palette)
    const values = LIGHTER_WHEN_LOWER.includes(slot) ? between(high, low) : between(low, high)
    const grays = values.map((v) => colorAt(palette, v))
    for (const [r, g, b] of grays) expect([g, b]).toEqual([r, r])
    grays.slice(1).forEach(([r], i) => expect(r).toBeGreaterThanOrEqual(grays[i]![0]))
    expect(grays.at(-1)![0] - grays[0]![0]).toBeGreaterThan(200)
  })

  describe('infrared with cold tops in color', () => {
    const [[, palette]] = withId('enhanced', ['sat-IR']) as [[Slot, Palette]]
    const COLOR_BELOW = -50

    it('is gray for everything warmer, lighter the colder', () => {
      const grays = between(40, COLOR_BELOW).map((v) => colorAt(palette, v))
      for (const [r, g, b] of grays) expect([g, b]).toEqual([r, r])
      grays.slice(1).forEach(([r], i) => expect(r).toBeGreaterThanOrEqual(grays[i]![0]))
    })

    it('steps through clearly different colors for the coldest tops', () => {
      const cold = between(COLOR_BELOW - 0.25, -89.75, 158).map((v) => colorAt(palette, v))
      const steps = cold.filter((c, i) => i === 0 || c.join() !== cold[i - 1]!.join())
      // Flat steps: only as many colors as there are steps, and none comes back.
      expect(steps.length).toBeGreaterThanOrEqual(5)
      expect(new Set(steps.map((c) => c.join())).size).toBe(steps.length)
      const all = [colorAt(palette, COLOR_BELOW), ...steps].map((c) => lab(c))
      all.slice(1).forEach((color, i) => expect(distance(color, all[i]!), `step ${i}`).toBeGreaterThan(40))
    })
  })
})

it('Traditional reflectivity changes its family of color exactly where the reading changes its name', () => {
  const { stops } = BUILT_IN.reflectivity.find((b) => b.id === 'traditional')!.palette
  const names = slotInfo('reflectivity').steps!.slice(1).map((s) => s.from)
  expect(names).toEqual([20, 35, 45, 55, 65])
  for (const from of names) expect(stops.some(([v]) => v === from), `a color begins at ${from} dBZ`).toBe(true)
  // Red is "very heavy" and magenta is "likely hail", as the help says of Hookline's own colors.
  const [red, magenta] = [colorAt({ unit: 'dBZ', stops }, 56), colorAt({ unit: 'dBZ', stops }, 66)]
  expect(red[0] > red[1] + 80 && red[0] > red[2] + 80).toBe(true)
  expect(magenta[0] > magenta[1] + 60 && magenta[2] > magenta[1] + 60).toBe(true)
})
