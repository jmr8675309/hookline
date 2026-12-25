import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DecoderStoppedError } from '../src/main/decode-pool'
import { fetchOfficial } from '../src/main/feeds/official'
import { forgetUnusable } from '../src/main/feeds/unreadable'

const BUCKET = 'https://unidata-nexrad-level3.s3.amazonaws.com/'
const at = (time: string) => Date.parse(`2026-12-24T${time}Z`)
const CODES: Record<string, number> = { K: 163, H: 165, G: 154, HHC: 177, EET: 135, DVL: 134, DPR: 176, DAA: 170, DTA: 172 }

/** A file with one beam of two gates. `endS` and `repeat` as the radar writes them. */
function product(key: string, { endS = 0, repeat = false, tenths = 5 } = {}): Uint8Array<ArrayBuffer> {
  const [, code, year, month, day, hour, minute, second] = key.split('_') as string[]
  const time = Date.UTC(+year!, +month! - 1, +day!, +hour!, +minute!, +second!)
  const file = new Uint8Array(30 + 120 + 40)
  file.set(Buffer.from(`SDUS82 KJAX 242300\r\r\n${code}JAX\r\r\n`, 'latin1'))
  const view = new DataView(file.buffer, 30)
  const set = (halfword: number, value: number) => view.setUint16(2 * (halfword - 1), value & 0xffff)
  view.setUint32(8, 160)
  set(16, CODES[code!] ?? CODES[code!.at(-1)!]!)
  set(21, Math.floor(time / 86_400_000) + 1)
  view.setUint32(42, (time % 86_400_000) / 1000)
  for (const [halfword, value] of [[29, 1], [30, tenths], [31, 16800], [33, 16940], [36, 243], [37, 2], [50, (endS << 5) | (repeat ? 2 : 0)]] as const) set(halfword, value)
  if (code === 'EET') [127, 1, 2, 128].forEach((value, i) => set(31 + i, value))
  view.setUint32(108, 60)
  ;[16, 0, 2, 0, 0, 999, 1, 2, 0, 10, 0x3f0a].forEach((value, i) => view.setUint16(136 + 2 * i, value))
  return file
}

type Files = Record<string, Parameters<typeof product>[1]>

