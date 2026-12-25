import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { deflateSync, gzipSync } from 'node:zlib'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Grid, GridProduct } from '../src/core/types'
import { DecoderStoppedError } from '../src/main/decode-pool'
import { fetchGrid, inWorker, regionAt, unpackGrid, type GridJob } from '../src/main/feeds/mrms'
import { UnreadableError, forgetUnusable } from '../src/main/feeds/unreadable'

const OMAHA = { lat: 41.32, lon: -96.37, radiusKm: 230 }
const at = (iso: string) => Date.parse(iso)
const keyOf = (stamp: string, folder = 'MESH_00.50', region = 'CONUS') =>
  `${region}/${folder}/${stamp.slice(0, 8)}/MRMS_${folder}_${stamp}.grib2.gz`

const GRID: Grid = { product: 'MESH', timeMs: 0, west: 0, north: 0, stepDeg: 0.01, cols: 1, rows: 1, scale: 10, offset: 1, raw: new Uint16Array(1) }

/** A bucket that holds these keys. Every file is one byte. */
function bucket(keys: string[]) {
  const lists: string[] = []
  const files: string[] = []
  const agents = new Set<string | null>()
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    agents.add(new Headers(init?.headers).get('user-agent'))
    if (!url.searchParams.has('list-type')) {
      files.push(url.pathname.slice(1))
      return new Response('x', { headers: { 'content-length': '1' } })
    }
    const prefix = url.searchParams.get('prefix')!
    lists.push(prefix)
    const found = keys.filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${found}</ListBucketResult>`)
  }
  return { fetch, lists, files, agents }
}

async function ask(keys: string[], now: string, more: { product?: GridProduct; atMs?: number; lat?: number; lon?: number } = {}) {
  const jobs: GridJob[] = []
  const store = bucket(keys)
  const result = await fetchGrid(
    { product: 'MESH', ...OMAHA, nowMs: at(now), ...more },
    { fetch: store.fetch, unpack: async (job) => { jobs.push(job); return GRID } }
  )
  return { key: result?.key ?? null, result, jobs, ...store }
}

beforeEach(forgetUnusable)

describe('fetchGrid', () => {
  it('takes the newest file of this hour, with one listing', async () => {
    const newest = keyOf('20240528-200240')
    const got = await ask([keyOf('20240528-200039'), newest, keyOf('20240528-195840')], '2024-05-28T20:03:30Z')
    expect(got.key).toBe(newest)
    expect(got.lists).toEqual(['CONUS/MESH_00.50/20240528/MRMS_MESH_00.50_20240528-20'])
    expect(got.files).toEqual([newest])
    expect([...got.agents]).toEqual(['hookline-dev'])
    expect(got.jobs).toEqual([{ product: 'MESH', ...OMAHA, file: new Uint8Array([120]) }])
    expect(got.result!.grid).toBe(GRID)
  })

  it('does not load a file again that the last answer came from', async () => {
    const store = bucket([keyOf('20240528-200240')])
    const request = { product: 'MESH' as const, ...OMAHA, nowMs: at('2024-05-28T20:03:30Z') }
    const held = { grid: GRID, key: keyOf('20240528-200240') }
    expect(await fetchGrid(request, { fetch: store.fetch, held })).toBe(held)
    expect(store.files).toEqual([])
  })

  it('looks at the hour before, also across midnight', async () => {
    const late = keyOf('20240506-235840')
    const got = await ask([late], '2024-05-07T00:00:20Z')
    expect(got.key).toBe(late)
    expect(got.lists.map((p) => p.slice(-11))).toEqual(['20240507-00', '20240506-23'])
  })

  it('takes the newest at or before the asked time, never one after it', async () => {
    const keys = ['20240528-200000', '20240528-200200', '20240528-200400'].map((s) => keyOf(s, 'MESH_Max_60min_00.50'))
    const keyAt = (atMs: number) => ask(keys, '2024-05-29T12:00:00Z', { product: 'MESHMAX', atMs }).then((r) => r.key)
    expect(await keyAt(at('2024-05-28T20:03:59Z'))).toBe(keys[1])
    expect(await keyAt(at('2024-05-28T20:02:00Z'))).toBe(keys[1])
    expect(await keyAt(at('2024-05-28T19:59:00Z'))).toBeNull()
  })

  it('refuses a file more than 20 minutes old, and does not list hours that cannot help', async () => {
    const got = await ask([keyOf('20240528-200000')], '2024-05-28T20:20:01Z')
    expect(got.key).toBeNull()
    expect(got.lists).toHaveLength(1)
    expect((await ask([keyOf('20240528-200000')], '2024-05-28T20:20:00Z')).key).toBe(keyOf('20240528-200000'))
  })

  it('ignores other names', async () => {
    const got = await ask([`${keyOf('20240528-200000')}.tmp`, keyOf('20240528-209900')], '2024-05-28T20:10:00Z')
    expect(got.key).toBeNull()
  })

  it('uses the region of the radar', async () => {
    const guam = { lat: 13.4559, lon: 144.8111 }
    const key = keyOf('20240528-200000', 'RotationTrack60min_00.50', 'GUAM')
    expect((await ask([key], '2024-05-28T20:01:00Z', { product: 'ROTATION', ...guam })).key).toBe(key)
  })

  it('asks for nothing where there is no grid', async () => {
    const korea = await ask([], '2024-05-28T20:01:00Z', { lat: 36.95, lon: 127.02 })
    const alaska = await ask([], '2024-05-28T20:01:00Z', { product: 'ROTATION', lat: 61.15, lon: -149.8 })
    for (const got of [korea, alaska]) expect(got).toMatchObject({ result: null, lists: [], files: [] })
  })

  it('refuses a download that stops early', async () => {
    const store = bucket([keyOf('20240528-200000')])
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const reply = await store.fetch(input, init)
      return reply.headers.has('content-length') ? new Response('x', { headers: { 'content-length': '9' } }) : reply
    }
    await expect(fetchGrid({ product: 'MESH', ...OMAHA, nowMs: at('2024-05-28T20:01:00Z') }, { fetch })).rejects.toThrow(/early/)
  })
})

describe('a damaged grid', () => {
  const [older, newest] = [keyOf('20240528-200000'), keyOf('20240528-200200')]
  const request = { product: 'MESH' as const, ...OMAHA, nowMs: at('2024-05-28T20:03:00Z') }

  it('gives way to the one before, and is not downloaded again', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = bucket([older, newest])
    const unpack = async (job: GridJob) => { if (store.files.at(-1) === newest) throw new UnreadableError('cut off'); return job && GRID }
    for (let i = 0; i < 2; i++) expect((await fetchGrid(request, { fetch: store.fetch, unpack }))?.key).toBe(older)
    expect(store.files).toEqual([newest, older, older])
    expect(await fetchGrid(request, { fetch: bucket([newest]).fetch, unpack })).toBeNull()
    expect(warned).toHaveBeenCalledTimes(1)
    warned.mockRestore()
  })

  it('is also one that is empty, or that the reader here cannot read', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = bucket([newest])
    const empty: typeof globalThis.fetch = async (input, init) => {
      const reply = await store.fetch(input, init)
      return reply.headers.has('content-length') ? new Response('', { headers: { 'content-length': '0' } }) : reply
    }
    expect(await fetchGrid(request, { fetch: empty })).toBeNull()
    forgetUnusable()
    expect(await fetchGrid(request, { fetch: store.fetch })).toBeNull() // One byte is no zipped file.
    warned.mockRestore()
  })

  it('is not one whose download failed or whose reader stopped', async () => {
    const store = bucket([older, newest])
    const down: typeof globalThis.fetch = async (input, init) => (String(input).includes('list-type') ? store.fetch(input, init) : new Response('', { status: 503 }))
    await expect(fetchGrid(request, { fetch: down })).rejects.toThrow(/503/)
    for (const error of [new DecoderStoppedError('crashed'), new Error('Unpacking the grid took too long')]) {
      await expect(fetchGrid(request, { fetch: store.fetch, unpack: async () => { throw error } })).rejects.toBe(error)
    }
    expect((await fetchGrid(request, { fetch: store.fetch, unpack: async () => GRID }))?.key).toBe(newest)
  })
})

describe('regionAt', () => {
  it.each([
    ['Omaha', 41.32, -96.37, 'CONUS'], ['Key West', 24.6, -81.7, 'CONUS'], ['San Juan', 18.12, -66.08, 'CARIB'],
    ['Molokai', 21.13, -157.18, 'HAWAII'], ['Guam', 13.46, 144.81, 'GUAM'], ['Nome', 64.51, -165.3, 'ALASKA'], ['Seattle', 48.19, -122.5, 'CONUS'],
  ])('%s', (_name, lat, lon, region) => expect(regionAt(lat, lon, 230)).toBe(region))
  it('is null far from all of them', () => {
    for (const [lat, lon] of [[36.95, 127.02], [26.3, 127.9], [38.73, -27.32]] as const) expect(regionAt(lat, lon, 230)).toBeNull()
  })
})

/** A small file in the layout of the real ones: 100 x 100 cells around 41.5, -97.5. */
function gridFile({ parameter = 28, bits = 8, reference = -30, decimal = 1 } = {}): Uint8Array {
  const [cols, rows] = [100, 100]
  const lines = Buffer.alloc((cols + 1) * rows)
  lines[(cols + 1) * 40 + 1 + 60] = 230 // 20.0 mm at 41.595, -97.395.
  const u32 = (...v: number[]) => { const b = Buffer.alloc(4 * v.length); v.forEach((n, i) => b.writeUInt32BE(n, 4 * i)); return b }
  const chunk = (type: string, data: Buffer) => Buffer.concat([u32(data.length), Buffer.from(type), data, u32(0)])
  const image = bits === 0 ? Buffer.alloc(0) : Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', Buffer.concat([u32(cols, rows), Buffer.from([8, 0, 0, 0, 0])])), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0)),
  ])
  const section = (n: number, body: Buffer) => Buffer.concat([u32(body.length + 5), Buffer.from([n]), body])
  const real = Buffer.alloc(4)
  real.writeFloatBE(reference)
  const body = Buffer.concat([
    section(1, Buffer.from([0, 161, 0, 0, 255, 255, 0, 0x07, 0xe8, 5, 28, 20, 0, 39, 0, 0])),
    section(3, Buffer.concat([
      Buffer.from([0]), u32(cols * rows), Buffer.alloc(4), Buffer.alloc(16), u32(cols, rows, 1, 1_000_000, 41_995_000, 262_005_000),
      Buffer.from([48]), u32(41_005_000, 262_995_000, 10_000, 10_000), Buffer.from([0]),
    ])),
    section(4, Buffer.from([0, 0, 0, 0, 3, parameter, ...Array(23).fill(0)])),
    section(5, Buffer.concat([u32(cols * rows), Buffer.from([0, 41]), real, Buffer.from([0, 0, 0, decimal, bits, 0])])),
    section(6, Buffer.from([255])),
    section(7, image),
  ])
  return new Uint8Array(gzipSync(Buffer.concat([Buffer.from('GRIB\0\0'), Buffer.from([209, 2]), u32(0, body.length + 20), body, Buffer.from('7777')])))
}

describe('unpackGrid', () => {
  const near = { lat: 41.5, lon: -97.5, radiusKm: 20 }

  it('puts the hail where it fell', async () => {
    const grid = (await unpackGrid({ product: 'MESH', file: gridFile(), ...near }))!
    expect(grid).toMatchObject({ product: 'MESH', timeMs: at('2024-05-28T20:00:39Z'), stepDeg: 0.01 })
    const cell = grid.raw.findIndex((code) => code > 1)
    expect(grid.north - (Math.floor(cell / grid.cols) + 0.5) * grid.stepDeg).toBeCloseTo(41.595, 6)
    expect(grid.west + ((cell % grid.cols) + 0.5) * grid.stepDeg).toBeCloseTo(-97.395, 6)
    expect((grid.raw[cell]! - grid.offset) / grid.scale).toBe(20)
    expect(grid.raw.filter((code) => code > 1)).toHaveLength(1)
  })

  it('is null when the circle lies outside the grid', async () => {
    expect(await unpackGrid({ product: 'MESH', file: gridFile(), ...near, lon: -90 })).toBeNull()
  })

  it('refuses a file of another product, or one that is not a grid', async () => {
    await expect(unpackGrid({ product: 'ROTATION', file: gridFile(), ...near })).rejects.toThrow(/not ROTATION/)
    await expect(unpackGrid({ product: 'MESH', file: new Uint8Array(gzipSync(Buffer.from('hello'))), ...near })).rejects.toThrow(/GRIB/)
    await expect(unpackGrid({ product: 'MESH', file: new Uint8Array(5), ...near })).rejects.toThrow()
  })

  it('tells an empty grid from one whose numbers were lost', async () => {
    const quiet = await unpackGrid({ product: 'MESH', file: gridFile({ bits: 0, reference: -3, decimal: 0 }), ...near })
    expect(quiet!.raw.every((code) => code === 1)).toBe(true) // No radar covers it, which is not the same as no hail.
    const clear = await unpackGrid({ product: 'MESH', file: gridFile({ bits: 0, reference: -1, decimal: 0 }), ...near })
    expect(clear!.raw.every((code) => code === 0)).toBe(true)
    const calm = await unpackGrid({ product: 'ROTATION', file: gridFile({ parameter: 3, bits: 0, reference: 0, decimal: 0 }), ...near })
    expect(calm!.raw.every((code) => code === 0)).toBe(true) // These files do not say where no radar looks.
    // Old files for the islands hold one odd number and no image.
    expect(await unpackGrid({ product: 'ROTATION', file: gridFile({ parameter: 3, bits: 0, reference: -0.039, decimal: 0 }), ...near })).toBeNull()
  })
})

class FakeWorker extends EventEmitter {
  stopped = 0
  sent: unknown[] = []
  postMessage(message: unknown): void { this.sent.push(message) }
  terminate(): Promise<number> { this.stopped++; return Promise.resolve(0) }
}

describe('inWorker', () => {
  const job: GridJob = { product: 'MESH', ...OMAHA, file: new Uint8Array([1]) }
  const start = (limitMs?: number, signal?: AbortSignal) => {
    const worker = new FakeWorker()
    return { worker, result: inWorker(() => worker as unknown as Worker, limitMs)(job, signal) }
  }

  it('hands over the job and stops the worker after its answer', async () => {
    const { worker, result } = start()
    expect(worker.sent).toEqual([{ job }])
    worker.emit('message', { value: GRID })
    expect(await result).toBe(GRID)
    expect(worker.stopped).toBe(1)
  })

  it('reports an error, a crash, a stop and a worker that hangs', async () => {
    const cases: [(w: FakeWorker) => void, RegExp][] = [
      [(w) => w.emit('message', { error: 'GRIB file is cut off' }), /cut off/],
      [(w) => w.emit('error', new Error('out of memory')), /out of memory/],
      [(w) => w.emit('exit', 1), /stopped/],
      [() => {}, /too long/],
    ]
    for (const [happen, message] of cases) {
      const { worker, result } = start(20)
      happen(worker)
      await expect(result).rejects.toThrow(message)
      expect(worker.stopped).toBe(1)
    }
  })

  it('tells a file it cannot read from a worker that stopped', async () => {
    const kindOf = async (happen: (w: FakeWorker) => void) => { const { worker, result } = start(20); happen(worker); return result.catch((e: unknown) => e instanceof UnreadableError) }
    expect(await kindOf((w) => w.emit('message', { error: 'GRIB file is cut off' }))).toBe(true)
    expect(await kindOf((w) => w.emit('message', { error: 'Array buffer allocation failed', stopped: true }))).toBe(false)
    expect(await kindOf((w) => w.emit('error', new Error('out of memory')))).toBe(false)
    expect(await kindOf(() => {})).toBe(false)
  })

  it('stops when the result is no longer wanted', async () => {
    const cancel = new AbortController()
    const { worker, result } = start(undefined, cancel.signal)
    cancel.abort(new Error('not wanted'))
    await expect(result).rejects.toThrow('not wanted')
    expect(worker.stopped).toBe(1)
  })
})
