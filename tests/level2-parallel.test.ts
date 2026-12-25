import { describe, expect, it } from 'vitest'
import { BadScanError, fetchScan, latestKey } from '../src/main/feeds/level2'

const KEY = '2026/12/24/KTLX/KTLX20261224_195022_V06'
const FIRST = 512 * 1024
const scan = (size: number) => {
  const b = new Uint8Array(size).map((_, i) => (i * 31) & 255)
  b.set(new TextEncoder().encode('AR2V0006.'))
  return b
}

/** A server that honors byte ranges, with a hook to misbehave. */
function server(file: Uint8Array, tamper: (r: Response, n: number) => Response | Promise<Response> = (r) => r) {
  const ranges: string[] = []
  let open = 0
  let most = 0
  const fetch = (async (_url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers)
    const range = headers.get('range')!
    const n = ranges.push(range)
    most = Math.max(most, ++open)
    await new Promise((r) => setTimeout(r, 2))
    open--
    const [, a, b] = /bytes=(\d+)-(\d+)/.exec(range)!
    const end = Math.min(Number(b), file.length - 1)
    if (headers.has('if-match') && headers.get('if-match') !== '"v1"') return new Response(null, { status: 412 })
    const body = file.slice(Number(a), end + 1)
    return tamper(new Response(body, { status: 206, headers: {
      'content-range': `bytes ${a}-${end}/${file.length}`, 'content-length': String(body.length), etag: '"v1"',
    } }), n)
  }) as typeof globalThis.fetch
  return { fetch, ranges, most: () => most }
}

describe('fetchScan in pieces', () => {
  it('puts a large file back together exactly, over six connections', async () => {
    const file = scan(9_000_001)
    const s = server(file)
    expect(Buffer.compare(await fetchScan(KEY, { fetch: s.fetch }), file)).toBe(0)
    expect(s.ranges[0]).toBe(`bytes=0-${FIRST - 1}`)
    expect(s.ranges).toHaveLength(7)
    expect(s.most()).toBe(6)
  })

  it('needs only one request for a small file', async () => {
    const file = scan(100_000)
    const s = server(file)
    expect(Buffer.compare(await fetchScan(KEY, { fetch: s.fetch }), file)).toBe(0)
    expect(s.ranges).toHaveLength(1)
  })

  it('accepts a server that ignores ranges', async () => {
    const file = scan(2_000_000)
    const fetch = (async () => new Response(file, { headers: { 'content-length': String(file.length) } })) as unknown as typeof globalThis.fetch
    expect(Buffer.compare(await fetchScan(KEY, { fetch }), file)).toBe(0)
  })

  it('rejects when a piece is short, misplaced, or from a changed file', async () => {
    const file = scan(3_000_000)
    const short = server(file, (r, n) => n === 3 ? new Response(new Uint8Array(10), { status: 206, headers: r.headers }) : r)
    const moved = server(file, (r, n) => {
      if (n !== 3) return r
      const headers = new Headers(r.headers)
      headers.set('content-range', `bytes 0-9/${file.length}`)
      return new Response(r.body, { status: 206, headers })
    })
    const changed = server(file, (r, n) => (n === 3 ? new Response(null, { status: 412 }) : r))
    for (const s of [short, moved, changed]) await expect(fetchScan(KEY, { fetch: s.fetch })).rejects.toThrow()
  })
})

describe('ranged download guards', () => {
  const swap = (headers: Headers, name: string, value: string) => { const h = new Headers(headers); h.set(name, value); return h }

  it('sends the first piece\'s tag with every later piece', async () => {
    const tags: (string | null)[] = []
    const s = server(scan(3_000_000))
    const fetch = ((url: string, init?: RequestInit) => { tags.push(new Headers(init?.headers).get('if-match')); return s.fetch(url, init) }) as typeof globalThis.fetch
    await fetchScan(KEY, { fetch })
    expect(tags).toEqual([null, ...Array(6).fill('"v1"')])
  })
  it('refuses a piece that reports a different total size', async () => {
    const s = server(scan(3_000_000), (r, n) => n === 3
      ? new Response(r.body, { status: 206, headers: swap(r.headers, 'content-range', r.headers.get('content-range')!.replace(/\d+$/, '3000001')) }) : r)
    await expect(fetchScan(KEY, { fetch: s.fetch })).rejects.toThrow(/wrong piece/)
  })
  it('stops after one request when the file is not a scan or claims an absurd size', async () => {
    const other = server(new Uint8Array(3_000_000))
    await expect(fetchScan(KEY, { fetch: other.fetch })).rejects.toThrow(/not a Level 2 scan/)
    expect(other.ranges).toHaveLength(1)
    const huge = server(scan(3_000_000), (r) => new Response(r.body, { status: 206, headers: swap(r.headers, 'content-range', 'bytes 0-524287/900000000') }))
    await expect(fetchScan(KEY, { fetch: huge.fetch })).rejects.toThrow(/size/)
    expect(huge.ranges).toHaveLength(1)
  })
  it('cancels the other pieces when one fails', async () => {
    const file = scan(3_000_000)
    const s = server(file)
    let cancelled = 0
    let n = 0
    const fetch = ((url: string, init?: RequestInit) => {
      if (++n === 1) return s.fetch(url, init)
      if (n === 2) return Promise.resolve(new Response(null, { status: 503 }))
      return new Promise((_done, fail) => init!.signal!.addEventListener('abort', () => { cancelled++; fail(new Error('cancelled')) }))
    }) as typeof globalThis.fetch
    await expect(fetchScan(KEY, { fetch })).rejects.toThrow(/503/)
    expect(cancelled).toBe(5)
  })
  it('refuses a whole-file reply that does not say how long it is', async () => {
    const fetch = (async () => new Response(new TextEncoder().encode('AR2V0006.'))) as typeof globalThis.fetch
    await expect(fetchScan(KEY, { fetch })).rejects.toThrow(/length/)
  })
})

