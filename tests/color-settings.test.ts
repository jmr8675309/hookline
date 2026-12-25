import { isDeepStrictEqual } from 'node:util'
import { describe, expect, it } from 'vitest'
import { ALERT_KINDS } from '../src/core/alerts'
import { BUILT_IN, DEFAULT_ID } from '../src/core/built-in-palettes'
import {
  FIRST_COLORS, MAX_NAME, MAX_SAVED, MAX_STOPS, MIN_OPACITY, addStop, chosenOf, choose, cleanColors, cleanPalette, colorBand, copyName, edit, isUsual, paletteFor, paletteOf, remove, rename,
  resetAll, resetSlot, saveAs, saveOver, toHex, usualWarningColor, warningColorOf, whyNotKept, withBand, withFolded, withHideBelow, withKind, withOpacity, withStepped, withStop, withWarning,
  withWarnings, withoutStop,
  type ColorSettings,
} from '../src/core/color-settings'
import { PALETTES, buildLookup, colorAt, rgbaAt, type Palette, type Stop } from '../src/core/colors'
import { SLOTS, bandsOf, nativeTicks, slotInfo, stepAt, type Slot } from '../src/core/palettes'
import { describeSimply } from '../src/core/products/catalog'

const REF = PALETTES.REF
const at = (lut: Uint8Array, code: number) => Array.from(lut.subarray(code * 4, code * 4 + 4))
/** A stop that is put in holds a color in whole numbers, so a blend that runs through it can differ by one step of 255. */
const same = (got: readonly number[], want: readonly number[], where: string) => {
  if (want.some((v, i) => !(Math.abs(got[i]! - v) <= 1))) expect.fail(`${where}: ${got} for ${want}`)
}
/** The same without any leeway. Like `same`, it only does work when something is wrong, since it is asked many thousands of times. */
const exactly = (got: readonly number[], want: readonly number[], where: string) => {
  if (got.length !== want.length || want.some((v, i) => got[i] !== v)) expect.fail(`${where}: ${got} for ${want}`)
}
/** Every tenth of a dBZ from below the palette to above it. */
const values = Array.from({ length: 1000 }, (_, i) => -10 + i / 10)
/** Values from far below a stretch to far above it, with every given value and a hair to each side of it. */
const across = (low: number, high: number, marks: readonly number[], count = 300): number[] => [
  ...Array.from({ length: count + 1 }, (_, i) => low - (high - low) + ((high - low) * 3 * i) / count),
  ...marks.flatMap((m) => [m - 1e-6, m, m + 1e-6]),
]
const valuesOf = (palette: Palette) => palette.stops.map(([v]) => v)
/** What a restart makes of a palette. */
const reloaded = (palette: Palette, slot: Slot) => cleanPalette(JSON.parse(JSON.stringify(palette)), slot)
/** Fails unless a restart brings back the very same palette. */
const comesBack = (palette: Palette, slot: Slot, where: string) => {
  const back = reloaded(palette, slot)
  if (isDeepStrictEqual(back, palette)) return
  expect(back, where).toEqual(palette)
  expect.fail(`${where}: not the same after a restart`)
}

