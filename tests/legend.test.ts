import { describe, expect, it } from 'vitest'
import { withHideBelow } from '../src/core/color-settings'
import { buildLookup, PALETTES, rgbaAt, type Palette } from '../src/core/colors'
import { nativeTicks, shareOf, SLOTS, slotIn, slotInfo, tidy, valueAtShare, type SlotInfo } from '../src/core/palettes'
import type { MomentSweep } from '../src/core/types'
import { kindsIn, legendColorAt, legendLabels, legendMarks, legendNote, noteAt, openEnds, type LegendLabel } from '../src/renderer/legend'

const sweep = (raw: number[], scale: number, offset: number) => ({ sweep: { raw: Uint16Array.from(raw), scale, offset } as unknown as MomentSweep })

it('names only the kinds that are in the picture, and calls the rest unknown', () => {
  expect(kindsIn(sweep([0, 1, 60, 40, 60, 0], 10, 0), 'CLASS')).toEqual([4, 6])
  expect(kindsIn(sweep([130, 140], 10, 0), 'CLASS')).toEqual([14])
  expect(kindsIn(sweep([0, 0], 10, 0), 'CLASS')).toEqual([])
  expect(kindsIn(sweep([3, 4], 1, 2), 'DEBRIS')).toEqual([1, 2])
})

it('takes the kinds from the palette that is on the map', () => {
  const fewer: Palette = { unit: '', kinds: true, stops: [[6, '#ff00ff'], [4, '#00ffff'], [14, '#808080']] }
  expect(kindsIn(sweep([60, 40, 70], 10, 0), 'CLASS', fewer)).toEqual([6, 4, 14]) // In the palette's order, and 7 is not in it.
})

it('looks through a picture only once, whatever palette it is asked with afterwards', () => {
  const held = Uint16Array.from([60, 0, 40, 70, 1, 60])
  const data = { reads: 0, scale: 10, offset: 0, get raw() { this.reads++; return held } }
  const picture = { sweep: data as unknown as MomentSweep }
  const fewer: Palette = { unit: '', kinds: true, stops: [[6, '#ff00ff'], [4, '#00ffff'], [14, '#808080']] }
  expect(kindsIn(picture, 'CLASS')).toEqual([4, 6, 7])
  expect(kindsIn(picture, 'CLASS', fewer)).toEqual([6, 4, 14])
  expect(kindsIn({ ...picture }, 'CLASS')).toEqual([4, 6, 7]) // The same sweep in another wrapping.
  expect(data.reads).toBe(1)
})

/** Seven pixels a letter, as wide as text gets in the legend. */
const measure = (text: string) => text.length * 7
const WIDTHS = [44, 70, 170, 300]
const BARS = SLOTS.filter((s) => s.ticks.length > 1)

/** Where the window puts a label: centred on its place, or against an end of the bar. */
function span(label: LegendLabel, width: number): [left: number, right: number] {
  const wide = measure(label.text)
  const left = label.edge === 'start' ? 0 : label.edge === 'end' ? width - wide : label.share * width - wide / 2
  return [left, left + wide]
}
const texts = (info: SlotInfo, simple: boolean, width: number) => legendLabels(info, simple, width, measure).map((l) => l.text)
/** What the bar writes at each of its values. An end that values can lie beyond says so. */
function written(info: SlotInfo): string[] {
  const { below, above } = openEnds(info)
  return info.ticks.map((t, i) => (i === 0 && below ? `≤${tidy(t)}` : i === info.ticks.length - 1 && above ? `${tidy(t)}+` : tidy(t)))
}

