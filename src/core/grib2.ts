/**
 * Reads the grid files of MRMS: GRIB edition 2, one message, a grid of latitude
 * and longitude (template 3.0) and the numbers as a PNG image (template 5.41).
 * Layout from the WMO Manual on Codes, part B, and the W3C PNG document.
 *
 * The largest grid has 98 million cells, so the image is never held whole. The
 * caller inflates it piece by piece, and only the wanted window is kept.
 */
import { UNCOVERED, type Grid } from './types'

export interface GribField {
  /** What the numbers are, from the tables of the maker of the file. */
  discipline: number
  category: number
  parameter: number
  timeMs: number
  cols: number
  rows: number
  /** Outer edges of the first cell. Rows run from north to south. West is from -180 to under 180. */
  west: number
  north: number
  stepDeg: number
  /** Value = (reference + packed * 2^binaryScale) / 10^decimalScale. Source: WMO Manual on Codes, GRIB2 regulation 92.9.4, note 4. */
  reference: number
  binaryScale: number
  decimalScale: number
  /** Bits per number. 0 when every cell holds the reference value, and then there is no image. */
  bits: number
  /** The deflated image, in order. Together they are one zlib stream. */
  pieces: Uint8Array[]
}

/** Cells of the source grid. Ends are not included. `join` cells on each side become one. */
export interface CellWindow {
  firstCol: number
  endCol: number
  firstRow: number
  endRow: number
  join: number
}

export interface Cutter {
  /** Takes the next inflated bytes, cut anywhere. Any after the last wanted row are ignored. */
  push(bytes: Uint8Array): void
  done(): boolean
  finish(): Omit<Grid, 'product'>
}

const EARTH_RADIUS_KM = 6371
const NO_BITMAP = 255
const MAX_CODE = 65_535
const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** Bits per number to PNG depth and color type. 24 bits are stored as if red, green and blue. */
const IMAGE_KINDS: Record<number, readonly [depth: number, color: number]> = { 8: [8, 0], 16: [16, 0], 24: [8, 2] }

const wrapLon = (lon: number): number => lon - 360 * Math.floor((lon + 180) / 360)
/** Whole millionths of a degree, so that 230 cells of 0.01 do not add up to 2.3000000000000003. */
const tidy = (deg: number): number => Math.round(deg * 1e6) / 1e6

function bad(what: string): never {
  throw new Error(`GRIB file ${what}`)
}

export function readGrib2(file: Uint8Array): GribField {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  if (file.length < 20 || textAt(file, 0) !== 'GRIB') bad('does not start as one')
  if (file[7] !== 2) bad(`has edition ${file[7]}, not 2`)
  const end = view.getUint32(8) * 2 ** 32 + view.getUint32(12)
  if (end > file.length || end < 20) bad('is cut off')

  const parts = new Map<number, DataView>()
  let at = 16
  while (at + 5 <= end - 4) {
    const length = view.getUint32(at)
    const number = file[at + 4]!
    if (length < 5 || at + length > end - 4) bad('has a section that is cut off')
    if (parts.has(number)) bad('holds more than one grid')
    parts.set(number, new DataView(file.buffer, file.byteOffset + at, length))
    at += length
  }
  if (at !== end - 4 || textAt(file, at) !== '7777') bad('has no proper end')
  const part = (number: number, minLength: number): DataView => {
    const found = parts.get(number)
    if (!found || found.byteLength < minLength) bad(`has no usable section ${number}`)
    return found
  }

  const id = part(1, 21)
  const timeMs = Date.UTC(id.getUint16(12), id.getUint8(14) - 1, ...([15, 16, 17, 18].map((i) => id.getUint8(i)) as [number, number, number, number]))
  const kind = part(4, 11)
  const place = readPlace(part(3, 72))

  const packing = part(5, 21)
  if (packing.getUint16(9) !== 41) bad(`uses packing ${packing.getUint16(9)}, not PNG`)
  if (packing.getUint32(5) !== place.cols * place.rows) bad('does not have a number for every cell')
  if (part(6, 6).getUint8(5) !== NO_BITMAP) bad('has a bitmap, which is not supported')
  const bits = packing.getUint8(19)
  const data = part(7, 5)
  const image = new Uint8Array(data.buffer, data.byteOffset + 5, data.byteLength - 5)

  return {
    discipline: file[6]!, category: kind.getUint8(9), parameter: kind.getUint8(10), timeMs, ...place,
    reference: packing.getFloat32(11), binaryScale: signed16(packing, 15), decimalScale: signed16(packing, 17), bits,
    pieces: bits === 0 ? [] : imagePieces(image, place.cols, place.rows, bits),
  }
}

