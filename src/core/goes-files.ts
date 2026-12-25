import { Dataset, type File } from 'h5wasm'
import { scanAngles } from './fixed-grid'
import { destination } from './geometry'
import { CHANNELS, type Answer, type Place, type Question } from './goes-job'
import { readBlocks } from './netcdf'
import type { Flash, SatelliteBand, SatelliteImage } from './satellite'

/** The Celsius scale is defined this way: BIPM, The International System of Units, 9th ed. (2019), section 2.3.1. */
const ZERO_CELSIUS_K = 273.15

export const answer = ({ job, size, blocks }: Question): Promise<Answer<SatelliteImage | Flash[] | null>> =>
  readBlocks<SatelliteImage | Flash[] | null>(size, blocks, (file) => (job.kind === 'image' ? readImage(file, job) : readFlashes(file)))

type Codes = Int8Array | Int16Array | Uint8Array | Uint16Array

/** A picture cut out around a place, or null when the place is not in it. */
function readImage(file: File, { band, lat, lon, radiusKm }: { band: SatelliteBand } & Place): SatelliteImage | null {
  const channel = Number(first(table(file, 'band_id').value))
  if (channel !== CHANNELS[band]) throw new Error(`Satellite file holds band ${channel}, not ${CHANNELS[band]}`)
  const [image, quality] = [table(file, 'CMI'), table(file, 'DQF')]
  const units = text(image, 'units')
  if (units !== (band === 'VISIBLE' ? '1' : 'K')) throw new Error(`Satellite file has the unit ${units}`)

  const grid = table(file, 'goes_imager_projection')
  const view: SatelliteImage['view'] = {
    lonDeg: number(grid, 'longitude_of_projection_origin'),
    heightM: number(grid, 'perspective_point_height'),
    equatorM: number(grid, 'semi_major_axis'),
    poleM: number(grid, 'semi_minor_axis'),
    sweep: text(grid, 'sweep_angle_axis') as 'x' | 'y',
  }
  const [allRows, allCols] = image.shape as [number, number]
  const [x, y] = [axis(file, 'x'), axis(file, 'y')]
  const [left, right] = reach(allCols, x, edge('x'))
  const [top, bottom] = reach(allRows, y, edge('y'))
  const [cols, rows] = [right - left, bottom - top]
  if (!(cols > 0 && rows > 0)) return null

  function edge(which: 'x' | 'y'): number[] {
    if (!scanAngles(view, { lat, lon })) return []
    const around = Array.from({ length: 36 }, (_, i) => destination(lat, lon, i * 10, radiusKm))
    return around.flatMap((point) => scanAngles(view, point)?.[which] ?? [])
  }

  const fill = unsigned(image, new Int16Array([number(image, '_FillValue')]))[0]
  // The brightest cloud tops are marked as out of range, yet hold sound values just above the rest (up to 1.18 in files of December 2026).
  const usable = flags(quality, band === 'VISIBLE' ? /^(good|conditionally_usable|out_of_range)_/ : /^(good|conditionally_usable)_/)
  const raw = new Uint16Array(cols * rows)
  // Piece by piece as packed in the file, so that all missing ones are found in one go.
  const [high, wide] = image.metadata.chunks as [number, number]
  let failure: unknown
  for (let r = top - (top % high); r < bottom; r += high) {
    for (let c = left - (left % wide); c < right; c += wide) {
      const [r0, r1, c0, c1] = [Math.max(r, top), Math.min(r + high, bottom), Math.max(c, left), Math.min(c + wide, right)]
      const read = (set: Dataset): Codes | null => {
        try {
          return unsigned(set, set.slice([[r0, r1], [c0, c1]]) as Codes)
        } catch (error) {
          failure ??= error
          return null
        }
      }
      const [codes, marks] = [read(image), read(quality)]
      if (!codes || !marks) continue
      for (let i = 0; i < codes.length; i++) {
        if (codes[i] === fill || !usable.has(marks[i]!)) continue
        const row = r0 + Math.floor(i / (c1 - c0))
        // One is added to each code, because 0 is a real one and has to mean "nothing" here.
        raw[(row - top) * cols + (c0 - left) + (i % (c1 - c0))] = codes[i]! + 1
      }
    }
  }
  if (failure !== undefined) throw failure

  const [step, base] = [number(image, 'scale_factor'), number(image, 'add_offset')]
  return {
    band,
    satellite: String(file.get_attribute('platform_ID', false)).replace(/^G(\d+)$/, 'GOES-$1'),
    startMs: time(String(file.get_attribute('time_coverage_start', false))),
    view, cols, rows,
    x0: x.first + left * x.step, y0: y.first + top * y.step, dx: x.step, dy: y.step,
    scale: 1 / step,
    offset: 1 - (base - (units === 'K' ? ZERO_CELSIUS_K : 0)) / step,
    raw,
  }
}