describe('the color of the bar', () => {
  // Made up, to try every case: clear at the low end, see-through, a flat band, and uneven steps.
  const custom: Palette = { unit: 'dBZ', hideBelow: 22, stops: [[0, '#102030'], [20, '#ff00ff80'], [40, '#00ff00', '#00ff00'], [50, '#ffffff'], [80, '#000000']] }

  it('is the color the map gives that value, and nothing where the map draws nothing', () => {
    const ticks = nativeTicks(slotInfo('reflectivity'))
    for (let i = 0; i <= 600; i++) {
      const value = valueAtShare(ticks, i / 600)
      expect(legendColorAt(custom, ticks, i / 600), `${value} dBZ`).toEqual(value < 22 ? null : rgbaAt(custom, value))
    }
    expect(legendColorAt(custom, ticks, shareOf(ticks, 21.9))).toBeNull()
    expect(legendColorAt(custom, ticks, shareOf(ticks, 22))).toEqual(rgbaAt(custom, 22))
    expect(legendColorAt(custom, ticks, shareOf(ticks, 22))![3]).toBeLessThan(255) // Still partly see-through there.
    expect(legendColorAt(custom, ticks, shareOf(ticks, 45))).toEqual([0, 255, 0, 255])
    expect(legendColorAt({ ...custom, stepped: true }, ticks, shareOf(ticks, 49))).toEqual([0, 255, 0, 255])
  })

  it('gives every legend value the same room, however far apart the values are', () => {
    const info = slotInfo('rain')
    const ticks = nativeTicks(info)
    ticks.forEach((value, i) => expect(legendColorAt(PALETTES.RAIN1, ticks, i / (ticks.length - 1))).toEqual(rgbaAt(PALETTES.RAIN1, value)))
    // Hail is kept in millimetres and shown in inches.
    const hail = nativeTicks(slotInfo('hail'))
    expect(legendColorAt(PALETTES.MESH, hail, 0)).toBeNull()
    expect(legendColorAt(PALETTES.MESH, hail, 1)).toEqual(rgbaAt(PALETTES.MESH, 4 * 25.4))
  })

  it('ends at the colors of the first and the last legend value', () => {
    for (const info of BARS.filter((s) => !s.slot.startsWith('sat-'))) {
      const palette = Object.values(PALETTES).find((p) => p.unit === info.units[0]!.name && !p.kinds) ?? PALETTES.REF
      const ticks = nativeTicks(info)
      expect(legendColorAt({ ...palette, hideBelow: -Infinity }, ticks, 1), info.slot).toEqual(rgbaAt(palette, ticks.at(-1)!))
      expect(legendColorAt({ ...palette, hideBelow: -Infinity }, ticks, 0), info.slot).toEqual(rgbaAt(palette, ticks[0]!))
    }
  })
})