describe('latestKey', () => {
  const list = (body: string) => ({ fetch: (async () => new Response(body)) as typeof globalThis.fetch })
  const page = (keys: string[], tail = '<IsTruncated>false</IsTruncated></ListBucketResult>') =>
    '<ListBucketResult>' + keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('') + tail
  const NOW = Date.UTC(2026, 11, 24, 21)

  it('refuses a listing that was cut off, rather than calling the radar offline', async () => {
    for (const body of ['<ListBucketResult>', page([KEY], ''), page([KEY], '</ListBucketResult>'), page([KEY], '<IsTruncated>true</IsTruncated></ListBucketResult>')]) {
      await expect(latestKey('KTLX', NOW, list(body))).rejects.toThrow()
    }
  })
  it('can look for the scan before a given one', async () => {
    const older = KEY.replace('195022', '194316')
    expect(await latestKey('KTLX', NOW, { ...list(page([older, KEY])), before: KEY })).toBe(older)
    expect(await latestKey('KTLX', NOW, { ...list(page([KEY])), before: KEY })).toBeNull()
  })
})

describe('what a failure means', () => {
  it('marks bad content apart from a bad connection', async () => {
    const body = new Uint8Array(400)
    const whole = (async () => new Response(body, { headers: { 'content-length': '400' } })) as typeof globalThis.fetch
    await expect(fetchScan(KEY, { fetch: whole })).rejects.toBeInstanceOf(BadScanError)
    await expect(fetchScan(KEY, { fetch: server(new Uint8Array(3_000_000)).fetch })).rejects.toBeInstanceOf(BadScanError)
    const down = (async () => new Response(null, { status: 503 })) as typeof globalThis.fetch
    await expect(fetchScan(KEY, { fetch: down })).rejects.not.toBeInstanceOf(BadScanError)
  })
  it('hands over the date on each listing reply', async () => {
    const dates: (string | null)[] = []
    const date = 'Thu, 24 Dec 2026 20:30:00 GMT'
    const fetch = (async () => new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { headers: { date } })) as typeof globalThis.fetch
    await latestKey('KTLX', Date.UTC(2026, 11, 24, 21), { fetch, onReplyDate: (d) => dates.push(d) })
    expect(dates).toEqual([date, date])
  })
})

describe('looking back', () => {
  it('goes back as many days as asked, newest first, and stops at the first scan', async () => {
    const asked: string[] = []
    const fetch = (async (url: URL) => {
      const prefix = new URL(url).searchParams.get('prefix')!
      asked.push(prefix.slice(0, 10))
      const key = prefix === '2026/12/20/KTLX/' ? '<Contents><Key>2026/12/20/KTLX/KTLX20261220_101500_V06</Key></Contents>' : ''
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${key}</ListBucketResult>`)
    }) as unknown as typeof globalThis.fetch
    const now = Date.UTC(2026, 11, 24, 21)
    expect(await latestKey('KTLX', now, { fetch })).toBeNull()
    expect(asked).toEqual(['2026/12/24', '2026/12/23'])
    asked.length = 0
    expect(await latestKey('KTLX', now, { fetch, days: 14 })).toBe('2026/12/20/KTLX/KTLX20261220_101500_V06')
    expect(asked).toEqual(['2026/12/24', '2026/12/23', '2026/12/22', '2026/12/21', '2026/12/20'])
    // Looking for an older one does not list the newer days again.
    asked.length = 0
    expect(await latestKey('KTLX', now, { fetch, days: 6, before: '2026/12/20/KTLX/KTLX20261220_101500_V06' })).toBeNull()
    expect(asked).toEqual(['2026/12/20', '2026/12/19'])
  })
})

describe('an empty scan file', () => {
  const reply = (r: Response) => (async () => r) as unknown as typeof globalThis.fetch
  it('counts as a bad scan, not as a lost connection', async () => {
    const outOfRange = new Response(null, { status: 416, headers: { 'content-range': 'bytes */0' } })
    await expect(fetchScan(KEY, { fetch: reply(outOfRange) })).rejects.toBeInstanceOf(BadScanError)
    const empty = new Response('', { headers: { 'content-length': '0' } })
    await expect(fetchScan(KEY, { fetch: reply(empty) })).rejects.toBeInstanceOf(BadScanError)
    await expect(fetchScan(KEY, { fetch: reply(new Response(null, { status: 503 })) })).rejects.not.toBeInstanceOf(BadScanError)
  })
})

describe('requests', () => {
  it('refuses a listing cut off among its keys, in the order the real bucket sends', async () => {
    const xml = '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>2026/12/24/KTLX/KTLX20261224_100000_V06</Key></Contents><Contents><Ke'
    const fetch = (async () => new Response(xml)) as unknown as typeof globalThis.fetch
    await expect(latestKey('KTLX', Date.UTC(2026, 11, 24, 12), { fetch })).rejects.toThrow(/incomplete/)
  })

  it('have a time limit even when nobody asks for one', async () => {
    const limits: number[] = []
    const real = AbortSignal.timeout
    AbortSignal.timeout = (ms) => { limits.push(ms); return real.call(AbortSignal, ms) }
    const fetch = (async () => new Response(null, { status: 503 })) as unknown as typeof globalThis.fetch
    await latestKey('KTLX', 0, { fetch }).catch(() => {})
    await fetchScan(KEY, { fetch }).catch(() => {})
    AbortSignal.timeout = real
    expect(limits).toEqual([15_000, 60_000])
  })
})