describe('a flat band, as the simple view makes it', () => {
  const heavy = bandsOf(slotInfo('reflectivity')).find((b) => b.name === 'Heavy rain or snow')!

  it('is named after the reading that the cursor gives for the same values', () => {
    for (const band of bandsOf(slotInfo('reflectivity'))) {
      expect(describeSimply('REF', { kind: 'value', value: (band.from + band.to) / 2 })).toBe(band.name)
    }
    for (const band of bandsOf(slotInfo('hail'))) expect(describeSimply('MESHMAX', { kind: 'value', value: (band.from + band.to) / 2 })).toBe(band.name)
    for (const band of bandsOf(slotInfo('rotation'))) expect(describeSimply('ROTATION', { kind: 'value', value: (band.from + band.to) / 2 })).toBe(band.name)
    // The echo alone does not tell rain from snow, and no name may say that it does.
    for (const band of bandsOf(slotInfo('reflectivity'))) expect(band.name).not.toMatch(/^(Light|Steady|Heavy) rain$/)
  })

  it('gives exactly those values the color, and leaves every other value as it was', () => {
    expect([heavy.from, heavy.to]).toEqual([45, 55])
    const changed = withBand(REF, heavy.from, heavy.to, '#ff00ff')
    for (const v of values) {
      const inside = v >= 45 && v < 55
      if (inside) expect(rgbaAt(changed, v), `at ${v}`).toEqual([255, 0, 255, 255])
      else same(rgbaAt(changed, v), rgbaAt(REF, v), `at ${v}`)
    }
  })

  it('works at both ends, and again on top of another band', () => {
    const bands = bandsOf(slotInfo('reflectivity'))
    const [lowest, highest] = [bands[0]!, bands.at(-1)!]
    let palette = colorBand(REF, highest, '#010203')
    palette = colorBand(palette, lowest, '#040506')
    palette = colorBand(palette, heavy, '#070809')
    palette = colorBand(palette, heavy, '#0a0b0c')
    for (const v of values) {
      const want = v >= 65 ? [1, 2, 3, 255] : v < 20 ? [4, 5, 6, 255] : v >= 45 && v < 55 ? [10, 11, 12, 255] : null
      if (want) expect(rgbaAt(palette, v), `at ${v}`).toEqual(want)
      else same(rgbaAt(palette, v), rgbaAt(REF, v), `at ${v}`)
    }
    expect(cleanPalette(palette, 'reflectivity')).toEqual(palette)
  })

  it('colors every value that the cursor reading calls by that name, however far out, and no other', () => {
    const named = SLOTS.filter((s) => s.steps)
    expect(named.map((s) => s.slot)).toEqual(expect.arrayContaining(['reflectivity', 'hail', 'rotation']))
    const chosen = '#12fe56'
    for (const info of named) {
      const bands = bandsOf(info)
      const ticks = nativeTicks(info)
      expect([bands[0]!.open, bands.at(-1)!.open, ...bands.slice(1, -1).map((b) => b.open)], info.slot).toEqual(['below', 'above', ...bands.slice(1, -1).map(() => undefined)])
      for (const { id, palette } of BUILT_IN[info.slot]) {
        const far = across(Math.min(ticks[0]!, palette.stops[0]![0]), Math.max(ticks.at(-1)!, palette.stops.at(-1)![0]), [...ticks, ...valuesOf(palette), ...info.steps!.map((s) => s.from).filter(Number.isFinite)])
        let all = palette
        for (const [i, band] of bands.entries()) {
          const one = colorBand(palette, band, chosen)
          expect(whyNotKept(one, info.slot), `${info.slot} ${id} ${band.name}`).toBeNull()
          for (const v of far) {
            const where = `${info.slot} ${id}, "${band.name}" at ${v}`
            if (stepAt(info.steps!, v).name === band.name) exactly(rgbaAt(one, v), [0x12, 0xfe, 0x56, 255], where)
            else same(rgbaAt(one, v), rgbaAt(palette, v), where)
          }
          // And every step after the other, each with a color of its own.
          all = colorBand(all, band, toHex([10 * i, 200, 100, 255]))
        }
        for (const v of far) exactly(rgbaAt(all, v), [10 * bands.findIndex((b) => b.name === stepAt(info.steps!, v).name), 200, 100, 255], `${info.slot} ${id}, all, at ${v}`)
        expect(reloaded(all, info.slot), `${info.slot} ${id}`).toEqual(all)
      }
    }
  })

  it('leaves the values beyond it alone when the points of the palette end inside it or before it', () => {
    // The usual reflectivity colors, cut to 5..50 dBZ and to 35..80 dBZ.
    const lowHalf: Palette = { ...REF, stops: REF.stops.filter(([v]) => v <= 50) }
    const highHalf: Palette = { ...REF, stops: REF.stops.filter(([v]) => v >= 35) }
    expect([valuesOf(lowHalf).at(-1), valuesOf(highHalf)[0]]).toEqual([50, 35])
    const cases: [Palette, number, number][] = [
      [lowHalf, 45, 55], [lowHalf, 50, 60], [lowHalf, 55, 65], [lowHalf, 0, 5], [lowHalf, 5, 15], [lowHalf, -5, 2],
      [highHalf, 20, 35], [highHalf, 30, 40], [highHalf, 0, 20], [highHalf, 35, 42], [highHalf, 70, 80], [highHalf, 80, 85], [highHalf, 84, 88], [highHalf, 20, 90],
    ]
    for (const [palette, from, to] of cases) {
      for (const stepped of [false, true]) {
        const start = withStepped(palette, stepped)
        const changed = withBand(start, from, to, '#00ffff')
        for (const v of [...values, from - 1e-6, from, to - 1e-6, to]) {
          const where = `${valuesOf(palette)[0]}..${valuesOf(palette).at(-1)}${stepped ? ' stepped' : ''}, band ${from}..${to}, at ${v}`
          if (v >= from && v < to) exactly(rgbaAt(changed, v), [0, 255, 255, 255], where)
          else same(rgbaAt(changed, v), rgbaAt(start, v), where)
        }
        expect(reloaded(changed, 'reflectivity')).toEqual(changed)
      }
    }
    // No stop below the band: two stops at one value keep the old lowest color below it.
    expect(withBand(highHalf, 20, 35, '#00ffff').stops.slice(0, 3)).toEqual([[20, highHalf.stops[0]![1]], [20, '#00ffff', '#00ffff'], highHalf.stops[0]])
    // The top stop inside the band: the palette ends with the band and then the old top color.
    expect(withBand(lowHalf, 45, 55, '#00ffff').stops.slice(-2)).toEqual([[45, '#00ffff', '#00ffff'], [55, lowHalf.stops.at(-1)![1]]])
  })

  it('does nothing rather than make a palette of more points than can be kept', () => {
    // 255 points far below, and one at the top: a band between them adds two.
    const full: Palette = { unit: 'dBZ', stops: [...Array.from({ length: MAX_STOPS - 1 }, (_, i) => [-30 + i / 10, '#101010'] as Stop), [80, '#ffffff']] }
    expect(reloaded(full, 'reflectivity')).toEqual(full)
    expect(withBand(full, 45, 55, '#ff00ff')).toBe(full)
    for (const band of bandsOf(slotInfo('reflectivity')).slice(1)) {
      const changed = colorBand(full, band, '#ff00ff')
      expect(changed.stops.length, band.name).toBeLessThanOrEqual(MAX_STOPS)
      expect(reloaded(changed, 'reflectivity'), band.name).toEqual(changed)
    }
    // A band that takes more points away than it adds is still fine.
    expect(colorBand(full, bandsOf(slotInfo('reflectivity'))[0]!, '#ff00ff').stops).toHaveLength(3)
  })

  it('keeps a stepped palette stepped, and the jump of a two-colored stop', () => {
    const stepped = withStepped(REF, true)
    const band = withBand(stepped, 45, 55, '#ff00ff')
    for (const v of values) expect(rgbaAt(band, v), `at ${v}`).toEqual(v >= 45 && v < 55 ? [255, 0, 255, 255] : rgbaAt(stepped, v))
    const jump: Palette = { unit: 'dBZ', stops: [[0, '#000000', '#646464'], [50, '#ff0000'], [80, '#ffffff']] }
    const cut = withBand(jump, 20, 50, '#00ffff')
    for (const v of values) same(rgbaAt(cut, v), v >= 20 && v < 50 ? [0, 255, 255, 255] : rgbaAt(jump, v), `at ${v}`)
  })

  it('reaches the map: the lookup table has the color for those codes only', () => {
    const before = buildLookup(REF, 2, 66)
    const after = buildLookup(withBand(REF, 45, 55, '#ff00ff'), 2, 66)
    for (let code = 0; code < 256; code++) {
      const dbz = (code - 66) / 2
      if (code >= 2 && dbz >= 45 && dbz < 55) expect(at(after, code), `code ${code}`).toEqual([255, 0, 255, 255])
      else same(at(after, code), at(before, code), `code ${code}`)
    }
  })
})

