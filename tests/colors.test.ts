import { describe, expect, it } from 'vitest'
import { buildLookup, colorAt, FOLDED_RGB, PALETTES } from '../src/core/colors'
import type { Moment } from '../src/core/types'

const MOMENTS: Moment[] = ['REF', 'VEL', 'SW', 'ZDR', 'PHI', 'RHO']
const at = (lut: Uint8Array, code: number) => Array.from(lut.subarray(code * 4, code * 4 + 4))
const lum = ([r = 0, g = 0, b = 0]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** CIELAB, where distance roughly matches how different two colors look. */
function lab(rgb: readonly number[]) {
  const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
  const [x, y, z] = [f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), f(0.2126 * r + 0.7152 * g + 0.0722 * b), f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)]
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)] as const
}

describe('range folded color', () => {
  it.each(MOMENTS)('%s: cannot be mistaken for a value', (m) => {
    const { stops } = PALETTES[m]
    const [low, high] = [stops[0]![0], stops.at(-1)![0]]
    const folded = lab(FOLDED_RGB)
    for (let i = 0; i <= 200; i++) {
      const c = lab(colorAt(PALETTES[m], low + ((high - low) * i) / 200))
      expect(Math.hypot(c[0] - folded[0], c[1] - folded[1], c[2] - folded[2])).toBeGreaterThan(18)
    }
  })
})

describe('buildLookup', () => {
  it('returns one RGBA entry per raw code', () => {
    expect(buildLookup('REF', 2, 66)).toHaveLength(256 * 4)
    expect(buildLookup('PHI', 2.8361, 2, 1024)).toHaveLength(1024 * 4)
  })

  it.each(MOMENTS)('%s: below threshold is transparent, range folded is flat and opaque', (m) => {
    const lut = buildLookup(m, 2, 66)
    expect(at(lut, 0)[3]).toBe(0)
    expect(at(lut, 1)[3]).toBe(255)
    expect(at(lut, 1)).toEqual(at(buildLookup('REF', 2, 66), 1))
  })

  it('colors by physical value, not by raw code', () => {
    // 40 dBZ under two different encodings
    expect(at(buildLookup('REF', 2, 66), 146)).toEqual(at(buildLookup('REF', 1, 64), 104))
  })

  it('hides reflectivity under 5 dBZ and shows 20 dBZ', () => {
    const lut = buildLookup('REF', 2, 66)
    expect(at(lut, 66)[3]).toBe(0)
    expect(at(lut, 106)[3]).toBe(255)
  })

  it('velocity: toward is blue, away is orange, near zero is dark', () => {
    const lut = buildLookup('VEL', 2, 129)
    const toward = at(lut, 129 - 60)
    const away = at(lut, 129 + 60)
    expect(toward[2]!).toBeGreaterThan(toward[0]! + 60)
    expect(away[0]!).toBeGreaterThan(away[2]! + 60)
    expect(lum(at(lut, 129))).toBeLessThan(Math.min(lum(toward), lum(away)))
  })

  it('clamps values beyond the ends of the palette', () => {
    const lut = buildLookup('REF', 2, 66)
    expect(at(lut, 255)).toEqual(at(lut, 254))
  })
})

// Machado, Oliveira and Fernandes (2009), full severity, applied to linear light.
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

describe('velocity for color-blind viewers', () => {
  it.each(Object.entries(SIGHT))('toward and away stay apart with %s', (_name, matrix) => {
    // Up to the last color, and past it, where every faster wind takes the color of the end.
    for (let speed = 10; speed <= 70; speed += 2.5) {
      const [t, a] = [-speed, speed].map((v) => lab(seen(colorAt(PALETTES.VEL, v), matrix)))
      expect(Math.hypot(t![0] - a![0], t![1] - a![1], t![2] - a![2]), `at ${speed} m/s`).toBeGreaterThan(25)
    }
  })
})