/** Every good flash in a file, which holds 20 seconds for a whole side of the earth. */
function readFlashes(file: File): Flash[] {
  const time0 = table(file, 'flash_time_offset_of_first_event')
  const quality = table(file, 'flash_quality_flag')
  if (quality.shape![0] === 0) return []
  const [lat, lon] = ['flash_lat', 'flash_lon'].map((name) => table(file, name).value as Float32Array) as [Float32Array, Float32Array]
  const startMs = time(text(time0, 'units').replace('seconds since ', '').replace(' ', 'T') + 'Z')
  const [step, base] = [number(time0, 'scale_factor'), number(time0, 'add_offset')]
  const offsets = unsigned(time0, time0.value as Codes)
  const marks = unsigned(quality, quality.value as Codes)
  const good = flags(quality, /^good_/)
  return Array.from(lat, (_, i) => ({ lat: lat[i]!, lon: lon[i]!, timeMs: startMs + (offsets[i]! * step + base) * 1000 })).filter((_, i) => good.has(marks[i]!))
}

function table(file: File, name: string): Dataset {
  const found = file.get(name)
  if (!(found instanceof Dataset)) throw new Error(`Satellite file has no ${name}`)
  return found
}

const first = (value: unknown): unknown => (ArrayBuffer.isView(value) || Array.isArray(value) ? (value as unknown as ArrayLike<unknown>)[0] : value)
const text = (set: Dataset, name: string) => String(first(set.get_attribute(name, false)))

function number(set: Dataset, name: string): number {
  const value = Number(first(set.get_attribute(name, false)))
  if (!Number.isFinite(value)) throw new Error(`Satellite file has no usable ${name}`)
  return value
}

function time(iso: string): number {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) throw new Error(`Satellite file has no usable time: ${iso}`)
  return ms
}

/** NetCDF files of this kind store numbers without a sign as if they had one, and say so. */
function unsigned(set: Dataset, codes: Codes): Codes {
  if (text(set, '_Unsigned') !== 'true') return codes
  if (codes instanceof Int16Array) return new Uint16Array(codes.buffer, codes.byteOffset, codes.length)
  return codes instanceof Int8Array ? new Uint8Array(codes.buffer, codes.byteOffset, codes.length) : codes
}

/** The quality codes whose names in the file match. */
function flags(quality: Dataset, name: RegExp): Set<number> {
  const names = text(quality, 'flag_meanings').split(' ')
  return new Set(Array.from(quality.get_attribute('flag_values', false) as ArrayLike<number>).filter((_, i) => name.test(names[i] ?? '')))
}

/** Scan angle of the first cell, and the step to the next. */
function axis(file: File, name: 'x' | 'y'): { first: number; step: number } {
  const set = table(file, name)
  const [a, b] = set.slice([[0, 2]]) as Int16Array
  const [scale, offset] = [number(set, 'scale_factor'), number(set, 'add_offset')]
  return { first: a! * scale + offset, step: (b! - a!) * scale }
}

/** From the first cell to one past the last that these angles touch. */
function reach(count: number, { first, step }: { first: number; step: number }, angles: number[]): [number, number] {
  if (angles.length === 0) return [0, 0]
  const cells = angles.map((angle) => (angle - first) / step)
  return [Math.max(0, Math.floor(Math.min(...cells))), Math.min(count, Math.ceil(Math.max(...cells)) + 1)]
}