describe('changing one palette', () => {
  it('moves a stop and keeps the order of values', () => {
    const moved = withStop(REF, 1, { value: 30 })
    expect(moved.stops.map(([v]) => v)).toEqual([5, 25, 30, 35, 42, 50, 57, 64, 70, 80])
    expect(moved.stops[2]![1]).toBe(REF.stops[1]![1])
    expect(withStop(REF, 1, { value: NaN })).toEqual(REF)
    expect(withStop(REF, 99, { color: '#ffffff' })).toBe(REF)
  })

  it('sets and takes away a second color', () => {
    const flat = withStop(REF, 2, { end: REF.stops[2]![1] })
    expect(colorAt(flat, 34.9)).toEqual(colorAt(REF, 25))
    expect(withStop(flat, 2, { end: null })).toEqual(REF)
  })

  it('adds a stop without changing a single color, and deletes down to two', () => {
    const more = addStop(REF)
    expect(more.stops).toHaveLength(REF.stops.length + 1)
    for (const v of values) same(rgbaAt(more, v), rgbaAt(REF, v), `at ${v}`)
    expect(addStop(REF, 47).stops.some(([v]) => v === 47)).toBe(true)
    expect(addStop(REF, 42)).toBe(REF) // There is one already.
    expect(addStop(REF, Infinity)).toBe(REF)
    let two: Palette = REF
    for (let i = 0; i < 20; i++) two = withoutStop(two, 0)
    expect(two.stops).toHaveLength(2)
    const full: Palette = { unit: 'dBZ', stops: Array.from({ length: MAX_STOPS }, (_, i) => [i, '#000000'] as const) }
    expect(addStop(full)).toBe(full)
  })

  it('adds a stop without changing a single color in any built-in palette, wherever it lands', () => {
    const heavy = bandsOf(slotInfo('reflectivity'))[3]!
    const tried: [string, Slot, Palette][] = SLOTS.flatMap(({ slot }) => BUILT_IN[slot].map((b): [string, Slot, Palette] => [`${slot} ${b.id}`, slot, b.palette]))
    // And palettes in which a named step was given a color, which holds two-colored stops.
    for (const { id, palette } of BUILT_IN.reflectivity) tried.push([`reflectivity ${id} with a band`, 'reflectivity', withBand(palette, 45, 55, '#ff00ff')], [`reflectivity ${id} with a step`, 'reflectivity', colorBand(palette, heavy, '#00ffff')])
    let split = 0
    for (const [name, slot, smooth] of tried) {
      if (smooth.kinds) {
        expect(addStop(smooth), name).toBe(smooth)
        continue
      }
      for (const palette of [smooth, withStepped(smooth, true)]) {
        const stops = valuesOf(palette)
        const far = across(stops[0]!, stops.at(-1)!, stops, 90)
        const before = far.map((v) => rgbaAt(palette, v))
        const off = (a: readonly number[], b: readonly number[]) => a.some((c, i) => Math.abs(c - b[i]!) > 1)
        // The place it picks itself, the middle of every gap, a quarter into every gap, and past both ends.
        const places = [undefined, ...stops.slice(1).flatMap((v, i) => [(stops[i]! + v) / 2, stops[i]! + (v - stops[i]!) / 4]), stops[0]! - 3, stops.at(-1)! + 3].filter((v) => v === undefined || !stops.includes(v))
        for (const place of places) {
          const where = `${name}${palette.stepped ? ' stepped' : ''}, new stop at ${place ?? 'its own place'}`
          const more = addStop(palette, place)
          if (more.stops.length !== stops.length + 1 || (place !== undefined && !valuesOf(more).includes(place))) expect.fail(`${where}: ${JSON.stringify(more.stops)}`)
          const added = valuesOf(more).find((v) => !stops.includes(v))!
          const changed = far.find((v, i) => off(rgbaAt(more, v), before[i]!)) ?? [added - 1e-6, added, added + 1e-6].find((v) => off(rgbaAt(more, v), rgbaAt(palette, v)))
          if (changed !== undefined) expect.fail(`${where}: at ${changed}, ${rgbaAt(more, changed)} for ${rgbaAt(palette, changed)}`)
          comesBack(more, slot, where)
          if (more.stops.filter((s) => s[2] !== undefined).length > palette.stops.filter((s) => s[2] !== undefined).length) split++
        }
      }
    }
    // The case that used to change colors was met: a stretch with a second color was cut in two.
    expect(split).toBeGreaterThan(20)
    // A second color that nothing shows yet, on the last stop, shows no sooner for a stop above it.
    const hidden: Palette = { unit: 'dBZ', stops: [[0, '#000000'], [50, '#ff0000', '#00ff00']] }
    const above = addStop(hidden, 70)
    for (const v of values) exactly(rgbaAt(above, v), rgbaAt(hidden, v), `at ${v}`)
  })

  it('never deletes down to points at one value, which could not be kept', () => {
    // A point moved onto its neighbour makes a jump at 50 dBZ, which is fine.
    let palette = withStop(REF, 4, { value: 50 })
    expect(valuesOf(palette)).toEqual([5, 15, 25, 35, 50, 50, 57, 64, 70, 80])
    expect(reloaded(palette, 'reflectivity')).toEqual(palette)
    // Deleting the points on both sides of the jump stops while two values are left.
    for (let i = 0; i < 4; i++) palette = withoutStop(palette, 0)
    for (let i = 0; i < 4; i++) palette = withoutStop(palette, palette.stops.length - 1)
    expect(valuesOf(palette)).toEqual([50, 50, 57])
    expect(withoutStop(palette, 2)).toBe(palette)
    expect(reloaded(palette, 'reflectivity')).toEqual(palette)
    expect(valuesOf(withoutStop(palette, 0))).toEqual([50, 57])
    // The same from the other side.
    const mirrored: Palette = { unit: 'dBZ', stops: [[35, '#000000'], [50, '#111111'], [50, '#222222']] }
    expect(withoutStop(mirrored, 0)).toBe(mirrored)
    expect(valuesOf(withoutStop(mirrored, 1))).toEqual([35, 50])
  })

  it('steps, hides low values and recolors range folding, and undoes each', () => {
    const stepped = withStepped(REF, true)
    expect(colorAt(stepped, 49.9)).toEqual(colorAt(REF, 42))
    expect(withStepped(stepped, false)).toEqual(REF)
    expect(at(buildLookup(withHideBelow(REF, 20), 2, 66), 66 + 38)[3]).toBe(0)
    expect(at(buildLookup(withHideBelow(REF), 2, 66), 66 + 2)[3]).toBe(255)
    expect(at(buildLookup(withFolded(PALETTES.VEL, '#112233'), 2, 129), 1)).toEqual([0x11, 0x22, 0x33, 255])
    expect(withFolded(withFolded(PALETTES.VEL, '#112233'))).toEqual(PALETTES.VEL)
  })

  it('draws see-through colors see-through', () => {
    const faint: Palette = { unit: 'dBZ', stops: [[0, '#ff000000'], [40, '#ff0000']] }
    expect(rgbaAt(faint, 20)).toEqual([255, 0, 0, 128])
    expect(at(buildLookup(faint, 2, 66), 66 + 40)).toEqual([255, 0, 0, 128])
    expect(toHex([255, 0, 0, 128])).toBe('#ff000080')
    expect(toHex([1, 2, 3, 255])).toBe('#010203')
  })

  it('colors one kind, and only in a palette of kinds', () => {
    const rain = withKind(PALETTES.CLASS, 6, '#123456')
    expect(colorAt(rain, 6)).toEqual([0x12, 0x34, 0x56])
    expect(colorAt(rain, 7)).toEqual(colorAt(PALETTES.CLASS, 7))
    expect(withKind(REF, 6, '#123456')).toBe(REF)
    expect(withBand(PALETTES.CLASS, 1, 5, '#123456')).toBe(PALETTES.CLASS)
  })
})