function readPlace(grid: DataView): Pick<GribField, 'cols' | 'rows' | 'west' | 'north' | 'stepDeg'> {
  if (grid.getUint8(5) !== 0 || grid.getUint16(12) !== 0) bad('is not a grid of latitude and longitude')
  if (grid.getUint8(71) !== 0) bad('does not run from north to south and west to east')
  const [cols, rows] = [grid.getUint32(30), grid.getUint32(34)]
  if (cols === 0 || rows === 0 || cols * rows !== grid.getUint32(6)) bad('has a grid of the wrong size')
  const [basic, parts] = [grid.getUint32(38), grid.getUint32(42)]
  const unit = basic === 0 || basic === 0xffffffff ? 1e-6 : basic / parts
  const [lat, lon, lastLat, lastLon] = [46, 50, 55, 59].map((i) => signed32(grid, i) * unit) as [number, number, number, number]
  const [stepDeg, stepNorth] = [grid.getUint32(63) * unit, grid.getUint32(67) * unit]
  if (!(stepDeg > 0 && stepDeg < 10) || stepNorth !== stepDeg) bad('has cells that are not square')
  // The corners must tell the same story as the size, or the picture would land in the wrong place.
  const width = lastLon - lon - 360 * Math.floor((lastLon - lon) / 360)
  const off = Math.max(Math.abs(lat - (rows - 1) * stepDeg - lastLat), Math.abs((cols - 1) * stepDeg - width))
  if (!(off < stepDeg / 2) || Math.abs(lat) > 90) bad('has corners that do not match its size')
  return { cols, rows, west: tidy(wrapLon(lon - stepDeg / 2)), north: tidy(lat + stepDeg / 2), stepDeg: tidy(stepDeg) }
}

function imagePieces(image: Uint8Array, cols: number, rows: number, bits: number): Uint8Array[] {
  const kind = IMAGE_KINDS[bits]
  if (!kind) bad(`has ${bits} bits per number, which is not supported`)
  if (image.length < 45 || PNG_START.some((byte, i) => image[i] !== byte)) bad('holds no PNG image')
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength)
  const pieces: Uint8Array[] = []
  for (let at = 8; ; ) {
    if (at + 12 > image.length) bad('has an image that is cut off')
    const length = view.getUint32(at)
    const type = textAt(image, at + 4)
    const start = at + 8
    if (start + length + 4 > image.length) bad('has an image that is cut off')
    if (at === 8) {
      const fits = type === 'IHDR' && length === 13 && view.getUint32(start) === cols && view.getUint32(start + 4) === rows
      // The last byte says whether the rows are interlaced.
      if (!fits || image[start + 8] !== kind[0] || image[start + 9] !== kind[1] || image[start + 12] !== 0) bad('has an image that does not fit its grid')
    } else if (type === 'IDAT') pieces.push(image.subarray(start, start + length))
    else if (type === 'IEND') break
    at = start + length + 4
  }
  if (pieces.length === 0) bad('has an empty image')
  return pieces
}

const textAt = (bytes: Uint8Array, at: number): string => String.fromCharCode(...bytes.subarray(at, at + 4))

/** GRIB keeps the sign in the top bit, and the size in the others. */
function signed32(view: DataView, at: number): number {
  const v = view.getUint32(at)
  return v >= 2 ** 31 ? 2 ** 31 - v : v
}
function signed16(view: DataView, at: number): number {
  const v = view.getUint16(at)
  return v >= 0x8000 ? 0x8000 - v : v
}

/** The cells within `radiusKm` of a point, as a box, or null when the grid has none. */
export function windowAround(
  grid: Pick<GribField, 'west' | 'north' | 'stepDeg' | 'cols' | 'rows'>, lat: number, lon: number, radiusKm: number, targetStepDeg: number
): CellWindow | null {
  const { west, north, stepDeg, cols, rows } = grid
  const join = Math.max(1, Math.round(targetStepDeg / stepDeg))
  const arc = radiusKm / EARTH_RADIUS_KM
  const halfHeight = (arc * 180) / Math.PI
  // The widest part of a circle on a sphere, which lies a little toward the pole from its center.
  // Source: J. P. Matuschek, "Finding Points Within a Distance of a Latitude/Longitude Using Bounding Coordinates".
  const ratio = Math.sin(arc) / Math.cos((lat * Math.PI) / 180)
  const halfWidth = ratio < 1 ? (Math.asin(ratio) * 180) / Math.PI : 180
  const width = cols * stepDeg
  let center = lon - west - 360 * Math.floor((lon - west) / 360)
  if (center - halfWidth >= width) center -= 360 // The point is just west of the grid, not far east of it.
  const range = (from: number, to: number, count: number): [number, number] => [
    Math.max(0, Math.floor(from / stepDeg / join) * join),
    Math.min(count, Math.ceil(to / stepDeg / join) * join),
  ]
  const [firstCol, endCol] = range(center - halfWidth, center + halfWidth, cols)
  const [firstRow, endRow] = range(north - lat - halfHeight, north - lat + halfHeight, rows)
  return endCol > firstCol && endRow > firstRow ? { firstCol, endCol, firstRow, endRow, join } : null
}

