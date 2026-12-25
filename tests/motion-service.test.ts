import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Movement } from '../src/core/level3/storms'
import { averageMotion, scanMotion } from '../src/core/products/motion'
import { fetchMovements } from '../src/main/feeds/level3'
import { forgetUnusable } from '../src/main/feeds/unreadable'
import { MotionService, type MotionDeps } from '../src/main/motion-service'

const MIN = 60_000
const SCAN = Date.UTC(2026, 11, 24, 23, 0, 50)
const east: Movement = { fromDeg: 270, knots: 40 }
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }

beforeEach(forgetUnusable)

describe('MotionService', () => {
  function setup(load?: MotionDeps['movements']) {
    const world = { now: SCAN + 60 * MIN, found: { timeMs: SCAN, movements: [east, null] } as Awaited<ReturnType<MotionDeps['movements']>> }
    const asked: [from: number, to: number][] = []
    const service = new MotionService({
      movements: (site, from, to, signal) => { asked.push([from, to]); return load ? load(site, from, to, signal) : Promise.resolve(world.found) },
      nowMs: () => world.now,
    })
    return { world, asked, service }
  }
  const scan = { site: 'KTLX', startMs: SCAN, beforeMs: SCAN - 6 * MIN }

  it('averages the storms of that scan, as for the newest one, and asks once', async () => {
    const { service, asked } = setup()
    const both = await Promise.all([service.at(scan), service.at(scan)])
    expect(both).toEqual([scanMotion([east]), scanMotion([east])])
    expect(both[0]).toMatchObject(averageMotion([east])!)
    expect(await service.at(scan)).toEqual(both[0])
    expect(asked).toHaveLength(1)
  })

  it('gives each storm its own movement beside the average, and none to a storm that has none', async () => {
    const { service, world } = setup()
    const south: Movement = { fromDeg: 180, knots: 20 }
    world.found = { timeMs: SCAN, movements: [east, null, south], ids: ['A1', 'B2', 'C3'] }
    const motion = (await service.at(scan))!
    expect(motion).toMatchObject(averageMotion([east, south])!)
    expect(Object.keys(motion.storms)).toEqual(['A1', 'C3'])
    expect(motion.storms['A1']).toEqual({ fromDeg: 270, ms: 40 * 1852 / 3600 })
    expect(motion.storms['C3']!.fromDeg).toBe(180)
  })

  it('looks back one scan, and 20 minutes at most', async () => {
    const { service, asked } = setup()
    await service.at(scan)
    await service.at({ ...scan, startMs: SCAN + 1, beforeMs: SCAN - 90 * MIN })
    await service.at({ ...scan, startMs: SCAN + 2, beforeMs: null })
    expect(asked).toEqual([[SCAN - 6 * MIN - 2000, SCAN + 2000], [SCAN + 1 - 20 * MIN, SCAN + 2001], [SCAN + 2 - 20 * MIN, SCAN + 2002]])
  })

  it('is null when the radar gave none, and remembers that for an old scan', async () => {
    const { service, world, asked } = setup()
    world.found = null
    for (let i = 0; i < 2; i++) expect(await service.at(scan)).toBeNull()
    expect(asked).toHaveLength(1)
    world.found = { timeMs: SCAN, movements: [null] }
    expect(await service.at({ ...scan, startMs: SCAN + 1 })).toBeNull()
  })

  it('asks again for a recent scan until its own file is there', async () => {
    const { service, world, asked } = setup()
    world.now = SCAN + 4 * MIN
    world.found = { timeMs: SCAN - 6 * MIN, movements: [east] }
    expect(await service.at(scan)).toEqual(scanMotion([east]))
    const south = { fromDeg: 180, knots: 20 }
    world.found = { timeMs: SCAN, movements: [south] }
    for (let i = 0; i < 2; i++) expect(await service.at(scan)).toEqual(scanMotion([south]))
    expect(asked).toHaveLength(2)
  })

  it('passes on trouble and tries again, and stops with the site', async () => {
    let signal: AbortSignal | undefined
    let fail = true
    const { service } = setup(async (_site, _from, _to, s) => {
      if (fail) throw new Error('offline')
      signal = s
      return new Promise((_ok, no) => s.addEventListener('abort', () => no(s.reason)))
    })
    await expect(service.at(scan)).rejects.toThrow('offline')
    fail = false
    const failed = expect(service.at(scan)).rejects.toBeDefined()
    await settle()
    service.stop()
    await failed
    expect(signal!.aborted).toBe(true)
  })

  it('asks for a few scans at a time', async () => {
    let open = 0
    let most = 0
    const { service } = setup(async () => { most = Math.max(most, ++open); await settle(); open--; return null })
    await Promise.all(Array.from({ length: 12 }, (_, i) => service.at({ ...scan, startMs: SCAN - i * 5 * MIN })))
    expect(most).toBe(4)
  })
})

