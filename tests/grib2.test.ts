import { deflateSync, inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { createCutter, readGrib2, windowAround, type CellWindow } from '../src/core/grib2'

interface Field {
  cols: number
  rows: number
  /** Packed numbers, not physical values. */
  packed: number[]
  bits?: 0 | 8 | 16 | 24
  /** PNG row filter for each row, repeated. */
  filters?: number[]
  firstLat?: number
  firstLon?: number
  step?: number
  reference?: number
  binary?: number
  decimal?: number
  scanMode?: number
  bitmap?: number
  template?: number
}

const sections = (parts: Uint8Array[]) => {
  const all = Buffer.concat([new Uint8Array(16), ...parts, Buffer.from('7777')])
  all.write('GRIB')
  all[6] = 209
  all[7] = 2
  all.writeUInt32BE(all.length, 12)
  return new Uint8Array(all)
}

function section(number: number, length: number, fill: (at: Buffer) => void): Buffer {
  const bytes = Buffer.alloc(length)
  bytes.writeUInt32BE(length)
  bytes[4] = number
  fill(bytes)
  return bytes
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length)
  head.write(type, 4)
  return Buffer.concat([head, data, Buffer.alloc(4)])
}

/** Row filters as in the PNG document, written here so that the reader is checked against something else. */
function png({ cols, rows, packed, filters = [0] }: Field, bits: number): Buffer {
  const size = bits / 8
  const line = cols * size
  const plain = Buffer.alloc(line * rows)
  packed.forEach((v, i) => plain.writeUIntBE(v, i * size, size))
  const out = Buffer.alloc((line + 1) * rows)
  for (let r = 0; r < rows; r++) {
    const filter = filters[r % filters.length]!
    out[r * (line + 1)] = filter
    for (let i = 0; i < line; i++) {
      const left = i >= size ? plain[r * line + i - size]! : 0
      const up = r > 0 ? plain[(r - 1) * line + i]! : 0
      const corner = r > 0 && i >= size ? plain[(r - 1) * line + i - size]! : 0
      const guess = left + up - corner
      const [a, b, c] = [Math.abs(guess - left), Math.abs(guess - up), Math.abs(guess - corner)]
      const paeth = a <= b && a <= c ? left : b <= c ? up : corner
      out[r * (line + 1) + 1 + i] = plain[r * line + i]! - [0, left, up, (left + up) >> 1, paeth][filter]!
    }
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(cols)
  head.writeUInt32BE(rows, 4)
  head[8] = bits === 16 ? 16 : 8
  head[9] = bits === 24 ? 2 : 0
  const body = deflateSync(out)
  const cut = body.length >> 1
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', head), chunk('IDAT', body.subarray(0, cut)), chunk('IDAT', body.subarray(cut)), chunk('IEND', new Uint8Array()),
  ])
}

/** Same layout as the real files: 0.01 degree cells, first cell centered on firstLat, firstLon. */
function grib(field: Field, id = { category: 3, parameter: 28 }): Uint8Array {
  const { cols, rows, bits = 8, firstLat = 41.995, firstLon = 262.005, step = 0.01 } = field
  const micro = (deg: number) => Math.round(deg * 1e6)
  const signed = (v: number) => (v < 0 ? 0x8000 - v : v)
  return sections([
    section(1, 21, (b) => { b.writeUInt16BE(2024, 12); b.set([5, 28, 20, 0, 39], 14) }),
    section(3, 72, (b) => {
      b.writeUInt32BE(cols * rows, 6)
      b.writeUInt32BE(cols, 30)
      b.writeUInt32BE(rows, 34)
      b.writeUInt32BE(1, 38)
      b.writeUInt32BE(1_000_000, 42)
      b.writeUInt32BE(micro(firstLat), 46)
      b.writeUInt32BE(micro(firstLon), 50)
      b.writeUInt32BE(micro(firstLat - (rows - 1) * step) + 1, 55)
      b.writeUInt32BE(micro(firstLon + (cols - 1) * step) - 1, 59)
      b.writeUInt32BE(micro(step), 63)
      b.writeUInt32BE(micro(step), 67)
      b[71] = field.scanMode ?? 0
    }),
    section(4, 34, (b) => { b[9] = id.category; b[10] = id.parameter }),
    section(5, 21, (b) => {
      b.writeUInt32BE(cols * rows, 5)
      b.writeUInt16BE(field.template ?? 41, 9)
      b.writeFloatBE(field.reference ?? -30, 11)
      b.writeUInt16BE(signed(field.binary ?? 0), 15)
      b.writeUInt16BE(signed(field.decimal ?? 1), 17)
      b[19] = bits
    }),
    section(6, 6, (b) => { b[5] = field.bitmap ?? 255 }),
    (() => {
      const image = bits === 0 ? Buffer.alloc(0) : png(field, bits)
      return section(7, 5 + image.length, (b) => { image.copy(b, 5) })
    })(),
  ])
}

const whole = ({ cols, rows }: Field, join = 1): CellWindow => ({ firstCol: 0, endCol: cols, firstRow: 0, endRow: rows, join })

