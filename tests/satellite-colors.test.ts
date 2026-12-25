import { describe, expect, test } from 'vitest'
import { colorAt, type Palette } from '../src/core/colors'
import type { SatelliteBand } from '../src/core/satellite'
import { BANDS, buildColors, COLOR_STEPS, describeSatellite, SATELLITE_PALETTES } from '../src/core/satellite-colors'

const spread = (rgb: readonly number[]) => Math.max(...rgb) - Math.min(...rgb)
const value = (v: number) => ({ kind: 'value', value: v }) as const
/** The palette of a band, drawn from this value up. */
const from = (band: SatelliteBand, hideBelow: number): Palette => ({ ...SATELLITE_PALETTES[band], hideBelow })

describe('satellite colors', () => {
  test('infrared is gray for ground and low cloud, colored only for cold tops', () => {
    for (let c = -39; c <= 60; c++) expect(spread(colorAt(SATELLITE_PALETTES.IR, c)), `${c}`).toBeLessThanOrEqual(8)
    for (const c of [-50, -60, -70, -80]) expect(spread(colorAt(SATELLITE_PALETTES.IR, c)), `${c}`).toBeGreaterThan(20)
  })
  test('visible is plain gray, brighter for more light', () => {
    let last = -1
    for (let r = 0; r <= 1; r += 0.1) {
      const [red, green, blue] = colorAt(SATELLITE_PALETTES.VISIBLE, r)
      expect([green, blue]).toEqual([red, red])
      expect(red).toBeGreaterThan(last)
      last = red
    }
  })
  test('every palette climbs, and the table for the graphics card runs from its lowest to its highest value', () => {
    for (const band of Object.keys(SATELLITE_PALETTES) as SatelliteBand[]) {
      const { stops } = SATELLITE_PALETTES[band]
      expect(stops.map(([v]) => v)).toEqual(stops.map(([v]) => v).toSorted((a, b) => a - b))
      const table = buildColors(band)
      expect(table.length).toBe(COLOR_STEPS * 4)
      expect([...table.slice(0, 4)]).toEqual([...colorAt(SATELLITE_PALETTES[band], stops[0]![0]), 255])
      expect([...table.slice(-4)]).toEqual([...colorAt(SATELLITE_PALETTES[band], stops.at(-1)![0]), 255])
    }
  })
})

describe('satellite texts', () => {
  test('say cloud top only where it is colder than nearly any ground, and never as a fact', () => {
    expect(describeSatellite('IR', value(-58.2))).toBe('Likely cloud top -58 °C')
    // Very cold ground can look like cloud, as the help says, so no reading may state "Cloud top" outright.
    for (const c of [-90, -70, -41, -40, -20, 30]) expect(describeSatellite('IR', value(c))).toMatch(/^(Likely cloud top|Ground or cloud) /)
    expect(describeSatellite('IR', value(-40))).toBe('Ground or cloud -40 °C')
    expect(BANDS.IR.help).toMatch(/very cold ground can look like cloud/)
    expect(describeSatellite('IR', value(12))).toBe('Ground or cloud 12 °C')
    expect(describeSatellite('IR', value(-0.2))).toBe('Ground or cloud 0 °C')
    expect(describeSatellite('VAPOR', value(-41))).toBe('Water vapor layer -41 °C')
    expect(describeSatellite('VISIBLE', value(0.624))).toBe('Sunlight reflected 62%')
  })
  test('leave clear what a palette does not draw, and keep a see-through color', () => {
    const faint = { unit: '°C', hideBelow: -40, stops: [[-90, '#ffffff'], [40, '#00000080']] as const }
    const table = buildColors('IR', faint)
    expect(table[3]).toBe(0) // -90 °C is under the lowest value shown.
    expect(table.at(-1)).toBe(128)
    expect(buildColors('IR')[3]).toBe(255)
  })
  test('say so where the picture is left clear, and nowhere else', () => {
    expect(describeSatellite('IR', value(-58.2), from('IR', -40))).toBe('Likely cloud top -58 °C (not drawn)')
    expect(describeSatellite('IR', value(-40), from('IR', -40))).toBe('Ground or cloud -40 °C')
    expect(describeSatellite('VAPOR', value(-60), from('VAPOR', -55))).toBe('Water vapor layer -60 °C (not drawn)')
    expect(describeSatellite('VISIBLE', value(0.04), from('VISIBLE', 0.1))).toBe('Sunlight reflected 4% (not drawn)')
    expect(describeSatellite('VISIBLE', value(0.624), from('VISIBLE', 0.1))).toBe('Sunlight reflected 62%')
  })
  test('say so for a color that is fully see-through, as someone makes it to keep only the cold tops', () => {
    // Clear from -40 °C up, where the ground is, and solid for the cold tops.
    const tops: Palette = { unit: '°C', stops: [[-90, '#ffffff'], [-41, '#5d5080', '#5d5080'], [-40, '#00000000'], [40, '#00000000']] }
    expect(describeSatellite('IR', value(12), tops)).toBe('Ground or cloud 12 °C (not drawn)')
    expect(describeSatellite('IR', value(-58.2), tops)).toBe('Likely cloud top -58 °C')
    // Faint is not clear.
    const faint: Palette = { unit: '%', stops: [[0, '#06060603'], [1, '#b0b0b003']] }
    expect(describeSatellite('VISIBLE', value(0.5), faint)).toBe('Sunlight reflected 50%')
    // Value by value, as the graphics card gets them.
    const table = buildColors('IR', tops)
    let clears = 0
    for (let i = 0; i < COLOR_STEPS; i++) {
      const clear = table[i * 4 + 3] === 0
      if (clear) clears++
      expect(describeSatellite('IR', value(-90 + (130 * i) / (COLOR_STEPS - 1)), tops).endsWith('(not drawn)'), `step ${i}`).toBe(clear)
    }
    expect(clears).toBeGreaterThan(COLOR_STEPS / 2)
  })
  test('spread the table over the same values whatever the palette, so that one far-off point cannot coarsen the picture', () => {
    const far = { unit: '°C', stops: [[-90, '#ffffff'], [40, '#000000'], [100_000, '#ff0000']] as const }
    const [usual, stretched] = [buildColors('IR'), buildColors('IR', far)]
    expect(stretched).toHaveLength(usual.length)
    // From white at -90 to black at 40, in as many steps as ever.
    const shades = new Set(Array.from({ length: COLOR_STEPS }, (_, i) => stretched[i * 4]))
    expect(shades.size).toBe(256)
    expect([stretched[0], stretched.at(-4)]).toEqual([255, 0])
  })
  test('say when there is nothing', () => {
    expect(describeSatellite('IR', { kind: 'none' })).toBe('No satellite data')
    expect(describeSatellite('IR', { kind: 'none' }, from('IR', -40))).toBe('No satellite data')
    expect(describeSatellite('IR', { kind: 'outside' })).toBe('No satellite data')
  })
  test('tell a newcomer that high clouds are shifted', () => {
    for (const band of Object.values(BANDS)) expect(band.help).toMatch(/shifted/)
  })
})