/** A file with one storm, H6, in the layout of the real ones. */
function tracks(): Uint8Array {
  const words = (...n: number[]) => n.flatMap((x) => [(x >> 8) & 255, x & 255])
  const storm = words(15, 6, 100, 200, 0x4836)
  const line = Array.from('  H6     197/ 96   209/ 56     195/ 82   192/ 69   188/ 55   181/ 42    0.6/ 0.5', (c) => c.charCodeAt(0))
  const body = [...words(-1, 1, 0, 16 + storm.length, 1, -1, 0, storm.length), ...storm, 0, ...line, 0]
  const file = new Uint8Array(150 + body.length)
  file.set(body, 150)
  const view = new DataView(file.buffer, 30)
  view.setUint32(8, 120 + body.length)
  view.setInt32(20, 35_333)
  view.setInt32(24, -97_278)
  view.setUint16(30, 58)
  view.setUint32(108, 60)
  return file
}

describe('fetchMovements', () => {
  const key = (time: string) => `TLX_NST_2026_12_24_${time}`
  const before = Date.UTC(2026, 11, 24, 22, 54, 27)
  function bucket(files: Record<string, Uint8Array>) {
    const gets: string[] = []
    const fetch: typeof globalThis.fetch = async (input) => {
      const url = new URL(String(input))
      const prefix = url.searchParams.get('prefix')
      if (prefix !== null) {
        const keys = Object.keys(files).filter((k) => k.startsWith(prefix)).map((k) => `<Key>${k}</Key>`)
        return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.join('')}</ListBucketResult>`)
      }
      gets.push(url.pathname.slice(1))
      const body = files[gets.at(-1)!]!
      return new Response(new Uint8Array(body), { headers: { 'content-length': String(body.length) } })
    }
    return { fetch, gets }
  }

  it('takes the newest file of a span of time, over the hour, and never a later one', async () => {
    const { fetch, gets } = bucket({ [key('22_54_27')]: tracks(), [key('23_00_50')]: tracks(), [key('23_06_46')]: tracks() })
    expect(await fetchMovements('KTLX', SCAN - 8 * MIN, SCAN + 2000, { fetch })).toEqual({ timeMs: SCAN, movements: [{ fromDeg: 209, knots: 56 }], ids: ['H6'] })
    expect((await fetchMovements('KTLX', SCAN - 8 * MIN, SCAN - 1000, { fetch }))?.timeMs).toBe(before)
    expect(await fetchMovements('KTLX', SCAN + 1000, SCAN + 2000, { fetch })).toBeNull()
    expect(gets).toHaveLength(2)
  })

  it('leaves out a damaged file, but passes on a failed download', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { fetch, gets } = bucket({ [key('22_54_27')]: tracks(), [key('23_00_50')]: tracks().slice(0, 160) })
    for (let i = 0; i < 2; i++) expect((await fetchMovements('KTLX', SCAN - 8 * MIN, SCAN, { fetch }))?.timeMs).toBe(before)
    expect(gets.filter((k) => k.endsWith('23_00_50'))).toHaveLength(1)
    warned.mockRestore()
    const down: typeof globalThis.fetch = async (input, init) => (String(input).includes('list-type') ? fetch(input, init) : new Response('', { status: 503 }))
    await expect(fetchMovements('KTLX', SCAN - 8 * MIN, SCAN - MIN, { fetch: down })).rejects.toThrow(/503/)
  })
})