describe('the colors in use', () => {
  it('start as the first built-in palette of every slot', () => {
    for (const { slot } of SLOTS) {
      expect(paletteOf(FIRST_COLORS, slot)).toBe(BUILT_IN[slot][0]!.palette)
      expect(isUsual(FIRST_COLORS, slot)).toBe(true)
    }
    expect(paletteFor(FIRST_COLORS, 'CREF')).toBe(PALETTES.REF)
    expect(paletteFor(FIRST_COLORS, 'SRV')).toBe(PALETTES.VEL)
  })

  it('one palette colors every product of its slot', () => {
    const pink = edit(FIRST_COLORS, 'velocity', (p) => withBand(p, 0, 10, '#ff00ff'))
    for (const product of ['VEL', 'CLEAN', 'SRV'] as const) expect(colorAt(paletteFor(pink, product), 5)).toEqual([255, 0, 255])
    expect(paletteFor(pink, 'SW')).toBe(PALETTES.SW)
    expect(chosenOf(pink, 'velocity')).toEqual({ from: 'hookline', name: 'Hookline', edited: true, saved: false })
    expect(isUsual(pink, 'velocity')).toBe(false)
    expect(resetSlot(pink, 'velocity')).toEqual(FIRST_COLORS)
    expect(edit(FIRST_COLORS, 'velocity', (p) => p)).toBe(FIRST_COLORS)
  })

  it('saves under a name, copies, renames, saves over and deletes', () => {
    let colors = edit(FIRST_COLORS, 'reflectivity', (p) => withBand(p, 45, 55, '#ff00ff'))
    colors = saveAs(colors, 'reflectivity', '  My   storm colors  ')
    expect(colors.saved).toMatchObject([{ id: 'saved-1', name: 'My storm colors', slot: 'reflectivity' }])
    expect(chosenOf(colors, 'reflectivity')).toEqual({ from: 'saved-1', name: 'My storm colors', edited: false, saved: true })
    colors = saveAs(colors, 'reflectivity', '')
    expect(colors.saved[1]).toMatchObject({ id: 'saved-2', name: 'My colors' })
    colors = rename(colors, 'saved-2', 'Second')
    colors = edit(colors, 'reflectivity', (p) => withBand(p, 20, 35, '#00ffff'))
    expect(chosenOf(colors, 'reflectivity')).toMatchObject({ from: 'saved-2', name: 'Second', edited: true })
    expect(colorAt(colors.saved[1]!.palette, 30)).not.toEqual([0, 255, 255])
    colors = saveOver(colors, 'reflectivity')
    expect(colorAt(colors.saved[1]!.palette, 30)).toEqual([0, 255, 255])
    expect(chosenOf(colors, 'reflectivity').edited).toBe(false)
    // Picking another palette and coming back shows the saved colors again.
    colors = choose(colors, 'reflectivity', 'hookline')
    expect(paletteOf(colors, 'reflectivity')).toBe(PALETTES.REF)
    colors = choose(colors, 'reflectivity', 'saved-2')
    expect(colorAt(paletteOf(colors, 'reflectivity'), 30)).toEqual([0, 255, 255])
    expect(choose(colors, 'velocity', 'saved-2')).toBe(colors) // It belongs to another slot.
    expect(choose(colors, 'reflectivity', 'nothing')).toBe(colors)
    colors = remove(colors, 'saved-2')
    expect(colors.saved.map((s) => s.id)).toEqual(['saved-1'])
    expect(paletteOf(colors, 'reflectivity')).toBe(PALETTES.REF)
    expect(saveAs(colors, 'reflectivity', 'Third').saved.at(-1)!.id).toBe('saved-2')
  })

  it('stops saving when the collection is full', () => {
    let colors = FIRST_COLORS
    for (let i = 0; i < MAX_SAVED + 5; i++) colors = saveAs(colors, 'zdr', `Number ${i}`)
    expect(colors.saved).toHaveLength(MAX_SAVED)
  })

  it('resets everything but the saved palettes', () => {
    let colors = saveAs(edit(FIRST_COLORS, 'hail', (p) => withStepped(p, true)), 'hail', 'Steps')
    colors = withWarning(withOpacity(colors, 0.5), 'tornado', '#00ffff')
    expect(resetAll(colors)).toEqual({ ...FIRST_COLORS, saved: colors.saved })
  })

  it('keeps how solid the radar is within bounds', () => {
    expect(withOpacity(FIRST_COLORS, 0.55).opacity).toBe(0.55)
    expect(withOpacity(FIRST_COLORS, 0).opacity).toBe(0.2)
    expect(withOpacity(FIRST_COLORS, 7).opacity).toBe(1)
    expect(withOpacity(FIRST_COLORS, NaN).opacity).toBe(1)
  })

  it('colors warning outlines one by one or all at once', () => {
    const one = withWarning(FIRST_COLORS, 'flash', '#00ffff')
    expect(warningColorOf(one, 'flash')).toBe('#00ffff')
    expect(warningColorOf(one, 'tornado')).toBe(usualWarningColor('tornado'))
    expect(withWarning(one, 'flash')).toEqual(FIRST_COLORS)
    expect(withWarning(FIRST_COLORS, 'flash', usualWarningColor('flash'))).toEqual(FIRST_COLORS)
    const all = withWarnings(one, { tornado: '#111111', severe: '#222222' })
    expect(all.warnings).toEqual({ tornado: '#111111', severe: '#222222' })
  })
})

describe('names of saved palettes', () => {
  const names = (colors: ColorSettings, slot: Slot) => colors.saved.filter((s) => s.slot === slot).map((s) => s.name)
  const letters = (name: string) => Array.from(name).length

  it('never gives two palettes of one slot the same name, nor the name of a built-in one', () => {
    let colors = FIRST_COLORS
    for (const name of ['', '   ', 'my COLORS', 'Hookline', 'traditional', 'My colors 2']) colors = saveAs(colors, 'reflectivity', name)
    expect(names(colors, 'reflectivity')).toEqual(['My colors', 'My colors 2', 'my COLORS 3', 'Hookline 2', 'traditional 2', 'My colors 2 2'])
    // Another slot has names of its own.
    colors = saveAs(colors, 'velocity', '')
    expect(names(colors, 'velocity')).toEqual(['My colors'])
    // A number that was given up is free again.
    colors = remove(colors, 'saved-2')
    expect(names(saveAs(colors, 'reflectivity', ''), 'reflectivity').at(-1)).toBe('My colors 2')
    expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
  })

  it('shortens a long name so that the number still fits', () => {
    const long = 'A'.repeat(MAX_NAME)
    let colors = FIRST_COLORS
    for (let i = 0; i < 11; i++) colors = saveAs(colors, 'zdr', `${long}, and on`)
    const all = names(colors, 'zdr')
    expect(all.slice(0, 3)).toEqual([long, `${'A'.repeat(MAX_NAME - 2)} 2`, `${'A'.repeat(MAX_NAME - 2)} 3`])
    expect(all.at(-1)).toBe(`${'A'.repeat(MAX_NAME - 3)} 11`)
    expect(new Set(all).size).toBe(all.length)
    for (const name of all) expect(letters(name)).toBeLessThanOrEqual(MAX_NAME)
  })

  it('leaves no space at the end of a name that was cut, and cuts no character in half', () => {
    const cut = saveAs(FIRST_COLORS, 'zdr', `${'x'.repeat(MAX_NAME - 1)} y`).saved[0]!.name
    expect(cut).toBe('x'.repeat(MAX_NAME - 1))
    // Each of these takes two units of text. Half of one would be a broken character.
    const storms = saveAs(FIRST_COLORS, 'zdr', `a${'🌪'.repeat(MAX_NAME)}`)
    expect(storms.saved[0]!.name).toBe(`a${'🌪'.repeat(MAX_NAME - 1)}`)
    expect(cleanColors(JSON.parse(JSON.stringify(storms)))).toEqual(storms)
  })

  it('names a copy so that " copy" always fits, and numbers the copies after the first', () => {
    expect(copyName('Storm days')).toBe('Storm days copy')
    expect(copyName('  Storm   days ')).toBe('Storm days copy')
    expect(copyName('')).toBe('My colors copy')
    const long = 'B'.repeat(MAX_NAME)
    expect(copyName(long)).toBe(`${'B'.repeat(MAX_NAME - 5)} copy`)
    expect(copyName(`${'B'.repeat(MAX_NAME - 6)} ${long}`)).toBe(`${'B'.repeat(MAX_NAME - 6)} copy`)
    for (const name of ['', 'a', long, '🌪'.repeat(MAX_NAME)]) {
      expect(letters(copyName(name)), name).toBeLessThanOrEqual(MAX_NAME)
      expect(copyName(name), name).toMatch(/ copy$/)
    }
    // The copy of a copy is the next copy, not a "copy copy".
    expect(copyName('Storm days copy')).toBe('Storm days copy')
    expect(copyName('Storm days copy 7')).toBe('Storm days copy')
    let colors = saveAs(FIRST_COLORS, 'reflectivity', 'Storm days')
    for (let i = 0; i < 3; i++) colors = saveAs(colors, 'reflectivity', copyName(chosenOf(colors, 'reflectivity').name))
    expect(names(colors, 'reflectivity')).toEqual(['Storm days', 'Storm days copy', 'Storm days copy 2', 'Storm days copy 3'])
    // The copy of a name of full length differs from it, also after a restart.
    colors = saveAs(colors, 'reflectivity', long)
    colors = saveAs(colors, 'reflectivity', copyName(long))
    expect(names(colors, 'reflectivity').slice(-2)).toEqual([long, `${'B'.repeat(MAX_NAME - 5)} copy`])
    expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
  })

  it('renames to a free name only', () => {
    let colors = saveAs(saveAs(FIRST_COLORS, 'reflectivity', 'First'), 'reflectivity', 'Second')
    colors = rename(colors, 'saved-2', 'first')
    expect(names(colors, 'reflectivity')).toEqual(['First', 'first 2'])
    expect(names(rename(colors, 'saved-1', 'High contrast'), 'reflectivity')).toEqual(['High contrast 2', 'first 2'])
    // Its own name in other letters is its own to take.
    expect(names(rename(colors, 'saved-1', 'FIRST'), 'reflectivity')).toEqual(['FIRST', 'first 2'])
    expect(rename(colors, 'saved-2', 'first')).toBe(colors)
  })
})