describe('the labels of the bar', () => {
  it('are the values of the slot in the unit it shows, each at its own place', () => {
    for (const info of BARS) {
      const ticks = nativeTicks(info)
      const labels = legendLabels(info, false, 2000, measure)
      expect(labels.map((l) => l.text), info.slot).toEqual(written(info))
      labels.forEach((l, i) => expect(l.share, `${info.slot} ${l.text}`).toBe(shareOf(ticks, ticks[i]!)))
    }
    expect(texts(slotInfo('reflectivity'), false, 300)).toEqual(['0', '10', '20', '30', '40', '50', '60', '70', '80'])
  })

  it('never overlap and are never cut off, at any width and in both views', () => {
    for (const info of BARS) for (const simple of [false, true]) for (const width of [...WIDTHS, 10, 139, 199, 247]) {
      const labels = legendLabels(info, simple, width, measure)
      for (const row of [undefined, 2] as const) {
        const spans = labels.filter((l) => l.row === row).map((l) => span(l, width))
        spans.forEach(([left, right], i) => {
          const what = `${info.slot} ${simple ? 'simple' : 'full'} at ${width}: ${labels[i]!.text}`
          expect(left, what).toBeGreaterThanOrEqual(0)
          expect(right, what).toBeLessThanOrEqual(width)
          if (i > 0) expect(left - spans[i - 1]![1], what).toBeGreaterThanOrEqual(6)
        })
      }
      expect(labels.map((l) => l.share), `${info.slot} at ${width}`).toEqual(labels.map((l) => l.share).toSorted((a, b) => a - b))
    }
  })

  it('keep the first and the last wherever the two fit', () => {
    for (const info of BARS) for (const width of WIDTHS) {
      const [first, last] = [written(info)[0]!, written(info).at(-1)!]
      const got = texts(info, false, width)
      const what = `${info.slot} at ${width}`
      if (measure(first) + 6 + measure(last) <= width) expect([got[0], got.at(-1)], what).toEqual([first, last])
      else expect(got, what).toEqual(measure(last) <= width ? [last] : [])
    }
    // With these letters the two ends of every bar fit from 90 pixels on, and of reflectivity at 44 too.
    for (const info of BARS) for (const width of [90, 170, 300]) expect(texts(info, false, width).length, `${info.slot} at ${width}`).toBeGreaterThanOrEqual(2)
    expect(texts(slotInfo('reflectivity'), false, 44)).toEqual(['0', '80'])
    expect(texts(slotInfo('reflectivity'), true, 300).at(0)).toBe('Very weak')
    expect(texts(slotInfo('reflectivity'), true, 300).at(-1)).toBe('Hail likely')
  })

  it('leave out inner ones evenly when there is little room', () => {
    const info = slotInfo('reflectivity')
    expect(texts(info, false, 170)).toEqual(['0', '20', '40', '60', '80'])
    expect(texts(info, false, 70)).toEqual(['0', '40', '80'])
    expect(texts(info, false, 44)).toEqual(['0', '80'])
    expect(legendLabels(info, false, 170, measure).map((l) => l.edge)).toEqual(['start', undefined, undefined, undefined, 'end'])
  })

  it('keep zero on a bar that runs both ways, rather than the two values beside it', () => {
    const wind = slotInfo('velocity')
    const [first, last] = [written(wind)[0]!, written(wind).at(-1)!]
    expect([first, last]).toEqual(['≤-135', '135+'])
    expect(wind.ticks).toHaveLength(7)
    expect(wind.ticks[3]).toBe(0)
    expect(texts(wind, false, 170)).toEqual([first, '0', last]) // Every second one would leave zero out.
    expect(legendLabels(wind, false, 170, measure)[1]!.share).toBe(0.5)
    for (const info of [wind, slotInfo('zdr')]) {
      for (const width of [139, 170, 199, 247, 300]) expect(texts(info, false, width), `${info.slot} at ${width}`).toContain('0')
    }
  })

  it('are the short names of the reading steps in the simple view, each under the middle of its stretch', () => {
    for (const slot of ['reflectivity', 'shear', 'rotation', 'hail'] as const) {
      const info = slotInfo(slot)
      const ticks = nativeTicks(info)
      const labels = legendLabels(info, true, 2000, measure)
      const inside = info.steps!.filter((s, i) => (info.steps![i + 1]?.from ?? Infinity) > ticks[0]! && s.from < ticks.at(-1)!)
      expect(labels.map((l) => l.text), slot).toEqual(inside.map((s) => s.short))
      labels.forEach((l, i) => {
        const [from, to] = [shareOf(ticks, inside[i]!.from), shareOf(ticks, inside[i + 1]?.from ?? Infinity)]
        expect(l.share, `${slot} ${l.text}`).toBeCloseTo((from + to) / 2, 12)
      })
    }
    expect(texts(slotInfo('reflectivity'), true, 2000)).toEqual(['Very weak', 'Light', 'Steady', 'Heavy', 'Very heavy', 'Hail likely'])
    // The echo alone does not tell rain from snow, so no name says either.
    expect(texts(slotInfo('reflectivity'), true, 2000).join(' ')).not.toMatch(/rain|snow/i)
  })

  it('stay numbers in the simple view where the reading has no named steps', () => {
    for (const info of BARS.filter((s) => !s.named)) {
      for (const width of WIDTHS) expect(legendLabels(info, true, width, measure), `${info.slot} at ${width}`).toEqual(legendLabels(info, false, width, measure))
    }
    expect(texts(slotInfo('velocity'), true, 400)).toEqual(['≤-135', '-90', '-45', '0', '45', '90', '135+'])
    expect(texts(slotInfo('rain'), true, 2000)).toEqual(['0.01', '0.1', '0.25', '0.5', '1', '2', '3', '5', '8', '12+'])
  })

  it('put names on two lines by turns before leaving any out', () => {
    const info = slotInfo('reflectivity')
    const labels = legendLabels(info, true, 300, measure)
    expect(labels.map((l) => l.text)).toEqual(['Very weak', 'Light', 'Steady', 'Heavy', 'Very heavy', 'Hail likely'])
    expect(labels.map((l) => l.row)).toEqual([undefined, 2, undefined, 2, undefined, 2])
    expect(legendLabels(info, true, 2000, measure).every((l) => l.row === undefined)).toBe(true)
    expect(legendLabels(info, false, 44, measure).every((l) => l.row === undefined)).toBe(true) // Numbers stay on one line.
    expect(texts(info, true, 170)).toEqual(['Very weak', 'Heavy', 'Hail likely'])
  })
})