/** A bucket with these files, that writes down what was asked. */
function bucket(files: Files, damaged: Record<string, Uint8Array<ArrayBuffer>> = {}) {
  const [lists, gets]: [string[], string[]] = [[], []]
  const fetch: typeof globalThis.fetch = async (input) => {
    const url = new URL(String(input))
    expect(url.href.startsWith(BUCKET)).toBe(true)
    const prefix = url.searchParams.get('prefix')
    if (prefix !== null) {
      lists.push(prefix)
      const keys = Object.keys(files).filter((key) => key.startsWith(prefix)).map((key) => `<Contents><Key>${key}</Key></Contents>`)
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.join('')}</ListBucketResult>`)
    }
    const key = url.pathname.slice(1)
    gets.push(key)
    const body = damaged[key] ?? product(key, files[key])
    return new Response(body, { headers: { 'content-length': String(body.length) } })
  }
  return { fetch, lists, gets }
}

/** Two scans of KJAX on 2026-12-24, each with two repeats of the lowest tilt. */
const JAX: Files = {
  JAX_N0K_2026_12_24_23_00_50: { endS: 39 }, JAX_N0K_2026_12_24_23_02_49: { endS: 157, repeat: true }, JAX_N0K_2026_12_24_23_04_52: { endS: 280, repeat: true },
  JAX_N0K_2026_12_24_23_06_46: { endS: 39 }, JAX_N0K_2026_12_24_23_08_45: { endS: 158, repeat: true }, JAX_N0K_2026_12_24_23_10_48: { endS: 281, repeat: true },
  JAX_NAK_2026_12_24_23_00_50: { endS: 79, tenths: 9 }, JAX_NAK_2026_12_24_23_06_46: { endS: 79, tenths: 9 },
}
const HHC: Files = { JAX_HHC_2026_12_24_23_00_50: {}, JAX_HHC_2026_12_24_23_06_46: {} }
const kdp = (scanMs: number, elevationDeg = 0.483) => ({ site: 'KJAX', scanMs, product: 'KDP' as const, elevationDeg })

beforeEach(forgetUnusable)

describe('fetchOfficial', () => {
  it('takes the newest repeat of a low tilt, and nothing from the next scan', async () => {
    const { fetch, gets } = bucket({ ...JAX, ...HHC })
    const found = await fetchOfficial(kdp(at('23:00:50.112')), { fetch })
    expect(found?.key).toBe('JAX_N0K_2026_12_24_23_04_52')
    expect(found?.sweep.startMs).toBe(at('23:04:52'))
    expect(gets).toHaveLength(1) // the next scan's start is known from its other files
  })

  it('finds the same file while the next scan is still running', async () => {
    const { fetch } = bucket(JAX) // no whole-scan file yet, so only the headers can tell
    expect((await fetchOfficial(kdp(at('23:00:50')), { fetch }))?.key).toBe('JAX_N0K_2026_12_24_23_04_52')
  })

  it('falls back to the scan before, but not further than 20 minutes', async () => {
    const { fetch } = bucket(JAX)
    expect((await fetchOfficial(kdp(at('23:12:44')), { fetch }))?.key).toBe('JAX_N0K_2026_12_24_23_10_48')
    expect(await fetchOfficial(kdp(at('23:31:00')), { fetch })).toBeNull()
  })

  it('picks the letter of the tilt', async () => {
    const asked = async (elevationDeg: number) => {
      const { fetch, lists } = bucket({})
      expect(await fetchOfficial(kdp(at('23:30:00'), elevationDeg), { fetch })).toBeNull()
      return lists.find((prefix) => !prefix.includes('HHC'))?.slice(4, 7) ?? null
    }
    // Angles the radars are told to scan, seen on 2026-12-24, and the letters of their files.
    const pairs = { X: [-0.176], Y: [0, 0.176], Z: [0.308, 0.396], 0: [0.483], A: [0.879], 1: [1.274, 1.45], B: [1.802], 2: [2.417], 3: [3.076, 3.35] }
    for (const [letter, angles] of Object.entries(pairs)) for (const angle of angles) expect(await asked(angle), `${angle}`).toBe(`N${letter}K`)
    for (const angle of [3.999, 19.512, -0.6]) expect(await asked(angle)).toBeNull()
  })

  it('takes a whole-scan product by its exact time, else the one before', async () => {
    const files: Files = { JAX_EET_2026_12_24_23_54_27: {}, JAX_EET_2026_12_25_00_00_25: {} }
    const ask = (scanMs: number) => {
      const { fetch, lists } = bucket(files)
      return fetchOfficial({ site: 'KJAX', scanMs, product: 'TOPS', elevationDeg: 0.483 }, { fetch }).then((found) => ({ found, lists }))
    }
    const next = Date.UTC(2026, 11, 25, 0, 0, 25)
    expect((await ask(next + 400)).found).toMatchObject({ key: 'JAX_EET_2026_12_25_00_00_25', sweep: { moment: 'TOPS', startMs: next } })
    const before = await ask(next - 10_000) // across midnight
    expect(before.found?.key).toBe('JAX_EET_2026_12_24_23_54_27')
    expect(before.lists.sort()).toEqual(['JAX_EET_2026_12_24_23', 'JAX_EET_2026_12_25_00'])
  })

  it('uses the whole-scan precipitation type, or that of the tilt without it', async () => {
    const ask = (files: Files) => fetchOfficial({ site: 'KJAX', scanMs: at('23:00:50'), product: 'CLASS', elevationDeg: 0.483 }, { fetch: bucket(files).fetch })
    const tilt: Files = { JAX_N0H_2026_12_24_23_00_50: { endS: 39 } }
    expect((await ask({ ...HHC, ...tilt }))?.key).toBe('JAX_HHC_2026_12_24_23_00_50')
    expect((await ask(tilt))?.key).toBe('JAX_N0H_2026_12_24_23_00_50')
  })

  it('does not load a file again that the last answer came from', async () => {
    const { fetch, gets } = bucket({ ...JAX, ...HHC })
    for (const request of [kdp(at('23:00:50')), { site: 'KJAX', scanMs: at('23:00:50'), product: 'CLASS' as const, elevationDeg: 0.483 }]) {
      gets.length = 0
      const held = (await fetchOfficial(request, { fetch }))!
      expect(await fetchOfficial(request, { fetch, held })).toBe(held)
      expect(gets).toHaveLength(1)
      expect((await fetchOfficial(request, { fetch, held: { ...held, key: 'JAX_N0K_2026_12_24_22_55_00' } }))!.key).toBe(held.key)
      expect(gets).toHaveLength(2)
    }
  })

  it('asks nothing for airport radars, but knows that TJUA is not one', async () => {
    const { fetch, lists } = bucket({})
    expect(await fetchOfficial({ ...kdp(at('23:00:50')), site: 'TMCO' }, { fetch })).toBeNull()
    expect(lists).toHaveLength(0)
    await fetchOfficial({ ...kdp(at('23:00:50')), site: 'TJUA' }, { fetch })
    expect(lists[0]).toMatch(/^JUA_/)
    await expect(fetchOfficial({ ...kdp(at('23:00:50')), site: 'jax' }, { fetch })).rejects.toThrow(/site/)
  })

  it('takes the file before one that is damaged or empty, and does not download that again', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const files: Files = { JAX_EET_2026_12_24_22_54_27: {}, JAX_EET_2026_12_24_23_00_50: {} }
    const tops = { site: 'KJAX', scanMs: at('23:00:50'), product: 'TOPS' as const, elevationDeg: 0.483 }
    for (const bad of [new Uint8Array(5000), new Uint8Array(0)]) {
      forgetUnusable()
      const { fetch, gets } = bucket(files, { JAX_EET_2026_12_24_23_00_50: bad })
      for (let i = 0; i < 2; i++) expect((await fetchOfficial(tops, { fetch }))?.key).toBe('JAX_EET_2026_12_24_22_54_27')
      expect(gets.filter((key) => key.endsWith('23_00_50'))).toHaveLength(1)
      const alone = bucket({ JAX_EET_2026_12_24_23_00_50: {} }, { JAX_EET_2026_12_24_23_00_50: bad })
      expect(await fetchOfficial(tops, { fetch: alone.fetch })).toBeNull()
    }
    const repeats = bucket({ ...JAX, ...HHC }, { JAX_N0K_2026_12_24_23_04_52: new Uint8Array(9) })
    expect((await fetchOfficial(kdp(at('23:00:50')), { fetch: repeats.fetch }))?.key).toBe('JAX_N0K_2026_12_24_23_02_49')
    warned.mockRestore()
  })

  it('does not blame the file when the decoder stopped or nobody waits', async () => {
    const { fetch, gets } = bucket(HHC)
    const type = { site: 'KJAX', scanMs: at('23:00:50'), product: 'CLASS' as const, elevationDeg: 0.483 }
    await expect(fetchOfficial(type, { fetch, decode: async () => { throw new DecoderStoppedError('crashed') } })).rejects.toThrow('crashed')
    const cancel = new AbortController()
    const decode = async () => { cancel.abort(new Error('not wanted')); throw cancel.signal.reason }
    await expect(fetchOfficial(type, { fetch, signal: cancel.signal, decode })).rejects.toThrow('not wanted')
    expect((await fetchOfficial(type, { fetch }))?.key).toBe('JAX_HHC_2026_12_24_23_00_50')
    expect(gets).toHaveLength(3)
  })

  it('passes on a failed request', async () => {
    const fetch: typeof globalThis.fetch = async () => new Response('', { status: 503 })
    await expect(fetchOfficial(kdp(at('23:00:50')), { fetch })).rejects.toThrow(/503/)
  })
})