describe('a change that changes nothing', () => {
  // The store adds a step to undo whenever it is handed other settings, so each of these must hand back the very same ones.
  const kept = saveAs(edit(FIRST_COLORS, 'reflectivity', (p) => withBand(p, 45, 55, '#ff00ff')), 'reflectivity', 'Mine')
  const busy = withWarning(withOpacity(edit(kept, 'velocity', (p) => withStepped(p, true)), 0.5), 'tornado', '#00ffff')

  it('picking the palette that is already shown', () => {
    for (const { slot } of SLOTS) expect(choose(FIRST_COLORS, slot, DEFAULT_ID), slot).toBe(FIRST_COLORS)
    const other = choose(FIRST_COLORS, 'reflectivity', 'contrast')
    expect(other.slots).toEqual({ reflectivity: { from: 'contrast' } })
    expect(choose(other, 'reflectivity', 'contrast')).toBe(other)
    expect(choose(kept, 'reflectivity', 'saved-1')).toBe(kept)
    // Picking it again does take away what was changed since.
    const changed = edit(other, 'reflectivity', (p) => withStepped(p, true))
    expect(choose(changed, 'reflectivity', 'contrast')).toEqual(other)
  })

  it('the first palette is never written down as a choice, so that going back to it is a first start', () => {
    const back = choose(choose(FIRST_COLORS, 'reflectivity', 'contrast'), 'reflectivity', DEFAULT_ID)
    expect(back).toEqual(FIRST_COLORS)
    expect(resetAll(back)).toBe(back)
    const changed = edit(FIRST_COLORS, 'reflectivity', (p) => withStepped(p, true))
    expect(choose(changed, 'reflectivity', DEFAULT_ID)).toEqual(FIRST_COLORS)
    for (const colors of [back, changed, busy]) expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
  })

  it('an edit that leaves the palette as it is, or makes it what it was picked from', () => {
    expect(edit(FIRST_COLORS, 'reflectivity', (p) => ({ ...p, stops: [...p.stops] }))).toBe(FIRST_COLORS)
    expect(edit(FIRST_COLORS, 'reflectivity', (p) => withStop(p, 1, { value: NaN }))).toBe(FIRST_COLORS)
    expect(edit(FIRST_COLORS, 'reflectivity', (p) => withStop(p, 1, { color: p.stops[1]![1].toUpperCase() }))).toBe(FIRST_COLORS)
    expect(edit(FIRST_COLORS, 'class', (p) => withKind(p, 6, p.stops.find(([v]) => v === 6)![1]))).toBe(FIRST_COLORS)
    const pink = edit(FIRST_COLORS, 'reflectivity', (p) => withBand(p, 45, 55, '#ff00ff'))
    expect(edit(pink, 'reflectivity', (p) => withBand(p, 45, 55, '#ff00ff'))).toBe(pink)
    // Stepped and smooth again: nothing is changed any more.
    const stepped = edit(FIRST_COLORS, 'reflectivity', (p) => withStepped(p, true))
    expect(chosenOf(stepped, 'reflectivity').edited).toBe(true)
    expect(edit(stepped, 'reflectivity', (p) => withStepped(p, false))).toEqual(FIRST_COLORS)
    const again = edit(edit(kept, 'reflectivity', (p) => withHideBelow(p, 20)), 'reflectivity', (p) => withHideBelow(p, 5))
    expect(again).toEqual(kept)
    expect(chosenOf(again, 'reflectivity')).toEqual({ from: 'saved-1', name: 'Mine', edited: false, saved: true })
  })

  it('renaming to the same name, deleting what is not there, resetting what was not changed', () => {
    expect(rename(kept, 'saved-1', 'Mine')).toBe(kept)
    expect(rename(kept, 'saved-1', '  Mine ')).toBe(kept)
    expect(rename(kept, 'saved-1', '')).toBe(kept)
    expect(rename(kept, 'saved-9', 'Other')).toBe(kept)
    expect(rename(kept, 'saved-1', 'Other')).not.toBe(kept)
    expect(remove(kept, 'saved-9')).toBe(kept)
    expect(resetSlot(kept, 'velocity')).toBe(kept)
    expect(resetSlot(busy, 'velocity')).not.toBe(busy)
    expect(resetAll(FIRST_COLORS)).toBe(FIRST_COLORS)
    const collection = remove(kept, 'nothing')
    const plain = resetAll(collection)
    expect(plain.slots).toEqual({})
    expect(resetAll(plain)).toBe(plain) // Only saved palettes are left, and those stay.
    for (const colors of [withOpacity(plain, 0.5), withWarning(plain, 'flash', '#123456'), choose(plain, 'zdr', 'contrast')]) expect(resetAll(colors)).toEqual(plain)
  })

  it('the same opacity and the same warning colors', () => {
    expect(withOpacity(FIRST_COLORS, 1)).toBe(FIRST_COLORS)
    expect(withOpacity(FIRST_COLORS, 3)).toBe(FIRST_COLORS)
    expect(withOpacity(busy, 0.5)).toBe(busy)
    expect(withOpacity(withOpacity(FIRST_COLORS, 0.1), 0)).toEqual({ ...FIRST_COLORS, opacity: MIN_OPACITY })
    expect(withWarning(busy, 'tornado', '#00ffff')).toBe(busy)
    expect(withWarning(busy, 'tornado', '#00FFFF')).toBe(busy)
    expect(withWarning(busy, 'flash')).toBe(busy)
    expect(withWarning(busy, 'flash', usualWarningColor('flash'))).toBe(busy)
    expect(withWarnings(busy, { tornado: '#00ffff' })).toBe(busy)
    expect(withWarnings(FIRST_COLORS, {})).toBe(FIRST_COLORS)
    expect(withWarnings(FIRST_COLORS, Object.fromEntries(ALERT_KINDS.map((k) => [k.kind, k.color])))).toBe(FIRST_COLORS)
    expect(withWarnings(busy, {})).toEqual({ ...busy, warnings: {} })
  })

  it('a warning color that could not be kept is not taken', () => {
    for (const color of ['red', '#12345', '#11223380', 'rgb(1, 2, 3)']) expect(withWarning(busy, 'severe', color), color).toBe(busy)
    const capitals = withWarning(FIRST_COLORS, 'severe', '#ABCDEF')
    expect(capitals.warnings).toEqual({ severe: '#abcdef' })
    expect(cleanColors(JSON.parse(JSON.stringify(capitals)))).toEqual(capitals)
  })
})