/** Feeds the image in small pieces that do not line up with rows. */
function cut(file: Uint8Array, window: CellWindow, piece = 7, uncovered?: number) {
  const field = readGrib2(file)
  const cutter = createCutter(field, window, uncovered)
  const bytes = new Uint8Array(inflateSync(Buffer.concat(field.pieces)))
  let fed = 0
  while (!cutter.done() && fed < bytes.length) {
    cutter.push(bytes.subarray(fed, fed + piece))
    fed += piece
  }
  return { ...cutter.finish(), fed: Math.min(fed, bytes.length), size: bytes.length }
}

const random = (count: number, limit: number) => Array.from({ length: count }, (_, i) => (i * 7919 + i * i * 31) % limit)
const values = ({ raw, scale, offset }: { raw: Uint16Array; scale: number; offset: number }) =>
  Array.from(raw, (code) => (code === 0 ? null : (code - offset) / scale))

describe('readGrib2', () => {
  it('reads time, place and packing', () => {
    const f = readGrib2(grib({ cols: 3, rows: 2, packed: [0, 1, 2, 3, 4, 5] }))
    expect(f).toMatchObject({ discipline: 209, category: 3, parameter: 28, cols: 3, rows: 2, timeMs: Date.UTC(2024, 4, 28, 20, 0, 39) })
    expect(f).toMatchObject({ reference: -30, binaryScale: 0, decimalScale: 1, bits: 8 })
    expect(f.west).toBeCloseTo(-98, 9)
    expect(f.north).toBeCloseTo(42, 9)
    expect(f.stepDeg).toBeCloseTo(0.01, 9)
  })

  it('brings every longitude into -180 to 180', () => {
    const west = (firstLon: number) => readGrib2(grib({ cols: 2, rows: 1, packed: [0, 0], firstLon })).west
    expect(west(500.005)).toBeCloseTo(140, 9)
    expect(west(184.005)).toBeCloseTo(-176, 9)
    expect(west(140.005)).toBeCloseTo(140, 9)
  })

  it.each<[string, Partial<Field>]>([
    ['another packing', { template: 3 }],
    ['rows from south to north', { scanMode: 64 }],
    ['a bitmap', { bitmap: 0 }],
  ])('refuses %s', (_name, change) => {
    expect(() => readGrib2(grib({ cols: 2, rows: 1, packed: [0, 0], ...change }))).toThrow(/GRIB/)
  })

  it('refuses damaged files', () => {
    const file = grib({ cols: 4, rows: 4, packed: random(16, 200) })
    expect(() => readGrib2(new Uint8Array(40))).toThrow(/GRIB/)
    for (const length of [0, 10, 60, 150, file.length - 1]) expect(() => readGrib2(file.subarray(0, length))).toThrow(/GRIB/)
    const longSection = file.slice()
    longSection.fill(0xff, 16, 20)
    expect(() => readGrib2(longSection)).toThrow(/GRIB/)
    const otherCorner = file.slice()
    otherCorner[16 + 21 + 56] = 9 // In the latitude of the last cell.
    expect(() => readGrib2(otherCorner)).toThrow(/GRIB/)
  })
})

