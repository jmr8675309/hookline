/** Small made-up files in the layout of the real ones, for tests only. */
import { File, ready, type Dataset } from 'h5wasm'
import { BLOCK_BYTES } from '../src/core/goes-job'

const PATH = '/made.nc'

async function make(fill: (file: File) => void): Promise<Uint8Array> {
  const { FS } = await ready
  const file = new File(PATH, 'w')
  fill(file)
  file.close()
  const bytes = (FS as unknown as { readFile(path: string): Uint8Array }).readFile(PATH).slice()
  return bytes
}

const mark = (set: Dataset, attributes: Record<string, string | number | number[]>, dtype?: string) => {
  for (const [name, value] of Object.entries(attributes)) {
    if (typeof value === 'string') set.create_attribute(name, value)
    else set.create_attribute(name, value, null, name === '_FillValue' ? dtype! : '<d')
  }
}

export const FULL = { cols: 1000, rows: 600 }
export interface MadeImage { codes?: (col: number, row: number) => number; flags?: (col: number, row: number) => number; band?: number; units?: string; scale?: number; offset?: number; platform?: string }

/** The CONUS sector of GOES-East with steps 2.5 times as wide as in the real files. */
export const imageFile = ({ codes = () => 1000, flags = () => 0, band = 13, units = 'K', scale = 0.05, offset = 90, platform = 'G19' }: MadeImage = {}) => make((file) => {
  const { cols, rows } = FULL
  const every = (of: (col: number, row: number) => number) => Array.from({ length: cols * rows }, (_, i) => of(i % cols, Math.floor(i / cols)))
  const chunks = [100, 100]
  const image = file.create_dataset({ name: 'CMI', data: Int16Array.from(every(codes)), shape: [rows, cols], dtype: '<h', chunks, compression: 1 })
  mark(image, { _FillValue: -1, _Unsigned: 'true', scale_factor: scale, add_offset: offset, units }, '<h')
  const quality = file.create_dataset({ name: 'DQF', data: Int8Array.from(every(flags)), shape: [rows, cols], dtype: '<b', chunks, compression: 1 })
  mark(quality, { _FillValue: -1, _Unsigned: 'true', flag_values: [0, 1, 2, 3, 4], flag_meanings: 'good_pixel_qf conditionally_usable_pixel_qf out_of_range_pixel_qf no_value_pixel_qf focal_plane_temperature_threshold_exceeded_qf' }, '<b')
  const step = 0.00014
  const axis = (name: string, length: number, scale_factor: number, add_offset: number) =>
    mark(file.create_dataset({ name, data: Int16Array.from({ length }, (_, i) => i), shape: [length], dtype: '<h' }), { scale_factor, add_offset, units: 'rad' })
  axis('x', cols, step, -0.10136 + step / 2)
  axis('y', rows, -step, 0.12824 - step / 2)
  mark(file.create_dataset({ name: 'goes_imager_projection', data: 0, shape: [], dtype: '<i' }), {
    perspective_point_height: 35786023, semi_major_axis: 6378137, semi_minor_axis: 6356752.31414, longitude_of_projection_origin: -75, sweep_angle_axis: 'x',
  })
  file.create_dataset({ name: 'band_id', data: [band], shape: [1], dtype: '<i' })
  file.create_attribute('platform_ID', platform)
  file.create_attribute('time_coverage_start', '2026-12-24T19:01:17.3Z')
})

export interface MadeFlash { lat: number; lon: number; seconds: number; flag?: number }
export const flashFile = (flashes: MadeFlash[]) => make((file) => {
  const [length, step] = [flashes.length, 0.001]
  const put = (name: string, dtype: '<f' | '<h', data: Float32Array | Int16Array) =>
    file.create_dataset({ name, data, shape: [length], dtype, chunks: [64], maxshape: [null] })
  put('flash_lat', '<f', Float32Array.from(flashes, (f) => f.lat))
  put('flash_lon', '<f', Float32Array.from(flashes, (f) => f.lon))
  mark(put('flash_time_offset_of_first_event', '<h', Int16Array.from(flashes, (f) => Math.round((f.seconds + 5) / step))), {
    scale_factor: step, add_offset: -5, _Unsigned: 'true', units: 'seconds since 2026-12-24 19:00:00.000',
  })
  mark(put('flash_quality_flag', '<h', Int16Array.from(flashes, (f) => f.flag ?? 0)), {
    _Unsigned: 'true', flag_values: [0, 1, 3, 5], flag_meanings: 'good_quality_qf degraded_a_qf degraded_b_qf degraded_c_qf',
  })
})

export const blocksOf = (bytes: Uint8Array) =>
  new Map(Array.from({ length: Math.ceil(bytes.length / BLOCK_BYTES) }, (_, n) => [n, bytes.subarray(n * BLOCK_BYTES, (n + 1) * BLOCK_BYTES)] as const))
