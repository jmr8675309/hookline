import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answer } from '../src/core/goes-files'
import type { Question } from '../src/core/goes-job'
import type { SatelliteBand } from '../src/core/satellite'
import { fetchFlashes, fetchSatellite, forget, sectorAt } from '../src/main/feeds/goes'
import { inWorkers, type WithReader } from '../src/main/feeds/ranges'
import { UnreadableError } from '../src/main/feeds/unreadable'
import { flashFile, imageFile } from './goes-made'

const OMAHA = { lat: 41.32, lon: -96.37, radiusKm: 230 }
const at = (iso: string) => Date.parse(iso)
/** 2026-12-24 is day 358. */
const imageKey = (time: string, { band = 'C13', id = 'G19', sector = 'C', hour = time.slice(0, 2), made = '2359590' } = {}) =>
  `ABI-L2-CMIP${sector}/2026/358/${hour}/OR_ABI-L2-CMIP${sector}-M6${band}_${id}_s2026358${time}_e2026358${time}_c2026358${made}.nc`
const flashKey = (time: string, end: string) => `GLM-L2-LCFA/2026/358/${time.slice(0, 2)}/OR_GLM-L2-LCFA_G19_s2026358${time}_e2026358${end}_c2026358${end}.nc`

function bucket(files: Record<string, Uint8Array>) {
  const lists: string[] = []
  const ranges: string[] = []
  const agents = new Set<string | null>()
  let bytes = 0
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    agents.add(headers.get('user-agent'))
    const prefix = url.searchParams.get('prefix')
    if (prefix !== null) {
      lists.push(`${url.host.split('.')[0]} ${prefix}`)
      const found = Object.keys(files).filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${found}</ListBucketResult>`)
    }
    const file = files[url.pathname.slice(1)]!
    const [from, to] = /^bytes=(\d+)-(\d+)$/.exec(headers.get('range')!)!.slice(1).map(Number) as [number, number]
    if (file.length === 0) { ranges.push(`${url.pathname.slice(1)} ${from}`); return new Response(null, { status: 416 }) }
    const part = file.slice(from, to + 1)
    ranges.push(`${url.pathname.slice(1)} ${from}`)
    bytes += part.length
    return new Response(part, { status: 206, headers: { 'content-range': `bytes ${from}-${from + part.length - 1}/${file.length}` } })
  }
  return { fetch, lists, ranges, agents, bytes: () => bytes }
}

beforeEach(forget)

describe('sectorAt', () => {
  it.each([
    ['Omaha', 41.32, -96.37, 'G19 C'], ['Miami', 25.6, -80.4, 'G19 C'], ['San Juan', 18.12, -66.08, 'G19 C'], ['Seattle', 48.19, -122.5, 'G18 C'],
    ['Molokai', 21.13, -157.18, 'G18 C'], ['Anchorage', 60.73, -151.35, 'G18 F'], ['Nome', 64.51, -165.3, 'G18 F'],
  ])('%s', (_name, lat, lon, sector) => {
    const found = sectorAt(lat, lon)!
    expect(`${found.satellite.id} ${found.name}`).toBe(sector)
  })
  it('is null where both see the place too much from the side', () => {
    for (const [lat, lon] of [[13.46, 144.81], [36.95, 127.02], [26.3, 127.9]] as const) expect(sectorAt(lat, lon)).toBeNull()
  })
})

describe('fetchSatellite', () => {
  const ask = async (store: ReturnType<typeof bucket>, now: string, more: { atMs?: number; band?: SatelliteBand; lat?: number; lon?: number } = {}) =>
    fetchSatellite({ band: 'IR', ...OMAHA, nowMs: at(now), ...more }, { fetch: store.fetch })

  it('takes the newest picture, and reads only a part of it', async () => {
    const noise = await imageFile({ codes: (col, row) => ((col * 7919 + row * 104729) * 31) % 4096 })
    const store = bucket({ [imageKey('1956173')]: new Uint8Array(1), [imageKey('2001173')]: noise })
    const image = await ask(store, '2026-12-24T20:04:00Z')
    expect(image).toMatchObject({ band: 'IR', satellite: 'GOES-19' })
    expect(store.bytes()).toBeLessThan(noise.length / 2)
    expect(new Set(store.ranges).size).toBe(store.ranges.length)
    expect([...store.agents]).toEqual(['hookline-dev'])
    expect(store.lists).toEqual(['noaa-goes19 ABI-L2-CMIPC/2026/358/19/OR_ABI-L2-CMIPC-M6C13_G19_s', 'noaa-goes19 ABI-L2-CMIPC/2026/358/20/OR_ABI-L2-CMIPC-M6C13_G19_s'])
  })

  it('downloads the same picture only once', async () => {
    const store = bucket({ [imageKey('1901173')]: await imageFile() })
    const one = await ask(store, '2026-12-24T19:04:30Z')
    const count = store.ranges.length
    expect(await ask(store, '2026-12-24T19:05:30Z')).toBe(one)
    expect(store.ranges).toHaveLength(count)
  })

  it('takes the picture nearest to the asked time, before or after', async () => {
    const store = bucket({ [imageKey('1901173')]: await imageFile(), [imageKey('1906173')]: await imageFile(), [imageKey('1911173')]: await imageFile() })
    const keyAt = async (iso: string) => { forget(); store.ranges.length = 0; await ask(store, '2026-12-24T23:00:00Z', { atMs: at(iso) }); return store.ranges[0]?.split('_s2026358')[1]!.slice(0, 7) }
    expect(await keyAt('2026-12-24T19:03:00Z')).toBe('1901173')
    expect(await keyAt('2026-12-24T19:04:30Z')).toBe('1906173')
    expect(await keyAt('2026-12-24T19:25:00Z')).toBe('1911173')
    expect(await keyAt('2026-12-24T19:40:00Z')).toBeUndefined()
  })

  it('takes the later one of two versions of a picture', async () => {
    const store = bucket({ [imageKey('1901173', { made: '1904000' })]: new Uint8Array(1), [imageKey('1901173', { made: '1909000' })]: await imageFile() })
    expect(await ask(store, '2026-12-24T19:10:00Z')).not.toBeNull()
  })

  it('looks in the other day at midnight, and uses the band and satellite that fit', async () => {
    const store = bucket({})
    await ask(store, '2026-12-25T00:05:00Z', { band: 'VISIBLE', lat: 48.19, lon: -122.5 })
    expect(store.lists).toEqual(['noaa-goes18 ABI-L2-CMIPC/2026/358/23/OR_ABI-L2-CMIPC-M6C02_G18_s', 'noaa-goes18 ABI-L2-CMIPC/2026/359/00/OR_ABI-L2-CMIPC-M6C02_G18_s'])
  })

  it('is null without asking anything where no satellite looks', async () => {
    const store = bucket({})
    expect(await ask(store, '2026-12-24T19:04:00Z', { lat: 13.46, lon: 144.81 })).toBeNull()
    expect(store.lists).toEqual([])
  })

  it('asks again when a connection is dropped once, for the listing as for the parts', async () => {
    const store = bucket({ [imageKey('1901173')]: await imageFile() })
    const asked = new Set<string>()
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = `${String(input)} ${new Headers(init?.headers).get('range')}`
      if (!asked.has(request)) { asked.add(request); throw new TypeError('fetch failed') }
      return store.fetch(input, init)
    }
    expect(await fetchSatellite({ band: 'IR', ...OMAHA, nowMs: at('2026-12-24T19:04:00Z') }, { fetch })).toMatchObject({ satellite: 'GOES-19' })
    const down: typeof globalThis.fetch = async () => { throw new TypeError('fetch failed') }
    forget()
    await expect(fetchSatellite({ band: 'IR', ...OMAHA, nowMs: at('2026-12-24T19:04:00Z') }, { fetch: down })).rejects.toThrow('fetch failed')
  })

  it('refuses a part that is cut short', async () => {
    const store = bucket({ [imageKey('1901173')]: await imageFile() })
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const reply = await store.fetch(input, init)
      return reply.status === 206 ? new Response('x', { status: 206, headers: reply.headers }) : reply
    }
    await expect(fetchSatellite({ band: 'IR', ...OMAHA, nowMs: at('2026-12-24T19:04:00Z') }, { fetch })).rejects.toThrow(/early/)
  })
})

describe('fetchFlashes', () => {
  const flash = (lat: number, lon: number, seconds: number) => ({ lat, lon, seconds })
  const times = { fromMs: at('2026-12-24T19:00:05Z'), toMs: at('2026-12-24T19:00:35Z') }

  it('keeps those near the place and in the time, and reads no file twice', async () => {
    const store = bucket({
      [flashKey('1900000', '1900200')]: await flashFile([flash(41, -96, 1), flash(41, -96, 6), flash(30, -96, 7)]),
      [flashKey('1900200', '1900400')]: await flashFile([flash(41.5, -97, 30), flash(41.5, -97, 39)]),
      [flashKey('1901000', '1901200')]: new Uint8Array(1),
    })
    const got = await fetchFlashes({ ...OMAHA, ...times }, { fetch: store.fetch })
    expect(got!.flashes.map((f) => Math.round(f.timeMs / 1000) % 60)).toEqual([6, 30])
    expect(got!.newestMs).toBe(at('2026-12-24T19:00:40Z'))
    expect(store.ranges).toHaveLength(2)
    expect(await fetchFlashes({ ...OMAHA, ...times }, { fetch: store.fetch })).toEqual(got)
    expect(store.ranges).toHaveLength(2)
  })

  it('tells no files from files without lightning', async () => {
    expect(await fetchFlashes({ ...OMAHA, ...times }, { fetch: bucket({}).fetch })).toEqual({ flashes: [], newestMs: null })
    const quiet = bucket({ [flashKey('1900000', '1900200')]: await flashFile([]) })
    expect(await fetchFlashes({ ...OMAHA, ...times }, { fetch: quiet.fetch })).toEqual({ flashes: [], newestMs: at('2026-12-24T19:00:20Z') })
  })

  it('leaves out a file that is damaged or empty, and does not download it again', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const good = await flashFile([flash(41, -96, 6)])
    const cut = good.slice(0, good.length >> 1)
    for (const bad of [cut, new Uint8Array(0)]) {
      forget()
      warned.mockClear()
      const store = bucket({ [flashKey('1900000', '1900200')]: good, [flashKey('1900200', '1900400')]: bad })
      for (let i = 0; i < 2; i++) expect(await fetchFlashes({ ...OMAHA, ...times }, { fetch: store.fetch })).toMatchObject({ flashes: [{ lat: 41, lon: -96 }], newestMs: at('2026-12-24T19:00:20Z') })
      expect(store.ranges.filter((r) => r.includes('s20263581900200'))).toHaveLength(1)
      expect(warned).toHaveBeenCalledTimes(1)
      // Files that all cannot be read must not pass for no lightning.
      const alone = bucket({ [flashKey('1900200', '1900400')]: bad })
      forget()
      for (let i = 0; i < 2; i++) expect(await fetchFlashes({ ...OMAHA, ...times }, { fetch: alone.fetch })).toEqual({ flashes: [], newestMs: null })
    }
    warned.mockRestore()
  })

  it('passes on a failed download and a reader that stopped, and tries that file again', async () => {
    const store = bucket({ [flashKey('1900000', '1900200')]: await flashFile([flash(41, -96, 6)]) })
    const cutShort: typeof globalThis.fetch = async (input, init) => {
      const reply = await store.fetch(input, init)
      return reply.status === 206 ? new Response('x', { status: 206, headers: reply.headers }) : reply
    }
    await expect(fetchFlashes({ ...OMAHA, ...times }, { fetch: cutShort })).rejects.toThrow(/early/)
    const crashed: WithReader = (use) => use(async () => { throw new Error('Reading the satellite file stopped') })
    await expect(fetchFlashes({ ...OMAHA, ...times }, { fetch: store.fetch, reader: crashed })).rejects.toThrow(/stopped/)
    expect((await fetchFlashes({ ...OMAHA, ...times }, { fetch: store.fetch }))!.flashes).toHaveLength(1)
  })

  it('is null, not empty, where the sensor does not look', async () => {
    const store = bucket({})
    for (const [lat, lon] of [[60.73, -151.35], [13.46, 144.81]] as const) expect(await fetchFlashes({ lat, lon, radiusKm: 230, ...times }, { fetch: store.fetch })).toBeNull()
    expect(store.lists).toEqual([])
  })
})

describe('inWorkers', () => {
  class FakeWorker extends EventEmitter {
    stopped = 0
    constructor(private readonly behave: (w: FakeWorker, question: Question) => void) { super() }
    postMessage(question: Question) { this.behave(this, question) }
    terminate() { this.stopped++; return Promise.resolve(0) }
  }
  const question: Question = { job: { kind: 'flashes' }, size: 0, blocks: new Map() }
  function start(behave: (w: FakeWorker, question: Question) => void, count = 1) {
    const made: FakeWorker[] = []
    const run: WithReader = inWorkers(() => { const w = new FakeWorker(behave); made.push(w); return w as unknown as Worker }, count, 20)
    return { made, run }
  }

  it('gives the answer, and stops the worker at the end', async () => {
    const { made, run } = start((w) => queueMicrotask(() => w.emit('message', { value: [] })))
    expect(await run(async (ask) => { await ask(question); return ask(question) })).toEqual({ value: [] })
    expect(made.map((w) => w.stopped)).toEqual([1])
  })

  it('fails when the worker fails, crashes, stops or hangs', async () => {
    const cases: [(w: FakeWorker) => void, RegExp][] = [
      [(w) => w.emit('message', { error: 'bad file' }), /bad file/], [(w) => w.emit('error', new Error('out of memory')), /out of memory/],
      [(w) => w.emit('exit', 1), /stopped/], [() => {}, /too long/],
    ]
    for (const [happen, message] of cases) {
      const { made, run } = start((w) => queueMicrotask(() => happen(w)))
      await expect(run((ask) => ask(question))).rejects.toThrow(message)
      expect(made[0]!.stopped).toBe(1)
    }
  })

  it('tells a file it cannot read from a worker that stopped', async () => {
    const kindOf = (happen: (w: FakeWorker) => void) => start((w) => queueMicrotask(() => happen(w))).run((ask) => ask(question)).catch((e: unknown) => e instanceof UnreadableError)
    expect(await kindOf((w) => w.emit('message', { error: 'bad file' }))).toBe(true)
    expect(await kindOf((w) => w.emit('message', { error: 'Array buffer allocation failed', stopped: true }))).toBe(false)
    expect(await kindOf((w) => w.emit('error', new Error('out of memory')))).toBe(false)
    expect(await kindOf((w) => w.emit('exit', 1))).toBe(false)
    expect(await kindOf(() => {})).toBe(false)
  })

  it('never runs more than allowed, and lets a waiting one be cancelled', async () => {
    const { made, run } = start(() => {})
    const cancel = new AbortController()
    const first = run((ask) => ask(question), cancel.signal)
    const second = run((ask) => ask(question), cancel.signal)
    await Promise.resolve()
    expect(made).toHaveLength(1)
    cancel.abort(new Error('not wanted'))
    await expect(first).rejects.toThrow('not wanted')
    await expect(second).rejects.toThrow('not wanted')
    expect(made).toHaveLength(1)
    const { signal } = new AbortController()
    void run(async () => {}, signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(made).toHaveLength(2)
  })

  it('answers the same as without a worker', async () => {
    const file = await imageFile()
    const store = bucket({ [imageKey('1901173')]: file })
    const run = inWorkers(() => new FakeWorker((w, q) => void answer(q).then((a) => w.emit('message', a))) as unknown as Worker, 2, 5000)
    expect(await fetchSatellite({ band: 'IR', ...OMAHA, nowMs: at('2026-12-24T19:04:00Z') }, { fetch: store.fetch, reader: run })).toMatchObject({ satellite: 'GOES-19' })
  })
})