describe('the ends of the bar', () => {
  const open = (slot: Parameters<typeof slotInfo>[0]) => openEnds(slotInfo(slot))
  const [none, above, both] = [{ below: false, above: false }, { below: false, above: true }, { below: true, above: true }]

  it('say so where values can lie beyond them', () => {
    expect(Object.fromEntries(BARS.map((s) => [s.slot, openEnds(s)]))).toEqual({
      reflectivity: none, velocity: both, width: above, zdr: both, rho: none, phi: none, kdp: both, shear: both, rotation: above,
      tops: none, vil: above, rate: above, rain: above, hail: above, 'sat-IR': none, 'sat-VAPOR': none, 'sat-VISIBLE': none,
    })
    expect(texts(slotInfo('velocity'), false, 2000)).toEqual(['≤-135', '-90', '-45', '0', '45', '90', '135+'])
    expect(texts(slotInfo('zdr'), false, 2000)).toEqual(['≤-4', '-2', '0', '2', '4', '6', '8+'])
    expect(texts(slotInfo('width'), false, 2000)).toEqual(['0', '10', '20', '30', '40', '50', '60+'])
    expect(texts(slotInfo('vil'), false, 2000).at(-1)).toBe('80+')
    expect(texts(slotInfo('hail'), false, 2000).at(-1)).toBe('4+')
    expect(texts(slotInfo('shear'), false, 2000)).toEqual(['≤-0.02', '-0.01', '0', '0.01', '0.02', '0.03', '0.04+'])
    // Nothing lies past these: echo tops over 70,000 ft are not sent as a value, and phase ends at 360.
    expect(texts(slotInfo('tops'), false, 2000).at(-1)).toBe('70')
    expect(texts(slotInfo('phi'), false, 2000)).toEqual(['0', '60', '120', '180', '240', '300', '360'])
  })

  it('are open exactly where the codes of a file reach past the bar', () => {
    /**
     * Scale, offset and last code of what a radar measures. Not from a document: `decodeVolume` read
     * them from three Level 2 files of KVAX of 25 December 2026 (04:58, 08:28 and 12:03 UTC). Velocity,
     * width and correlation have codes of 8 bits there, which end at 255. Differential reflectivity and
     * phase have 16 bits, and these were their highest codes in each of the files. Codes 0 and 1 are no
     * values, so 2 is the lowest.
     */
    const SEEN = { velocity: [2, 129, 255], width: [2, 129, 255], zdr: [32, 418, 1058], rho: [300, -60.5, 255], phi: [2.8361001014709473, 2, 1022] } as const
    /** The radar's own specific phase: the scale, offset and highest level that tests/digital.test.ts decodes. */
    const KDP = [20, 43, 243] as const
    const reach = ([scale, offset, last]: readonly [number, number, number]) => [(2 - offset) / scale, (last - offset) / scale] as const
    const past = (slot: Parameters<typeof slotInfo>[0], [low, high]: readonly [number, number]) => {
      const ticks = nativeTicks(slotInfo(slot))
      return { below: low < ticks[0]!, above: high > ticks.at(-1)! }
    }
    expect(past('velocity', reach(SEEN.velocity))).toEqual(open('velocity'))
    expect(past('zdr', reach(SEEN.zdr))).toEqual(open('zdr'))
    expect(reach(SEEN.zdr)).toEqual([-13, 20])
    expect(past('kdp', reach(KDP))).toEqual(open('kdp'))
    expect(past('phi', reach(SEEN.phi))).toEqual(open('phi'))
    expect(reach(SEEN.phi)[1]).toBeCloseTo(359.65, 2)
    // Spectrum width is never negative, and correlation ends a hair past 1.05, less than one step of its codes.
    expect(past('width', reach(SEEN.width)).above).toBe(true)
    expect(reach(SEEN.rho)[1] - 1.05).toBeLessThan(1 / 300)
    expect(reach(SEEN.rho)[0]).toBeGreaterThan(0.2)
  })

  it('are not marked at the low end when the palette on the map hides everything under it', () => {
    const info = slotInfo('zdr')
    /** The color on the map, as the lookup for the picture has it. Null where nothing is drawn. */
    const onMap = (palette: Palette, value: number): number[] | null => {
      const at = Math.round(value * 100 + 20_000) * 4
      const lookup = buildLookup(palette, 100, 20_000, 65_536)
      return lookup[at + 3] === 0 ? null : [...lookup.slice(at, at + 4)]
    }
    const labels = (slot: Parameters<typeof slotInfo>[0], palette: Palette) => legendLabels(slotInfo(slot), false, 2000, measure, openEnds(slotInfo(slot), palette)).map((l) => l.text)
    expect(openEnds(info, PALETTES.ZDR)).toEqual(both)
    const hiding = withHideBelow(PALETTES.ZDR, -1)
    expect(openEnds(info, hiding)).toEqual(above)
    expect(labels('zdr', hiding)).toEqual(['-4', '-2', '0', '2', '4', '6', '8+'])
    expect(legendNote(info, false, hiding)).toBe('Everything above 8 dB is drawn in the same color.')

    // The lowest value shown is the bar's first value: everything under it is hidden, so nothing lies past that end.
    const ends: [Parameters<typeof slotInfo>[0], Palette, string][] = [
      ['zdr', PALETTES.ZDR, 'Everything above 8 dB is drawn in the same color.'],
      ['kdp', PALETTES.KDP, 'Everything above 8 °/km is drawn in the same color.'],
      ['velocity', PALETTES.CLEAN, 'Everything above 134 mph is drawn in the same color.'],
    ]
    for (const [slot, usual, note] of ends) {
      const first = usual.stops[0]![0]
      const atEnd = withHideBelow(usual, first)
      expect(onMap(atEnd, first - 0.5), slot).toBeNull()
      expect(onMap(atEnd, first), slot).not.toBeNull()
      expect(openEnds(slotInfo(slot), atEnd), slot).toEqual(above)
      expect(labels(slot, atEnd)[0], slot).not.toContain('≤')
      expect(labels(slot, atEnd).at(-1), slot).toContain('+')
      expect(legendNote(slotInfo(slot), false, atEnd), slot).toBe(note)
    }
    expect(labels('zdr', withHideBelow(PALETTES.ZDR, -4))).toEqual(['-4', '-2', '0', '2', '4', '6', '8+'])

    // Under the bar: from there up to the bar's first value the map has the color of the end, and below it nothing.
    const under = withHideBelow(PALETTES.ZDR, -6)
    for (const value of [-6, -5, -4.01]) expect(onMap(under, value), String(value)).toEqual(onMap(under, -4))
    expect(onMap(under, -6.5)).toBeNull()
    expect(openEnds(info, under)).toEqual(both)
    expect(labels('zdr', under)).toEqual(['≤-4', '-2', '0', '2', '4', '6', '8+'])
    expect(legendNote(info, false, under)).toBe('Everything above 8 dB is drawn in the same color, and so is everything from -6 dB to -4 dB. Nothing below -6 dB is drawn.')
    expect(legendNote(slotInfo('kdp'), false, withHideBelow(PALETTES.KDP, -3))).toBe('Everything above 8 °/km is drawn in the same color, and so is everything from -3 °/km to -2 °/km. Nothing below -3 °/km is drawn.')
    // Too close under the first color to tell apart in the bar's unit: said as if it were there.
    expect(legendNote(info, false, withHideBelow(PALETTES.ZDR, -4.0001))).toBe('Everything above 8 dB is drawn in the same color.')

    // A palette of one's own that begins under the bar, cut off between its first color and the bar: the colors there differ.
    const deep: Palette = { unit: 'dB', stops: [[-8, '#000080'], [-4, '#5d4b8c'], [8, '#ffe6ee']], hideBelow: -6 }
    expect(onMap(deep, -5)).not.toEqual(onMap(deep, -4))
    expect(labels('zdr', deep)[0]).toBe('≤-4') // Values down to -6 are on the map.
    expect(legendNote(info, false, deep)).toBe('Everything above 8 dB is drawn in the same color.')
    // Hidden up to beyond the last color: only above that is anything drawn, all in one color.
    const top = withHideBelow(PALETTES.ZDR, 9)
    expect(onMap(top, 8.5)).toBeNull()
    expect(onMap(top, 9)).toEqual(onMap(top, 12))
    expect(legendNote(info, false, top)).toBe('Everything above 9 dB is drawn in the same color.')
  })

  it('leave the names of the simple view as they are', () => {
    for (const slot of ['reflectivity', 'shear', 'rotation', 'hail'] as const) {
      expect(texts(slotInfo(slot), true, 2000).join(' '), slot).not.toMatch(/[+≤]/)
      expect(legendNote(slotInfo(slot), true, PALETTES[slot === 'reflectivity' ? 'REF' : slot === 'shear' ? 'SHEAR' : slot === 'rotation' ? 'ROTATION' : 'MESH']), slot).toBe('')
    }
    // Numbers are marked in both views.
    expect(texts(slotInfo('rain'), true, 2000).at(-1)).toBe('12+')
  })

  it('are in knots or meters per second for a bar of wind that is shown in that unit, with the same colors', () => {
    const [mph, kt, ms] = [slotInfo('velocity'), slotIn(slotInfo('velocity'), 'kt'), slotIn(slotInfo('velocity'), 'm/s')]
    expect(texts(kt, false, 2000)).toEqual(['≤-120', '-80', '-40', '0', '40', '80', '120+'])
    expect(texts(ms, false, 2000)).toEqual(['≤-60', '-40', '-20', '0', '20', '40', '60+'])
    expect(texts(slotIn(slotInfo('width'), 'kt'), false, 2000)).toEqual(['0', '10', '20', '30', '40', '50', '60+'])
    // 60 m/s, where the palette ends, is 117 knots.
    expect(legendNote(kt, false, PALETTES.CLEAN)).toBe('Everything above 117 kt is drawn in the same color, and so is everything below -117 kt.')
    expect(legendNote(ms, false, PALETTES.CLEAN)).toBe('Everything above 60 m/s is drawn in the same color, and so is everything below -60 m/s.')
    expect(legendNote(slotIn(slotInfo('width'), 'kt'), false, PALETTES.SW)).toBe('Everything above 58.3 kt is drawn in the same color.')
    // A value has the same color on each bar, at the place of that value: 20 m/s is 38.9 knots and 44.7 mph.
    // To within one step of a color: the place is worked out and back with rounding.
    for (const value of [-45, -20, 0, 5, 20, 59]) for (const info of [mph, kt, ms]) {
      const onBar = legendColorAt(PALETTES.CLEAN, nativeTicks(info), shareOf(nativeTicks(info), value))!
      rgbaAt(PALETTES.CLEAN, value).forEach((part, i) => expect(Math.abs(onBar[i]! - part), `${value} m/s in ${info.units[info.shown]!.name}`).toBeLessThanOrEqual(1))
    }
    expect(legendMarks(kt, false)).toHaveLength(7)
  })

  it('say in words, with the ends of the palette on the map, that everything beyond has one color', () => {
    const note = (slot: Parameters<typeof slotInfo>[0], palette: Palette, simple = false) => legendNote(slotInfo(slot), simple, palette)
    // 60 m/s is 134 mph: the palette ends a little before the bar does.
    expect(note('velocity', PALETTES.CLEAN)).toBe('Everything above 134 mph is drawn in the same color, and so is everything below -134 mph.')
    expect(note('velocity', PALETTES.CLEAN, true)).toBe(note('velocity', PALETTES.CLEAN))
    expect(note('width', PALETTES.SW)).toBe('Everything above 67.1 mph is drawn in the same color.')
    expect(note('zdr', PALETTES.ZDR)).toBe('Everything above 8 dB is drawn in the same color, and so is everything below -4 dB.')
    expect(note('kdp', PALETTES.KDP)).toBe('Everything above 8 °/km is drawn in the same color, and so is everything below -2 °/km.')
    expect(note('shear', PALETTES.SHEAR)).toBe('Everything above 0.04 per second is drawn in the same color, and so is everything below -0.02 per second.')
    expect(note('rotation', PALETTES.ROTATION)).toBe('Everything above 0.03 per second is drawn in the same color.')
    expect(note('vil', PALETTES.VIL)).toBe('Everything above 80 kg/m² is drawn in the same color.')
    expect(note('rain', PALETTES.RAINT)).toBe('Everything above 12 in is drawn in the same color.')
    expect(note('rate', PALETTES.RATE)).toBe('Everything above 12 in/h is drawn in the same color.')
    expect(note('hail', PALETTES.MESH)).toBe('Everything above 4.02 in is drawn in the same color.')
    for (const [slot, palette] of [['reflectivity', PALETTES.REF], ['tops', PALETTES.TOPS], ['rho', PALETTES.RHO], ['phi', PALETTES.PHI], ['class', PALETTES.CLASS]] as const) expect(note(slot, palette), slot).toBe('')
    // A palette of one's own that ends earlier: the sentence follows it, and it is true of the map.
    const short: Palette = { unit: 'm/s', stops: [[-20, '#0000ff'], [0, '#000000'], [30, '#ff0000']] }
    expect(note('velocity', short)).toBe('Everything above 67.1 mph is drawn in the same color, and so is everything below -44.7 mph.')
    for (const beyond of [30.1, 45, 63, 127]) expect(rgbaAt(short, beyond)).toEqual(rgbaAt(short, 30))
    for (const beyond of [-20.1, -63.5, -127]) expect(rgbaAt(short, beyond)).toEqual(rgbaAt(short, -20))
  })

  it('tell the truth about every palette Hookline starts with', () => {
    for (const [product, palette] of Object.entries(PALETTES) as [keyof typeof PALETTES, Palette][]) {
      if (palette.kinds) continue
      const [first, last] = [palette.stops[0]![0], palette.stops.at(-1)![0]]
      const far = Math.abs(last - first) * 3
      expect(rgbaAt(palette, last + far), product).toEqual(rgbaAt(palette, last))
      expect(rgbaAt(palette, first - far), product).toEqual(rgbaAt(palette, first))
    }
  })
})