describe('what could not be kept is never shown', () => {
  const twins: Palette = { unit: 'dBZ', stops: [[50, '#f0cf4e'], [50, '#f08a35']] }
  const tooMany: Palette = { unit: 'dBZ', stops: Array.from({ length: MAX_STOPS + 1 }, (_, i) => [i / 10, '#000000'] as Stop) }
  const ends: Stop[] = [[0, '#000000'], [10, '#ffffff']]
  const OTHER = 'Hookline cannot keep these colors.'

  it('says why in one plain sentence', () => {
    for (const { slot } of SLOTS) for (const { id, palette } of BUILT_IN[slot]) expect(whyNotKept(palette, slot), `${slot} ${id}`).toBeNull()
    expect(whyNotKept(twins, 'reflectivity')).toBe('The points need at least two different values.')
    expect(whyNotKept({ unit: 'dBZ', stops: [[50, '#000000']] }, 'reflectivity')).toBe('The points need at least two different values.')
    expect(whyNotKept(tooMany, 'reflectivity')).toBe('A palette holds at most 256 points.')
    const unreadable: Palette[] = [
      { unit: 'dBZ', stops: [[0, '#000000'], [2e6, '#ffffff']] }, { unit: 'dBZ', stops: [[0, 'black'], [10, '#ffffff']] }, { unit: 'dBZ', stops: [[0, '#000000'], [NaN, '#ffffff']] },
      { unit: 'dBZ', stops: [[10, '#000000'], [0, '#ffffff']] }, { unit: 'dBZ', stops: [[0, '#000000', 'none'], [10, '#ffffff']] },
    ]
    for (const palette of unreadable) expect(whyNotKept(palette, 'reflectivity'), JSON.stringify(palette)).toBe(OTHER)
  })

  it('counts as not kept what a restart would bring back with other colors', () => {
    // Each of these is read without complaint, but something in it is dropped on the way.
    const changed: [Palette, Slot][] = [
      [{ unit: 'dBZ', hideBelow: 1e7, stops: ends }, 'reflectivity'], [{ unit: 'm/s', folded: '#11223380', stops: ends }, 'velocity'], [{ unit: 'm/s', stops: ends }, 'reflectivity'],
      [withKind(PALETTES.CLASS, 6, '#12345680'), 'class'], [{ ...PALETTES.CLASS, stops: PALETTES.CLASS.stops.slice(1) }, 'class'], [REF, 'class'], [PALETTES.CLASS, 'reflectivity'],
    ]
    for (const [palette, slot] of changed) {
      expect(reloaded(palette, slot), JSON.stringify(palette).slice(0, 80)).not.toBeNull()
      expect(whyNotKept(palette, slot), JSON.stringify(palette).slice(0, 80)).toBe(OTHER)
      expect(edit(FIRST_COLORS, slot, () => palette)).toBe(FIRST_COLORS)
    }
    expect(whyNotKept(withKind(PALETTES.CLASS, 6, '#123456'), 'class')).toBeNull()
    // Capital letters and a minus before a zero change no color.
    expect(whyNotKept({ unit: 'dBZ', stops: [[-0, '#ABCDEF', '#FFFFFF'], [10, '#ffffff']] }, 'reflectivity')).toBeNull()
  })

  it('never throws', () => {
    const loop: Record<string, unknown> = { unit: 'dBZ', stops: ends }
    loop['self'] = loop
    const junk = [null, undefined, 7, 'colors', {}, { stops: 7 }, { stops: [7] }, { unit: 'dBZ', stops: ends, folded: 7 }, loop]
    for (const raw of junk) expect(whyNotKept(raw as unknown as Palette, 'reflectivity')).toMatch(/^[A-Z].*\.$/)
  })

  it('an edit that could not be kept changes nothing', () => {
    for (const bad of [twins, tooMany, { unit: 'dBZ', stops: [[0, '#000000'], [2e6, '#ffffff']] } as Palette]) expect(edit(FIRST_COLORS, 'reflectivity', () => bad)).toBe(FIRST_COLORS)
    // Moving a point onto the end and deleting the other end: two points at one value.
    const gray = BUILT_IN['sat-IR'].find((b) => b.palette.stops.length === 2)!.palette
    let colors = edit(FIRST_COLORS, 'sat-IR', () => gray)
    colors = edit(colors, 'sat-IR', (p) => addStop(p))
    colors = edit(colors, 'sat-IR', (p) => withStop(p, 1, { value: p.stops[2]![0] }))
    const jump = paletteOf(colors, 'sat-IR')
    expect(valuesOf(jump)).toEqual([gray.stops[0]![0], gray.stops[1]![0], gray.stops[1]![0]])
    expect(edit(colors, 'sat-IR', (p) => withoutStop(p, 0))).toBe(colors)
    expect(edit(colors, 'sat-IR', (p) => ({ ...p, stops: p.stops.slice(1) }))).toBe(colors)
    // A point moved or put out of reach.
    expect(edit(colors, 'sat-IR', (p) => withStop(p, 0, { value: -2e6 }))).toBe(colors)
    expect(edit(colors, 'sat-IR', (p) => addStop(p, 2e6))).toBe(colors)
    expect(edit(colors, 'sat-IR', (p) => withHideBelow(p, 2e6))).toBe(colors)
    expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
  })

  it('a named step on a palette that is full changes nothing', () => {
    const full: Palette = { unit: 'dBZ', stops: [...Array.from({ length: MAX_STOPS - 1 }, (_, i) => [-30 + i / 10, '#101010'] as Stop), [80, '#ffffff']] }
    let colors = edit(FIRST_COLORS, 'reflectivity', () => full)
    expect(paletteOf(colors, 'reflectivity')).toBe(full)
    for (const band of bandsOf(slotInfo('reflectivity'))) colors = edit(colors, 'reflectivity', (p) => colorBand(p, band, '#ff00ff'))
    expect(paletteOf(colors, 'reflectivity').stops.length).toBeLessThanOrEqual(MAX_STOPS)
    expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
  })

  it('is not saved under a name, nor over a saved palette', () => {
    // Settings as only an older version of the app could have left them in the window.
    const shown: ColorSettings = { ...FIRST_COLORS, slots: { reflectivity: { from: DEFAULT_ID, edited: twins } } }
    expect(saveAs(shown, 'reflectivity', 'Jump')).toBe(shown)
    const mine = saveAs(FIRST_COLORS, 'reflectivity', 'Mine')
    const over: ColorSettings = { ...mine, slots: { reflectivity: { from: 'saved-1', edited: tooMany } } }
    expect(saveOver(over, 'reflectivity')).toBe(over)
    expect(saveOver({ ...mine, slots: { reflectivity: { from: 'saved-1', edited: withStepped(REF, true) } } }, 'reflectivity').saved[0]!.palette.stepped).toBe(true)
  })
})