/**
 * Cuts a window out of the image while it is being inflated. Meant for amounts
 * that start at zero: values of zero and less come out as "nothing there". Cells
 * that hold `uncovered` get code 1, for places that no radar looks at. It must be the
 * smallest value of all, so that anything else wins when cells are joined.
 */
export function createCutter(field: GribField, window: CellWindow, uncovered?: number): Cutter {
  const { firstCol, endCol, firstRow, endRow, join } = window
  const size = field.bits / 8
  const rowBytes = field.cols * size
  // Filters only look left and up, so nothing right of the window is needed.
  const usedBytes = endCol * size
  let above = new Uint8Array(usedBytes)
  let current = new Uint8Array(usedBytes)
  const cols = Math.ceil((endCol - firstCol) / join)
  const rows = Math.ceil((endRow - firstRow) / join)
  const largest = new Uint32Array(cols * rows)
  let row = size === 0 ? endRow : 0
  let filter = -1
  let filled = 0

  return {
    push(bytes) {
      let at = 0
      while (at < bytes.length && row < endRow) {
        if (filter < 0) {
          filter = bytes[at++]!
          if (filter > 4) bad('has an image with an unknown row filter')
          continue
        }
        const take = Math.min(bytes.length - at, rowBytes - filled)
        if (filled < usedBytes) current.set(bytes.subarray(at, at + Math.min(take, usedBytes - filled)), filled)
        at += take
        filled += take
        if (filled < rowBytes) return
        unfilter(filter, current, above, size)
        if (row >= firstRow) keepLargest(current, size, window, largest, Math.floor((row - firstRow) / join) * cols)
        ;[above, current] = [current, above]
        row++
        filter = -1
        filled = 0
      }
    },
    done: () => row >= endRow,
    finish() {
      if (row < endRow) bad('has an image that ends early')
      const stepDeg = tidy(field.stepDeg * join)
      return {
        timeMs: field.timeMs, west: tidy(wrapLon(field.west + firstCol * field.stepDeg)), north: tidy(field.north - firstRow * field.stepDeg),
        stepDeg, cols, rows, ...toCodes(field, largest, uncovered),
      }
    },
  }
}

/** Undoes the filter of one PNG row in place. `above` is the row before it, already undone. */
function unfilter(filter: number, row: Uint8Array, above: Uint8Array, size: number): void {
  const length = row.length
  if (filter === 1) {
    for (let i = size; i < length; i++) row[i]! += row[i - size]!
  } else if (filter === 2) {
    for (let i = 0; i < length; i++) row[i]! += above[i]!
  } else if (filter === 3) {
    for (let i = 0; i < size; i++) row[i]! += above[i]! >> 1
    for (let i = size; i < length; i++) row[i]! += (row[i - size]! + above[i]!) >> 1
  } else if (filter === 4) {
    for (let i = 0; i < size; i++) row[i]! += above[i]!
    for (let i = size; i < length; i++) {
      const left = row[i - size]!
      const up = above[i]!
      const corner = above[i - size]!
      const toLeft = Math.abs(up - corner)
      const toUp = Math.abs(left - corner)
      const toCorner = Math.abs(left + up - 2 * corner)
      row[i]! += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
    }
  }
}

function keepLargest(row: Uint8Array, size: number, { firstCol, endCol, join }: CellWindow, largest: Uint32Array, to: number): void {
  for (let col = firstCol, out = to; col < endCol; out++) {
    let most = largest[out]!
    for (const end = Math.min(col + join, endCol); col < end; col++) {
      const at = col * size
      const packed = size === 1 ? row[at]! : size === 2 ? (row[at]! << 8) | row[at + 1]! : (row[at]! << 16) | (row[at + 1]! << 8) | row[at + 2]!
      if (packed > most) most = packed
    }
    largest[out] = most
  }
}

function toCodes({ reference, binaryScale, decimalScale }: GribField, packed: Uint32Array, uncovered?: number): Pick<Grid, 'scale' | 'offset' | 'raw'> {
  // One code per step of the file. A binary scale can make finer steps, so those get two decimals.
  const scale = 10 ** (binaryScale === 0 ? Math.min(Math.max(decimalScale, 0), 2) : 2)
  const offset = 1
  const [step, unit] = [2 ** binaryScale, scale / 10 ** decimalScale]
  const raw = new Uint16Array(packed.length)
  for (let i = 0; i < packed.length; i++) {
    const value = Math.round((reference + packed[i]! * step) * unit)
    if (value > 0) raw[i] = value + offset
    else if (uncovered !== undefined && value === uncovered * scale) raw[i] = UNCOVERED
    if (value + offset > MAX_CODE) bad('has values that are too large to be real')
  }
  return { scale, offset, raw }
}