describe('the marks under the bar', () => {
  it('are at every value, or between two named steps in the simple view', () => {
    const info = slotInfo('reflectivity')
    const ticks = nativeTicks(info)
    expect(legendMarks(info, false)).toEqual(ticks.map((t) => shareOf(ticks, t)))
    expect(legendMarks(info, true)).toEqual([20, 35, 45, 55, 65].map((v) => shareOf(ticks, v)))
    expect(legendMarks(slotInfo('velocity'), true)).toEqual(legendMarks(slotInfo('velocity'), false))
    // Hail steps are in millimetres, the bar is in inches. The steps start at 1/4, 3/4, 1, 1 3/4 and 2 3/4 inches.
    const hail = nativeTicks(slotInfo('hail'))
    expect(legendMarks(slotInfo('hail'), true)).toEqual([6.35, 19.05, 25.4, 44.45, 69.85].map((v) => shareOf(hail, v)))
    for (const s of BARS) for (const simple of [false, true]) for (const m of legendMarks(s, simple)) expect(m >= 0 && m <= 1, s.slot).toBe(true)
  })
})

describe('the sentence of a bar on a map, which lets the pointer through', () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })
  const bars = [{ box: box(12, 700, 312, 740), note: 'left map' }, { box: box(652, 700, 952, 740), note: 'right map' }]

  it('is that of the bar under the pointer, and nothing anywhere else', () => {
    expect(noteAt(160, 720, bars)).toBe('left map')
    expect(noteAt(700, 739, bars)).toBe('right map')
    for (const [x, y] of [[12, 700], [312, 740]] as const) expect(noteAt(x, y, bars)).toBe('left map') // Its edges count.
    for (const [x, y] of [[160, 699], [160, 741], [11, 720], [313, 720], [480, 720], [0, 0]] as const) expect(noteAt(x, y, bars)).toBe('')
    expect(noteAt(160, 720, [])).toBe('')
  })

  it('is never that of a bar which is not in view', () => {
    // A hidden bar has a box of nothing at the corner of the window.
    expect(noteAt(0, 0, [{ box: box(0, 0, 0, 0), note: 'hidden' }])).toBe('')
    expect(noteAt(0, 0, [{ box: box(0, 0, 0, 0), note: 'hidden' }, { box: box(0, 0, 300, 40), note: 'seen' }])).toBe('seen')
  })
})
