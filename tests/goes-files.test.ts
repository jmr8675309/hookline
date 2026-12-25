import { beforeAll, describe, expect, it } from 'vitest'
import { cellAt } from '../src/core/fixed-grid'
import { answer } from '../src/core/goes-files'
import { BLOCK_BYTES, type Job } from '../src/core/goes-job'
import type { Flash, SatelliteImage } from '../src/core/satellite'
import { blocksOf, flashFile, FULL, imageFile, type MadeImage } from './goes-made'

const OMAHA = { lat: 41.32, lon: -96.37, radiusKm: 230 }
const IR: Job = { kind: 'image', band: 'IR', ...OMAHA }

async function read(bytes: Uint8Array, job: Job = IR) {
  const got = await answer({ job, size: bytes.length, blocks: blocksOf(bytes) })
  if (!('value' in got)) throw new Error('Asks for more, but has it all')
  return got.value as SatelliteImage | null
}
const readImage = async (made: MadeImage, job?: Job) => (await read(await imageFile(made), job))!
const valueAt = (image: SatelliteImage, i: number) => (image.raw[i]! - image.offset) / image.scale

describe('a picture', () => {
  it('is cut out around the place, with north first', async () => {
    const image = await readImage({ codes: (col, row) => (col === 137 && row === 118 ? 2000 : 1000) })
    expect(image).toMatchObject({ band: 'IR', satellite: 'GOES-19', startMs: Date.parse('2026-12-24T19:01:17.3Z') })
    expect(image.view).toEqual({ lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' })
    expect(image.raw).toHaveLength(image.cols * image.rows)
    expect(image.cols).toBeLessThan(150)
    expect(image.dy).toBeLessThan(0)
    const center = cellAt(image, OMAHA)!
    expect(center.col).toBeGreaterThan(image.cols * 0.4)
    expect(center.col).toBeLessThan(image.cols * 0.6)
  })

  it('keeps every cell at its own angle', async () => {
    // The scan angles of Omaha from the formula, turned into a cell of the whole file.
    const whole = { x0: -0.10136 + 0.00007, y0: 0.12824 - 0.00007, dx: 0.00014, dy: -0.00014, view: { lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' } } as SatelliteImage
    const at = cellAt(whole, OMAHA)!
    const [col, row] = [Math.round(at.col), Math.round(at.row)]
    const image = await readImage({ codes: (c, r) => (c === col && r === row ? 2000 : 1000) })
    const here = cellAt(image, OMAHA)!
    expect(image.raw[Math.round(here.row) * image.cols + Math.round(here.col)]).toBe(2001)
    expect(image.raw.filter((code) => code === 2001)).toHaveLength(1)
  })

  it('gives degrees Celsius', async () => {
    expect(valueAt(await readImage({}), 0)).toBeCloseTo(1000 * 0.05 + 90 - 273.15, 6)
  })

  it('gives the reflectance, and tells black from nothing', async () => {
    const image = await readImage({ band: 2, units: '1', scale: 0.0003, offset: 0, codes: (col) => (col % 2 ? 0 : 3000) }, { ...IR, band: 'VISIBLE' })
    expect(image.raw).not.toContain(0)
    expect([valueAt(image, 0), valueAt(image, 1)].sort()).toEqual([expect.closeTo(0, 6), expect.closeTo(0.9, 6)])
  })

  it('leaves out what is missing or marked bad', async () => {
    const image = await readImage({ codes: (_c, row) => (row % 7 === 6 ? -1 : 1000), flags: (_c, row) => [0, 1, 2, 3, 4, -1, 0][row % 7]! })
    const rows = Array.from({ length: 14 }, (_, r) => image.raw[r * image.cols]!)
    expect(rows.filter((code) => code === 1001)).toHaveLength(4)
    expect(rows.filter((code) => code === 0)).toHaveLength(10)
  })

  it('stops at the edge of the sector, and is null outside it', async () => {
    const image = await readImage({}, { ...IR, lat: 48.2, lon: -106.6, radiusKm: 460 })
    expect(image.y0).toBeCloseTo(0.12824 - 0.00007, 9)
    expect(await read(await imageFile(), { ...IR, lat: 21.3, lon: -157.9 })).toBeNull()
    expect(await read(await imageFile(), { ...IR, lat: 13.5, lon: 144.8 })).toBeNull()
  })

  it('refuses a file of another band or another unit', async () => {
    await expect(readImage({ band: 8 })).rejects.toThrow(/band 8/)
    await expect(readImage({ units: '1' })).rejects.toThrow(/unit/)
  })
})

describe('a file of which only a part is here', () => {
  let bytes: Uint8Array
  // Noise, so that the file does not shrink to nothing.
  beforeAll(async () => { bytes = await imageFile({ codes: (col, row) => ((col * 7919 + row * 104729) * 31) % 4096 }) })

  it('asks only for the blocks it needs, and then gives the same picture', async () => {
    const all = blocksOf(bytes)
    const have = new Map([[0, all.get(0)!]])
    for (let round = 0; round < 10; round++) {
      const got = await answer({ job: IR, size: bytes.length, blocks: have })
      if ('value' in got) {
        expect(got.value).toEqual(await read(bytes))
        expect(have.size * BLOCK_BYTES).toBeLessThan(bytes.length / 3)
        return
      }
      expect(got.need.length).toBeGreaterThan(0)
      for (const n of got.need) { expect(have.has(n)).toBe(false); have.set(n, all.get(n)!) }
    }
    throw new Error('Never had enough')
  })

  it('refuses a damaged file instead of showing zeros', async () => {
    const damaged = bytes.slice()
    // Everything but the start, where the descriptions are.
    damaged.fill(7, 60_000, damaged.length - 60_000)
    await expect(read(damaged)).rejects.toThrow()
    await expect(read(new Uint8Array(50_000))).rejects.toThrow()
  })
})

it('uses the size that the made file really has', () => expect(FULL.cols * FULL.rows).toBe(600_000))

describe('flashes', () => {
  const flashes = async (made: Parameters<typeof flashFile>[0]) => (await read(await flashFile(made), { kind: 'flashes' })) as unknown as Flash[]
  it('have a place and the time of their first light', async () => {
    const [flash] = await flashes([{ lat: 41.5, lon: -96.25, seconds: 12.5 }])
    expect(flash).toMatchObject({ lat: 41.5, lon: -96.25 })
    expect(flash!.timeMs).toBeCloseTo(Date.parse('2026-12-24T19:00:12.5Z'), 0)
  })
  it('leaves out those marked bad', async () => {
    const got = await flashes([0, 1, 3, 5, 0].map((flag, i) => ({ lat: i, lon: 0, seconds: i, flag })))
    expect(got.map((f) => f.lat)).toEqual([0, 4])
  })
  it('may be none', async () => expect(await flashes([])).toEqual([]))
})