describe('createCutter', () => {
  it.each([[8, 256], [16, 60_000], [24, 65_000]] as const)('reads %i-bit samples through every row filter', (bits, limit) => {
    const field: Field = { cols: 11, rows: 10, bits, packed: random(110, limit), filters: [4, 3, 2, 1, 0, 1, 4, 3, 4, 2] }
    const expected = field.packed.map((v) => (v > 30 ? (v - 30) / 10 : null))
    expect(values(cut(grib(field), whole(field)))).toEqual(expected)
  })

  it('reads a window, and stops once it has its last row', () => {
    const field: Field = { cols: 20, rows: 30, packed: random(600, 250), filters: [4, 1, 2, 3] }
    const got = cut(grib(field), { firstCol: 5, endCol: 9, firstRow: 3, endRow: 6, join: 1 })
    expect(got).toMatchObject({ cols: 4, rows: 3, west: -97.95, north: 41.97, stepDeg: 0.01 })
    const expected = [3, 4, 5].flatMap((r) => field.packed.slice(r * 20 + 5, r * 20 + 9)).map((v) => (v > 30 ? (v - 30) / 10 : null))
    expect(values(got)).toEqual(expected)
    expect(got.fed).toBeLessThan(got.size / 4)
  })

  it('keeps the largest value when it joins cells', () => {
    const packed = [
      0, 0, 5, 1, 9,
      0, 7, 2, 3, 0,
      1, 0, 0, 0, 0,
      0, 0, 0, 0, 4,
    ]
    const field: Field = { cols: 5, rows: 4, packed, reference: 0, decimal: 0, step: 0.005 }
    const got = cut(grib(field), whole(field, 2))
    expect(got).toMatchObject({ cols: 3, rows: 2, stepDeg: 0.01 })
    expect(values(got)).toEqual([7, 5, 9, 1, null, 4])
  })

  it('leaves zero, negative and missing values empty', () => {
    const field: Field = { cols: 5, rows: 1, packed: [0, 20, 29, 30, 31] }
    expect(Array.from(cut(grib(field), whole(field)).raw)).toEqual([0, 0, 0, 0, 2])
  })

  it('keeps places that no radar covers apart, and lets a value win over nothing and nothing over them', () => {
    // -3 is no radar, -1 is nothing, as in the real files.
    const field: Field = { cols: 6, rows: 1, packed: [0, 0, 0, 20, 0, 45], step: 0.005 }
    expect(Array.from(cut(grib(field), whole(field), 7, -3).raw)).toEqual([1, 1, 1, 0, 1, 16])
    expect(Array.from(cut(grib(field), whole(field, 2), 7, -3).raw)).toEqual([1, 0, 16])
    expect(Array.from(cut(grib(field), whole(field, 2)).raw)).toEqual([0, 0, 16]) // For files without such a mark.
    const coarse: Field = { ...field, packed: [0, 0, 0, 2, 0, 7], reference: -3, decimal: 0 }
    expect(Array.from(cut(grib(coarse), whole(coarse), 7, -3).raw)).toEqual([1, 1, 1, 0, 1, 5])
  })

  it('applies both scale factors', () => {
    const field: Field = { cols: 3, rows: 1, packed: [1, 2, 3], reference: 5, binary: 2, decimal: 1 }
    expect(values(cut(grib(field), whole(field)))).toEqual([0.9, 1.3, 1.7])
    const halves: Field = { ...field, binary: -1, reference: 0, decimal: 0 }
    expect(values(cut(grib(halves), whole(halves)))).toEqual([0.5, 1, 1.5])
  })

  it('reads a field that is the same everywhere and has no image', () => {
    const done = (reference: number) => {
      const field: Field = { cols: 4, rows: 2, bits: 0, packed: [], reference }
      const cutter = createCutter(readGrib2(grib(field)), whole(field))
      expect(cutter.done()).toBe(true)
      return values(cutter.finish())
    }
    expect(done(-3)).toEqual(Array(8).fill(null))
    expect(done(70)).toEqual(Array(8).fill(7))
  })

  it('refuses an image that ends early, an unknown filter and values that do not fit', () => {
    const field: Field = { cols: 4, rows: 4, packed: random(16, 200) }
    const cutter = createCutter(readGrib2(grib(field)), whole(field))
    cutter.push(new Uint8Array(12))
    expect(() => cutter.finish()).toThrow(/GRIB/)
    expect(() => createCutter(readGrib2(grib(field)), whole(field)).push(new Uint8Array(5).fill(5))).toThrow(/GRIB/)
    const huge: Field = { cols: 2, rows: 1, bits: 24, packed: [1, 9_000_000] }
    expect(() => cut(grib(huge), whole(huge))).toThrow(/GRIB/)
  })
})

describe('windowAround', () => {
  const grid = { west: -130, north: 55, stepDeg: 0.005, cols: 14_000, rows: 7000 }
  const edges = (w: CellWindow, g = grid) => ({
    west: g.west + w.firstCol * g.stepDeg, east: g.west + w.endCol * g.stepDeg,
    north: g.north - w.firstRow * g.stepDeg, south: g.north - w.endRow * g.stepDeg,
  })

  it('holds the whole circle, on whole joined cells', () => {
    const w = windowAround(grid, 41.32, -96.37, 230, 0.01)!
    expect(w.join).toBe(2)
    for (const n of [w.firstCol, w.endCol, w.firstRow, w.endRow]) expect(n % 2).toBe(0)
    const e = edges(w)
    // 230 km is 2.0684 degrees of latitude, and 2.7556 of longitude at this latitude.
    expect(e.north - 41.32).toBeGreaterThanOrEqual(2.0684)
    expect(e.north - 41.32).toBeLessThan(2.0884)
    expect(-96.37 - e.west).toBeGreaterThanOrEqual(2.7556)
    expect(-96.37 - e.west).toBeLessThan(2.7756)
    expect(e.east + 96.37).toBeGreaterThanOrEqual(2.7556)
  })

  it('stops at the edges of the grid', () => {
    expect(windowAround(grid, 54.9, -129.9, 100, 0.01)).toMatchObject({ firstCol: 0, firstRow: 0 })
    expect(windowAround(grid, 20.1, -60.1, 100, 0.01)).toMatchObject({ endCol: 14_000, endRow: 7000 })
  })

  it('finds the part inside when the radar itself is outside', () => {
    expect(windowAround(grid, 40, -130.5, 100, 0.01)).toMatchObject({ firstCol: 0 })
    expect(windowAround(grid, 40, -59.5, 100, 0.01)).toMatchObject({ endCol: 14_000 })
  })

  it('is null away from the grid', () => {
    for (const [lat, lon] of [[40, -140], [40, -50], [60, -100], [10, -100], [35, 127]] as const) {
      expect(windowAround(grid, lat, lon, 230, 0.01)).toBeNull()
    }
  })

  it('works across the 180 degree line', () => {
    const wide = { west: 170, north: 10, stepDeg: 0.01, cols: 2000, rows: 1000 }
    const w = windowAround(wide, 5, -175, 100, 0.01)!
    expect((w.firstCol + w.endCol) / 2).toBeCloseTo(1500, -1)
  })
})
