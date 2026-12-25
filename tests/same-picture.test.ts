import { describe, expect, it } from 'vitest'
import type { Grid, MomentSweep } from '../src/core/types'
import { keepIfSame, samePicture } from '../src/renderer/same-picture'
import type { Picture } from '../src/shared/api'

const sweep = (over: Partial<MomentSweep> = {}): MomentSweep => ({
  moment: 'REF', elevationDeg: 0.48, plannedDeg: 0.5, startMs: 1_000_000, azimuthsDeg: Float32Array.from([0.25, 0.75, 1.25]), azWidthDeg: 0.5,
  gateCount: 4, firstGateKm: 2.125, gateKm: 0.25, scale: 2, offset: 66, raw: Uint16Array.from([0, 1, 90, 91, 0, 0, 92, 93, 0, 0, 0, 94]), ...over,
})
const grid = (over: Partial<Grid> = {}): Grid => ({
  product: 'MESH', timeMs: 1_000_000, west: -99, north: 37, stepDeg: 0.01, cols: 2, rows: 2, scale: 10, offset: 2, raw: Uint16Array.from([0, 1, 30, 40]), ...over,
})
/** As it comes from the main process: a copy, never the same object. */
const again = (picture: Picture): Picture => structuredClone(picture)

describe('samePicture', () => {
  it('knows the same sweep when it comes again as a copy', () => {
    const picture = { sweep: sweep(), antennaM: 389 }
    expect(samePicture(picture, again(picture))).toBe(true)
    expect(samePicture(picture, picture)).toBe(true)
    expect(samePicture({ grid: grid() }, again({ grid: grid() }))).toBe(true)
  })

  it('tells apart another product, angle, time or layout', () => {
    const picture = { sweep: sweep(), antennaM: 389 }
    const others: Partial<MomentSweep>[] = [
      { moment: 'ZDR' }, { elevationDeg: 0.52 }, { startMs: 1_000_001 }, { gateCount: 2 }, { firstGateKm: 0.125 }, { gateKm: 1 }, { scale: 1 }, { offset: 2 },
      { azWidthDeg: 1 }, { sinceMs: 900_000 }, { atLeastBit: 128 }, { plannedDeg: 0.9 }, { nyquistMs: Float32Array.from([26, 26, 26]) },
      { azimuthsDeg: Float32Array.from([0.25, 0.75, 1.3]) }, { azimuthsDeg: Float32Array.from([0.25, 0.75]) },
    ]
    for (const over of others) expect(samePicture(picture, { sweep: sweep(over), antennaM: 389 }), JSON.stringify(Object.keys(over))).toBe(false)
    expect(samePicture(picture, { sweep: sweep(), antennaM: 390 })).toBe(false)
    expect(samePicture(picture, { sweep: sweep() })).toBe(false)
  })

  it('tells apart a single value that changed, wherever it is', () => {
    const picture = { sweep: sweep() }
    for (const i of [0, 5, 11]) {
      const raw = Uint16Array.from(picture.sweep.raw)
      raw[i]! += 1
      expect(samePicture(picture, { sweep: sweep({ raw }) }), `value ${i}`).toBe(false)
    }
    // Velocity made again from the same sweep can come out otherwise when more of the scan is known.
    const limits = Float32Array.from([26, 26, 26])
    expect(samePicture({ sweep: sweep({ nyquistMs: limits }) }, { sweep: sweep({ nyquistMs: Float32Array.from([26, 8, 26]) }) })).toBe(false)
  })

  it('tells grids apart, and a grid from a sweep', () => {
    const picture = { grid: grid() }
    for (const over of [{ product: 'MESHMAX' }, { timeMs: 2 }, { west: -98 }, { north: 36 }, { stepDeg: 0.02 }, { cols: 4, rows: 1 }, { scale: 1 }, { offset: 0 }, { raw: Uint16Array.from([0, 1, 30, 41]) }] as Partial<Grid>[]) {
      expect(samePicture(picture, { grid: grid(over) }), JSON.stringify(Object.keys(over))).toBe(false)
    }
    expect(samePicture(picture, { sweep: sweep() })).toBe(false)
    expect(samePicture({ sweep: sweep() }, picture)).toBe(false)
  })
})

describe('keepIfSame', () => {
  it('keeps the picture that is on screen when the same one comes again, and takes another one', () => {
    const held = { sweep: sweep() }
    const same = again(held)
    const newer = { sweep: sweep({ startMs: 1_300_000 }) }
    expect(keepIfSame(held, same)).toBe(held)
    expect(keepIfSame(held, held)).toBe(held)
    expect(keepIfSame(held, newer)).toBe(newer)
  })

  it('looks through each picture that comes only once, however many maps it is put on', () => {
    const held = { sweep: sweep() }
    let reads = 0
    const raw = held.sweep.raw
    const next = { sweep: { ...sweep(), get raw() { reads++; return raw } } as MomentSweep }
    for (let map = 0; map < 8; map++) expect(keepIfSame(held, next)).toBe(held)
    expect(reads).toBeLessThanOrEqual(3) // Once to tell what kind of field it is, once or twice to compare.
    // A map that shows something else gets what the first map settled on, with nothing compared again.
    expect(keepIfSame({ sweep: sweep({ moment: 'ZDR' }) }, next)).toBe(held)
    expect(keepIfSame(null, next)).toBe(held)
    expect(reads).toBeLessThanOrEqual(3)
  })

  it('settles nothing for a map that has nothing to compare with', () => {
    const held = { sweep: sweep() }
    const next = again(held)
    expect(keepIfSame(null, next)).toBe(next)
    expect(keepIfSame(held, next)).toBe(held) // The map that shows it can still find it to be the same.
  })

  it('gives every map the new picture once it was found to be another one', () => {
    const [held, next] = [{ sweep: sweep() }, { sweep: sweep({ startMs: 1_300_000 }) }]
    expect(keepIfSame(held, next)).toBe(next)
    expect(keepIfSame(next, next)).toBe(next)
    expect(keepIfSame(held, next)).toBe(next)
  })
})
