import { describe, expect, test } from 'vitest'
import { colorAt } from '../src/core/colors'
import type { SatelliteBand } from '../src/core/satellite'
import { BANDS, buildColors, COLOR_STEPS, describeSatellite, satelliteEnds, SATELLITE_PALETTES } from '../src/core/satellite-colors'

const spread = (rgb: readonly number[]) => Math.max(...rgb) - Math.min(...rgb)
const value = (v: number) => ({ kind: 'value', value: v }) as const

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
  test('say cloud top only where it is colder than nearly any ground', () => {
    expect(describeSatellite('IR', value(-58.2))).toBe('Cloud top -58 °C')
    expect(describeSatellite('IR', value(12))).toBe('Ground or cloud 12 °C')
    expect(describeSatellite('IR', value(-0.2))).toBe('Ground or cloud 0 °C')
    expect(describeSatellite('VAPOR', value(-41))).toBe('Water vapor layer -41 °C')
    expect(describeSatellite('VISIBLE', value(0.624))).toBe('Sunlight reflected 62%')
  })
  test('name both ends of the color bar', () => {
    expect(satelliteEnds('IR')).toEqual(['-90', '40 °C'])
    expect(satelliteEnds('VISIBLE')).toEqual(['0', '100%'])
  })
  test('say when there is nothing', () => {
    expect(describeSatellite('IR', { kind: 'none' })).toBe('No satellite data')
    expect(describeSatellite('IR', { kind: 'outside' })).toBe('No satellite data')
  })
  test('tell a newcomer that high clouds are shifted', () => {
    for (const band of Object.values(BANDS)) expect(band.help).toMatch(/shifted/)
  })
})