describe('the fastest winds', () => {
  const END = PALETTES.VEL.stops.at(-1)![0]
  const light = (v: number) => lab(colorAt(PALETTES.VEL, v))[0]

  it('reach to 60 m/s on both sides', () => {
    expect([PALETTES.VEL.stops[0]![0], END]).toEqual([-60, 60])
  })
  it('keep their hue to the end: blue toward the radar, orange away from it', () => {
    for (const speed of [45, 50, 55, 60, 80]) {
      const [toward, away] = [colorAt(PALETTES.VEL, -speed), colorAt(PALETTES.VEL, speed)]
      expect(toward[2], `${-speed} m/s`).toBeGreaterThan(toward[0] + 100)
      expect(toward[2], `${-speed} m/s`).toBeGreaterThan(toward[1])
      expect(away[0], `${speed} m/s`).toBeGreaterThan(away[2] + 100)
      expect(away[1] > away[2] && away[1] < away[0], `${speed} m/s`).toBe(true)
    }
  })
  it('stay far apart for everyone, where they once faded to nearly the same white', () => {
    for (let speed = 10; speed <= 70; speed += 2.5) {
      const [t, a] = [-speed, speed].map((v) => lab(colorAt(PALETTES.VEL, v)))
      expect(Math.hypot(t![0] - a![0], t![1] - a![1], t![2] - a![2]), `at ${speed} m/s`).toBeGreaterThan(70)
    }
  })
  it('can be told from slower winds on the same side, though the hue no longer changes much', () => {
    // With the hue kept, little but lightness is left to set two speeds of one side apart. It once
    // climbed too slowly here: 30 and 35 m/s away from the radar were 3.3 apart, about the least an eye can see.
    const apart = (a: number, b: number, see = (rgb: readonly number[]): readonly number[] => rgb) => {
      const [p, q] = [a, b].map((v) => lab(see(colorAt(PALETTES.VEL, v))))
      return Math.hypot(p![0] - q![0], p![1] - q![1], p![2] - q![2])
    }
    for (const side of [-1, 1]) {
      for (let speed = 10; speed <= END - 10; speed += 0.5) {
        expect(apart(side * speed, side * (speed + 10)), `${side * speed} and ${side * (speed + 10)} m/s`).toBeGreaterThan(12)
        // For the color-blind too. Blue and its lighter shades lie closest together without the blue cones.
        for (const [name, matrix] of Object.entries(SIGHT)) {
          const least = name === 'tritanopia' ? 7 : 10
          expect(apart(side * speed, side * (speed + 10), (rgb) => seen(rgb, matrix)), `${side * speed} and ${side * (speed + 10)} m/s with ${name}`).toBeGreaterThan(least)
        }
      }
      for (let speed = 10; speed <= END - 5; speed += 0.5) expect(apart(side * speed, side * (speed + 5)), `${side * speed} and ${side * (speed + 5)} m/s`).toBeGreaterThan(5.5)
    }
  })
  it('are still the lightest of their side, and each side only gets lighter away from zero', () => {
    for (const side of [-1, 1]) {
      for (let speed = 0.5; speed <= END; speed += 0.5) expect(light(side * speed), `${side * speed} m/s`).toBeGreaterThanOrEqual(light(side * (speed - 0.5)) - 0.01)
      expect(light(side * END) - light(side * 40), `side ${side}`).toBeGreaterThan(8)
    }
  })
})

describe('the palettes', () => {
  const hex = (palette: (typeof PALETTES)[keyof typeof PALETTES]) =>
    palette.stops.map(([v]) => [v, '#' + colorAt(palette, v).map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')])
  // Written out again on purpose: a swapped or shifted color must fail a test.
  it.each([
    ['REF', [[5, '#24414d'], [15, '#2b7078'], [25, '#38a187'], [35, '#9cc75a'], [42, '#f0cf4e'], [50, '#f08a35'], [57, '#dc4440'], [64, '#b82f7c'], [70, '#c986e0'], [80, '#fbf3ff']]],
    ['VEL', [[-60, '#8fe2ff'], [-40, '#58b1f5'], [-25, '#3586e4'], [-10, '#24549c'], [0, '#22262b'], [10, '#8a4a1c'], [25, '#cf5c08'], [40, '#f49a3a'], [60, '#ffd585']]],
    ['SW', [[0, '#1d2733'], [4, '#2f5f7d'], [8, '#4fa39a'], [12, '#d9c65c'], [18, '#f2803c'], [30, '#fff0e2']]],
    ['ZDR', [[-4, '#5d4b8c'], [-1, '#4a5a78'], [0, '#39434d'], [1, '#2f8291'], [2, '#5cb87b'], [3.5, '#e6cf55'], [5, '#e8743b'], [8, '#ffe6ee']]],
    ['PHI', [[0, '#1f2f52'], [60, '#2b6c9b'], [120, '#3aa694'], [180, '#a5c95b'], [240, '#efb045'], [360, '#fbe9dc']]],
    ['RHO', [[0.2, '#2b2140'], [0.5, '#5a3a8a'], [0.7, '#3f6fc0'], [0.8, '#36a6a8'], [0.9, '#8cc65f'], [0.95, '#efcb4c'], [0.98, '#ec7f3a'], [1.05, '#a83246']]],
  ] as const)('%s has the intended color at each value', (moment, stops) => {
    expect(hex(PALETTES[moment])).toEqual(stops)
  })

  it('shows reflectivity from exactly 5 dBZ up', () => {
    const alpha = (code: number) => buildLookup('REF', 2, 66, 256)[code * 4 + 3]
    expect([alpha(75), alpha(76)]).toEqual([0, 255])
  })
})

describe('kinds of precipitation', () => {
  it('have colors that are easy to tell apart', () => {
    const { stops } = PALETTES.CLASS
    for (const [a, one] of stops) for (const [b, two] of stops) {
      if (a >= b) continue
      const [p, q] = [lab(colorAt(PALETTES.CLASS, a)), lab(colorAt(PALETTES.CLASS, b))]
      expect(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]), `${a} and ${b} (${one}, ${two})`).toBeGreaterThan(28)
    }
  })
})

describe('lookups for codes of 16 bits', () => {
  it('colors velocity at a scale of 100, in a table of whole rows', () => {
    const lut = buildLookup('CLEAN', 100, 22_500, 176 * 256)
    expect(lut).toHaveLength(256 * 176 * 4)
    expect(at(lut, 22_500 + 4000)).toEqual([...colorAt(PALETTES.CLEAN, 40), 255])
    expect(at(lut, 22_500 - 4000)).toEqual([...colorAt(PALETTES.CLEAN, -40), 255])
  })
  it('takes the "at least" bit off before scaling', () => {
    const lut = buildLookup('TOPS', 1, 2, 256, 128)
    expect(at(lut, 128 + 42)).toEqual(at(lut, 42))
    expect(at(lut, 42)).toEqual([...colorAt(PALETTES.TOPS, 40), 255])
  })
})