describe('what was saved', () => {
  const busy = (): ColorSettings => {
    let colors = edit(FIRST_COLORS, 'reflectivity', (p) => withBand(withHideBelow(p, 10), 45, 55, '#ff00ff'))
    colors = saveAs(colors, 'reflectivity', 'Mine')
    colors = edit(colors, 'velocity', (p) => withFolded(withStepped(p, true), '#101010'))
    colors = edit(colors, 'class', (p) => withKind(p, 6, '#abcdef'))
    colors = edit(colors, 'sat-IR', (p) => withStop(p, 0, { color: '#ffffff80' }))
    return withWarning(withOpacity(colors, 0.7), 'marine', '#00ffff')
  }

  it('comes back exactly as it was written', () => {
    const colors = busy()
    expect(cleanColors(JSON.parse(JSON.stringify(colors)))).toEqual(colors)
    expect(cleanColors(JSON.parse(JSON.stringify(FIRST_COLORS)))).toEqual(FIRST_COLORS)
  })

  it('is the first start for anything that is not settings at all', () => {
    for (const raw of [null, undefined, 7, 'colors', [], [1, 2], true]) expect(cleanColors(raw)).toEqual(FIRST_COLORS)
  })

  it('drops the damaged parts and keeps the rest', () => {
    const good = JSON.parse(JSON.stringify(busy()))
    const cleaned = cleanColors({
      ...good,
      opacity: 5,
      warnings: { marine: '#00ffff', tornado: 'red', nonsense: '#000000', severe: '#12345' },
      saved: [...good.saved, { id: 'saved-1', name: 'Twice', slot: 'reflectivity', palette: good.saved[0].palette }, { id: 'x', name: 'Bad id', slot: 'zdr', palette: good.saved[0].palette }, { id: 'saved-9', name: 7, slot: 'zdr', palette: {} }, null, 'text'],
      slots: { ...good.slots, zdr: { from: 'saved-1' }, kdp: 'text', nonsense: { from: 'hookline' }, tops: { from: 'hookline', edited: { stops: [[1, '#000000']] } }, vil: { from: 'gone', edited: { stops: [[1, '#000000'], [2, '#FFFFFF']] } } },
    })
    expect(cleaned.opacity).toBe(1)
    expect(cleaned.warnings).toEqual({ marine: '#00ffff' })
    expect(cleaned.saved.map((s) => s.id)).toEqual(['saved-1'])
    expect(Object.keys(cleaned.slots).sort()).toEqual(['class', 'reflectivity', 'sat-IR', 'velocity', 'vil'])
    expect(cleaned.slots.vil).toEqual({ from: 'hookline', edited: { unit: 'kg/m²', stops: [[1, '#000000'], [2, '#ffffff']] } })
  })

  it('never throws, whatever the file holds', () => {
    const junk: unknown[] = [
      { slots: { reflectivity: { from: 'hookline', edited: { stops: 'x' } } } }, { slots: [] }, { saved: {} }, { saved: [[]] }, { warnings: [] }, { opacity: '1' },
      { slots: { reflectivity: { from: {}, edited: null } } }, { slots: { __proto__: { from: 'hookline' } } }, { saved: Array(1000).fill({ id: 'saved-1' }) },
      { slots: { reflectivity: { from: 'hookline', edited: { stops: Array(100_000).fill([1, '#000000']) } } } },
    ]
    for (const raw of junk) expect(() => cleanColors(raw), JSON.stringify(raw).slice(0, 80)).not.toThrow()
  })

  it('accepts only palettes that can be drawn', () => {
    const stops = [[0, '#000000'], [10, '#ffffff']]
    expect(cleanPalette({ stops }, 'reflectivity')).toEqual({ unit: 'dBZ', stops })
    expect(cleanPalette({ stops, unit: 'furlongs', extra: 1, hideBelow: 3, stepped: true, folded: '#ABCDEF' }, 'velocity')).toEqual({ unit: 'm/s', stops, hideBelow: 3, stepped: true, folded: '#abcdef' })
    const bad: unknown[] = [
      null, {}, { stops: [] }, { stops: [[0, '#000000']] }, { stops: [[0, '#000000'], [0, '#ffffff']] }, { stops: [[10, '#000000'], [0, '#ffffff']] }, { stops: [[0, 'black'], [10, '#ffffff']] },
      { stops: [[0, '#000'], [10, '#ffffff']] }, { stops: [['0', '#000000'], [10, '#ffffff']] }, { stops: [[NaN, '#000000'], [10, '#ffffff']] }, { stops: [[0, '#000000', 5], [10, '#ffffff']] },
      { stops: [[0, '#000000', '#111111', '#222222'], [10, '#ffffff']] }, { stops: [[0, '#000000'], [1e9, '#ffffff']] }, { stops: Array(MAX_STOPS + 1).fill([0, '#000000']) }, { stops: { length: 2 } },
    ]
    for (const raw of bad) expect(cleanPalette(raw, 'reflectivity'), JSON.stringify(raw).slice(0, 80)).toBeNull()
    // Two stops at one value make a jump, which is fine as long as the palette spans something.
    expect(cleanPalette({ stops: [[0, '#000000'], [5, '#111111'], [5, '#eeeeee'], [10, '#ffffff']] }, 'reflectivity')).not.toBeNull()
  })

  it('gives a palette of kinds a solid color for every kind, and no others', () => {
    const cleaned = cleanPalette({ stops: [[6, '#123456'], [7, '#12345680'], [99, '#ffffff']] }, 'class')!
    expect(cleaned.kinds).toBe(true)
    expect(cleaned.stops.map(([v]) => v)).toEqual(PALETTES.CLASS.stops.map(([v]) => v))
    expect(colorAt(cleaned, 6)).toEqual([0x12, 0x34, 0x56])
    expect(rgbaAt(cleaned, 7)).toEqual(rgbaAt(PALETTES.CLASS, 7))
  })

  it('every built-in palette is one that could have been saved', () => {
    for (const { slot } of SLOTS) for (const { id, palette } of BUILT_IN[slot]) expect(cleanPalette(JSON.parse(JSON.stringify(palette)), slot), `${slot} ${id}`).toEqual(palette)
  })

  it('has a usual color for every kind of warning', () => {
    for (const { kind } of ALERT_KINDS) expect(usualWarningColor(kind)).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('whatever is done to the colors', () => {
  /**
   * Numbers from 0 up to 1 that are the same on every run, so that a failure can be repeated.
   * A linear congruential generator: Knuth, The Art of Computer Programming, vol. 2, 3rd ed.,
   * section 3.2.1, with the multiplier and increment of Press and others, Numerical Recipes
   * in C, 2nd ed., section 7.1.
   */
  function seeded(seed: number): () => number {
    let state = seed >>> 0
    return () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0
      return state / 4294967296
    }
  }

  it('comes back from the settings file exactly as it was, after long random runs of every kind of change', () => {
    let changes = 0
    const done = new Set<string>()
    for (const seed of [1, 2, 3]) {
      const random = seeded(seed)
      const whole = (below: number) => Math.floor(random() * below)
      const pick = <T>(from: readonly T[]): T => from[whole(from.length)]!
      const hex = (solid = true) => `#${Array.from({ length: solid || random() < 0.7 ? 6 : 8 }, () => '0123456789abcdef'[whole(16)]).join('')}`
      for (let run = 0; run < 24; run++) {
        let colors = FIRST_COLORS
        const log: string[] = []
        const steps = 20 + whole(100)
        for (let step = 0; step < steps; step++) {
          const info = pick(SLOTS)
          const { slot } = info
          const palette = paletteOf(colors, slot)
          const unit = pick(info.units)
          const index = whole(palette.stops.length)
          // A value as someone would type it in one of the slot's units: on a point, near the points, a minus zero, or far out of reach.
          const typed = (): number => {
            const [low, high] = [unit.fromNative(palette.stops[0]![0]), unit.fromNative(palette.stops.at(-1)![0])]
            const kind = random()
            if (kind < 0.25) return unit.toNative(unit.fromNative(pick(palette.stops)[0]))
            if (kind < 0.3) return unit.toNative(-0)
            if (kind < 0.35) return pick([2e6, -2e6, NaN, Infinity])
            return unit.toNative(Number((low + (high - low) * (random() * 1.4 - 0.2)).toFixed(whole(4))))
          }
          const names = ['', '   ', 'Storm days', 'storm DAYS', 'Hookline', `${'long '.repeat(9)}name`, 'Tempête 🌪', ...colors.saved.map((s) => s.name)]
          const before = colors
          const kinds: [string, () => ColorSettings][] = [
            ['choose', () => choose(colors, slot, pick([...BUILT_IN[slot].map((b) => b.id), ...colors.saved.map((s) => s.id), 'nothing']))],
            ['band', () => {
              const bands = bandsOf(info)
              return bands.length > 0 ? edit(colors, slot, (p) => colorBand(p, pick(bands), hex(false))) : colors
            }],
            ['stretch', () => {
              const [a, b] = [typed(), typed()]
              return edit(colors, slot, (p) => withBand(p, Math.min(a, b), Math.max(a, b), hex(false)))
            }],
            ['kind', () => edit(colors, slot, (p) => withKind(p, pick(p.stops)[0], hex(false)))],
            ['move', () => edit(colors, slot, (p) => withStop(p, index, { value: typed() }))],
            ['color', () => edit(colors, slot, (p) => withStop(p, index, { color: hex(false) }))],
            ['second color', () => edit(colors, slot, (p) => withStop(p, index, { end: random() < 0.3 ? null : random() < 0.5 ? p.stops[index]![1] : hex(false) }))],
            ['add', () => edit(colors, slot, (p) => addStop(p, random() < 0.4 ? undefined : typed()))],
            ['delete', () => edit(colors, slot, (p) => withoutStop(p, index))],
            ['stepped', () => edit(colors, slot, (p) => withStepped(p, random() < 0.5))],
            ['lowest', () => edit(colors, slot, (p) => withHideBelow(p, random() < 0.3 ? undefined : typed()))],
            ['folded', () => edit(colors, slot, (p) => withFolded(p, random() < 0.3 ? undefined : hex(false)))],
            ['save as', () => saveAs(colors, slot, pick(names))],
            ['copy', () => saveAs(colors, slot, copyName(chosenOf(colors, slot).name))],
            ['save over', () => saveOver(colors, slot)],
            ['rename', () => rename(colors, pick(colors.saved)?.id ?? 'nothing', pick(names))],
            ['remove', () => (random() < 0.5 ? colors : remove(colors, pick(colors.saved)?.id ?? 'nothing'))],
            ['reset one', () => (random() < 0.5 ? colors : resetSlot(colors, slot))],
            ['reset all', () => (random() < 0.1 ? resetAll(colors) : colors)],
            ['opacity', () => withOpacity(colors, pick([0, 0.2, 0.35, 0.5, 0.75, 1, 7, NaN]))],
            ['warning', () => withWarning(colors, pick(ALERT_KINDS).kind, pick([undefined, hex(), hex(false), 'red']))],
            ['warnings', () => withWarnings(colors, Object.fromEntries(ALERT_KINDS.filter(() => random() < 0.5).map((k) => [k.kind, hex()])))],
          ]
          const [name, change] = pick(kinds)
          colors = change()
          if (colors === before) continue
          changes++
          done.add(name)
          log.push(`${name} ${slot}`)
          const back = cleanColors(JSON.parse(JSON.stringify(colors)))
          if (isDeepStrictEqual(back, colors)) continue
          const where = `seed ${seed}, run ${run}, after: ${log.slice(-12).join(', ')}`
          expect(back, where).toEqual(colors)
          expect.fail(`${where}: not the same after a restart`)
        }
        // No two rows of a list read alike.
        for (const { slot } of SLOTS) {
          const rows = [...BUILT_IN[slot].map((b) => b.name), ...colors.saved.filter((s) => s.slot === slot).map((s) => s.name)].map((n) => n.toLowerCase())
          expect(new Set(rows).size, `seed ${seed}, run ${run}, ${slot}: ${rows.join(', ')}`).toBe(rows.length)
        }
      }
    }
    // Every kind of change did change something, many times over.
    expect(changes).toBeGreaterThan(2000)
    expect(done.size).toBe(22)
  })
})
