import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MAX_CACHE_BYTES, cacheSaved, fetchScan as fetchScanNow, keysUpTo, latestKey, scanTimeMs, type FetchScanOptions } from '../src/main/feeds/level2'

/** Waits for the save too, which goes on after the scan is handed over. Most tests look into the cache folder next. */
async function fetchScan(key: string, options: FetchScanOptions = {}): Promise<Uint8Array> {
  try {
    return await fetchScanNow(key, options)
  } finally {
    if (options.cacheDir !== undefined) await cacheSaved(options.cacheDir)
  }
}

type Fetch = typeof globalThis.fetch
interface Page {
  keys: string[]
  next?: string
}

const escapeXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

/** Same shape as the reply the real bucket gives. */
function listing({ keys, next }: Page): Response {
  const contents = keys
    .map((k) => `<Contents><Key>${escapeXml(k)}</Key><ETag>&quot;0&quot;</ETag><Size>1</Size></Contents>`)
    .join('')
  const token = next === undefined ? '' : `<NextContinuationToken>${escapeXml(next)}</NextContinuationToken>`
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">` +
      `<Name>unidata-nexrad-level2</Name>${token}<IsTruncated>${next !== undefined}</IsTruncated>${contents}</ListBucketResult>`
  )
}

function recordingFetch(reply: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const urls: URL[] = []
  const inits: RequestInit[] = []
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input))
    urls.push(url)
    inits.push(init ?? {})
    return reply(url, init ?? {})
  }
  return { fetch, urls, inits }
}

/** Replies by folder; anything not listed is an empty folder. */
const folders = (byPrefix: Record<string, string[]>) =>
  recordingFetch((url) => listing({ keys: byPrefix[url.searchParams.get('prefix') ?? ''] ?? [] }))

/** A whole file with its length, which the real bucket always sends. */
const wholeFile = (body: Uint8Array<ArrayBuffer> | string) =>
  new Response(body, { headers: { 'content-length': String(body.length) } })

/** Never answers, but rejects when its signal aborts, as real fetch does. */
const hangingFetch: Fetch = (_input, init) =>
  new Promise((_resolve, reject) => {
    const signal = init?.signal
    if (!signal) return
    if (signal.aborted) reject(signal.reason)
    signal.addEventListener('abort', () => reject(signal.reason))
  })

/** Answers at once, then stalls partway through the body until aborted. */
const stallingBodyFetch: Fetch = async (_input, init) =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('AR2V'))
        init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
      }
    }),
    { headers: { 'content-length': '1000' } }
  )

const TODAY = '2026/12/24/KTLX/'
const YESTERDAY = '2026/12/23/KTLX/'
const NOON = Date.UTC(2026, 11, 24, 12)

describe('latestKey', () => {
  it('returns the newest scan and ignores keys ending _MDM', async () => {
    const { fetch, urls } = folders({
      [TODAY]: [
        `${TODAY}KTLX20261224_113000_V06`,
        `${TODAY}KTLX20261224_113700_V06`,
        `${TODAY}KTLX20261224_113700_V06_MDM`,
        `${TODAY}KTLX20261224_114400_V06_MDM`
      ]
    })
    expect(await latestKey('KTLX', NOON, { fetch })).toBe(`${TODAY}KTLX20261224_113700_V06`)
    expect(urls).toHaveLength(1)
    expect(urls[0]!.origin).toBe('https://unidata-nexrad-level2.s3.amazonaws.com')
  })

  it('picks the newest by time, not by position in the listing', async () => {
    const { fetch } = folders({
      [TODAY]: [`${TODAY}KTLX20261224_113700_V06`, `${TODAY}KTLX20261224_090000_V06`]
    })
    expect(await latestKey('KTLX', new Date(NOON), { fetch })).toBe(`${TODAY}KTLX20261224_113700_V06`)
  })

  it('ignores keys that are not scans of this site and day', async () => {
    const { fetch } = folders({
      [TODAY]: [`${TODAY}KTLX20261224_113700_V06`, `${TODAY}zzz`, `${TODAY}KFDR20261224_115000_V06`]
    })
    expect(await latestKey('KTLX', NOON, { fetch })).toBe(`${TODAY}KTLX20261224_113700_V06`)
  })

  it('uses yesterday at 00:03 UTC when the folder for today is empty', async () => {
    const { fetch, urls } = folders({ [YESTERDAY]: [`${YESTERDAY}KTLX20261223_235512_V06`] })
    const now = Date.UTC(2026, 11, 24, 0, 3)
    expect(await latestKey('KTLX', now, { fetch })).toBe(`${YESTERDAY}KTLX20261223_235512_V06`)
    expect(urls.map((u) => u.searchParams.get('prefix'))).toEqual([TODAY, YESTERDAY])
  })

  it('uses yesterday when today holds only _MDM files', async () => {
    const { fetch } = folders({
      [TODAY]: [`${TODAY}KTLX20261224_000012_V06_MDM`],
      [YESTERDAY]: [`${YESTERDAY}KTLX20261223_235512_V06`]
    })
    const now = Date.UTC(2026, 11, 24, 0, 3)
    expect(await latestKey('KTLX', now, { fetch })).toBe(`${YESTERDAY}KTLX20261223_235512_V06`)
  })

  it('crosses a year boundary when falling back', async () => {
    const { fetch } = folders({ '2026/12/31/KTLX/': ['2026/12/31/KTLX/KTLX20261231_235512_V06'] })
    expect(await latestKey('KTLX', Date.UTC(2027, 0, 1, 0, 3), { fetch })).toBe(
      '2026/12/31/KTLX/KTLX20261231_235512_V06'
    )
  })

  it('returns null when both days are empty', async () => {
    const { fetch, urls } = folders({})
    expect(await latestKey('KTLX', NOON, { fetch })).toBeNull()
    expect(urls).toHaveLength(2)
  })

  it('follows listing pages past 1,000 keys, sending each token back exactly', async () => {
    const start = Date.UTC(2026, 11, 24)
    const keys = Array.from({ length: 2500 }, (_, i) => {
      const hhmmss = new Date(start + i * 15_000).toISOString().slice(11, 19).replaceAll(':', '')
      return `${TODAY}KTLX20261224_${hhmmss}_V06`
    })
    const token = 'a+b/c&d=='
    const { fetch, urls } = recordingFetch((url) => {
      const from = url.searchParams.get('continuation-token')
      if (from === null) return listing({ keys: keys.slice(0, 1000), next: token })
      if (from === token) return listing({ keys: keys.slice(1000, 2000), next: 'third' })
      if (from === 'third') return listing({ keys: keys.slice(2000) })
      return new Response('bad token', { status: 400 })
    })
    expect(await latestKey('KTLX', NOON, { fetch })).toBe(keys.at(-1))
    expect(urls).toHaveLength(3)
  })

  it('stops with an error if the listing never ends', async () => {
    let page = 0
    const { fetch, urls } = recordingFetch(() => listing({ keys: [], next: `page${page++}` }))
    await expect(latestKey('KTLX', NOON, { fetch })).rejects.toThrow(/pages/)
    expect(urls.length).toBeLessThanOrEqual(50)
  })

  it.each(['ktlx', 'KTL', 'KTLXX', '../X', 'KTLX\n', 'K/LX', 'KT&X', ''])(
    'refuses site %j without making a request',
    async (site) => {
      const { fetch, urls } = folders({})
      await expect(latestKey(site, NOON, { fetch })).rejects.toThrow(/site/i)
      expect(urls).toHaveLength(0)
    }
  )

  it('reports an HTTP failure instead of "no scans"', async () => {
    const { fetch } = recordingFetch(() => new Response('slow down', { status: 503 }))
    await expect(latestKey('KTLX', NOON, { fetch })).rejects.toThrow(/503/)
  })

  it('reports a reply that is not a bucket listing, such as a Wi-Fi sign-in page', async () => {
    const { fetch } = recordingFetch(() => new Response('<html>Please sign in</html>'))
    await expect(latestKey('KTLX', NOON, { fetch })).rejects.toThrow(/listing/)
  })

  it('identifies itself generically and refuses redirects off the allowed host', async () => {
    const { fetch, inits } = folders({})
    await latestKey('KTLX', NOON, { fetch })
    expect(new Headers(inits[0]!.headers).get('user-agent')).toBe('hookline-dev')
    expect(inits[0]!.redirect).toBe('error')
  })

  it('times out', async () => {
    await expect(latestKey('KTLX', NOON, { fetch: hangingFetch, timeoutMs: 20 })).rejects.toMatchObject({
      name: 'TimeoutError'
    })
  })

  it('can be cancelled', async () => {
    const stop = new AbortController()
    const pending = latestKey('KTLX', NOON, { fetch: hangingFetch, signal: stop.signal })
    stop.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('fetchScan', () => {
  let root: string
  let cacheDir: string
  let problems: string[]
  let time: number

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'hookline-level2-test-'))
    cacheDir = join(root, 'scans')
    problems = []
    time = NOON
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  const keyAt = (hhmmss: string) => `${TODAY}KTLX20261224_${hhmmss}_V06`
  const fileFor = (key: string) => join(cacheDir, `${key.split('/').at(-1)}.scan`)

  /** 1,000 bytes that start like a real scan and differ from key to key. */
  function scanFor(key: string, size = 1000): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(size).fill(Number(key.slice(-10, -4)) % 251)
    bytes.set(new TextEncoder().encode('AR2V0006.'))
    return bytes
  }
  const server = (size?: number) =>
    recordingFetch((url) => wholeFile(scanFor(url.pathname.slice(1), size)))
  const options = (fetch: Fetch, maxCacheBytes?: number) => ({
    fetch,
    cacheDir,
    clock: () => (time += 1000),
    onCacheProblem: (message: string) => problems.push(message),
    ...(maxCacheBytes === undefined ? {} : { maxCacheBytes })
  })
  async function cacheBytes(): Promise<number> {
    const sizes = (await readdir(cacheDir)).map(async (name) => (await stat(join(cacheDir, name))).size)
    return (await Promise.all(sizes)).reduce((a, b) => a + b, 0)
  }

  it('downloads the scan bytes from the bucket', async () => {
    const { fetch, urls, inits } = server()
    const key = keyAt('113700')
    expect(await fetchScan(key, { fetch })).toEqual(scanFor(key))
    expect(urls[0]!.href).toBe(`https://unidata-nexrad-level2.s3.amazonaws.com/${key}`)
    expect(new Headers(inits[0]!.headers).get('user-agent')).toBe('hookline-dev')
    expect(inits[0]!.redirect).toBe('error')
  })

  it.each([
    '../../secret',
    `${TODAY}KTLX20261224_113700_V06_MDM`,
    `${TODAY}..\\..\\evil`,
    `${TODAY}KFDR20261224_113700_V06`,
    '2026/12/23/KTLX/KTLX20261224_113700_V06',
    ''
  ])('refuses key %j without a request or a cache write', async (key) => {
    const { fetch, urls } = server()
    await expect(fetchScan(key, options(fetch))).rejects.toThrow(/key/i)
    expect(urls).toHaveLength(0)
    expect(existsSync(cacheDir)).toBe(false)
  })

  it('serves a second request from the cache', async () => {
    const { fetch, urls } = server()
    const key = keyAt('113700')
    await fetchScan(key, options(fetch))
    expect(await fetchScan(key, options(fetch))).toEqual(scanFor(key))
    expect(urls).toHaveLength(1)
    expect(problems).toEqual([])
  })

  it('hands a downloaded scan over before it is saved', async () => {
    const key = keyAt('113700')
    expect(await fetchScanNow(key, options(server().fetch))).toEqual(scanFor(key))
    expect(existsSync(fileFor(key))).toBe(false) // The disk has not even been asked yet.
    await cacheSaved(cacheDir)
    expect(existsSync(fileFor(key))).toBe(true)
    expect(problems).toEqual([])
    await expect(cacheSaved(join(root, 'never used'))).resolves.toBeUndefined()
  })

  it('keeps nothing of a scan whose memory was given away before it could be saved', async () => {
    const key = keyAt('113700')
    const scan = await fetchScanNow(key, options(server().fetch))
    structuredClone(scan, { transfer: [scan.buffer as ArrayBuffer] })
    expect(scan).toHaveLength(0)
    await cacheSaved(cacheDir)
    expect(existsSync(fileFor(key))).toBe(false)
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatch(/113700.*no longer held/)
  })

  it.each([
    ['cut short', (file: string) => truncate(file, 600)],
    [
      'altered',
      async (file: string) => {
        const bytes = await readFile(file)
        bytes[bytes.length - 1]! ^= 0xff
        await writeFile(file, bytes)
      }
    ]
  ])('downloads again when the cached copy was %s', async (_name, damage) => {
    const { fetch, urls } = server()
    const key = keyAt('113700')
    await fetchScan(key, options(fetch))
    await damage(fileFor(key))
    expect(await fetchScan(key, options(fetch))).toEqual(scanFor(key))
    expect(await fetchScan(key, options(fetch))).toEqual(scanFor(key))
    expect(urls).toHaveLength(2)
  })

  it('limits the cache to 2 GB by default', () => {
    expect(MAX_CACHE_BYTES).toBe(2_000_000_000)
  })

  it('stays within the limit, removing the scans saved longest ago first', async () => {
    const { fetch } = server()
    // Saved out of time order, so "oldest" is shown to mean oldest in the cache.
    const keys = ['115000', '110000', '113000', '112000', '114000'].map(keyAt)
    for (const key of keys) {
      await fetchScan(key, options(fetch, 3500))
      expect(await cacheBytes()).toBeLessThanOrEqual(3500)
    }
    expect((await readdir(cacheDir)).sort()).toEqual(
      ['112000', '113000', '114000'].map((t) => `KTLX20261224_${t}_V06.scan`)
    )
  })

  it('stays within the limit when scans arrive at the same time', async () => {
    const { fetch } = server()
    const keys = ['110000', '111000', '112000', '113000', '114000', '115000'].map(keyAt)
    const scans = await Promise.all(keys.map((key) => fetchScan(key, options(fetch, 3500))))
    expect(scans).toEqual(keys.map((key) => scanFor(key)))
    expect(await readdir(cacheDir)).toHaveLength(3)
    expect(await cacheBytes()).toBeLessThanOrEqual(3500)
    expect(problems).toEqual([])
  })

  it('returns a scan larger than the whole cache without storing it or emptying the cache', async () => {
    await fetchScan(keyAt('110000'), options(server().fetch, 3500))
    const big = await fetchScan(keyAt('111000'), options(server(5000).fetch, 3500))
    expect(big).toHaveLength(5000)
    expect(await readdir(cacheDir)).toEqual(['KTLX20261224_110000_V06.scan'])
  })

  it('never deletes, counts or overwrites files it did not create', async () => {
    const { fetch } = server()
    const outside = join(root, 'outside.scan')
    const lookalike = join(cacheDir, 'KTLX20261224_100000_V06.scan')
    const clash = fileFor(keyAt('113000'))
    const nested = join(cacheDir, 'KTLX20261224_090000_V06.scan')
    const renamed = join(cacheDir, 'KTLX20261224_080000_V06.scan')
    const temporary = join(cacheDir, 'KTLX20261224_100000_V06.scan.0.tmp')
    await mkdir(nested, { recursive: true })
    const foreign = [outside, lookalike, clash, join(nested, 'notes.txt'), join(cacheDir, 'notes.txt'), temporary]
    for (const file of foreign) await writeFile(file, 'x'.repeat(5000))

    for (const t of ['110000', '111000', '112000', '113000', '114000', '115000']) {
      const key = keyAt(t)
      expect(await fetchScan(key, options(fetch, 3500))).toEqual(scanFor(key))
      if (t === '110000') await rename(fileFor(key), renamed)
    }
    for (const file of foreign) expect(await readFile(file, 'utf8')).toBe('x'.repeat(5000))
    expect(existsSync(renamed)).toBe(true)
    expect(existsSync(fileFor(keyAt('115000')))).toBe(true)
    expect(existsSync(fileFor(keyAt('111000')))).toBe(false)
    expect(problems.join()).toMatch(/113000/)
  })

  it('clears its own part-written files left by a crash, once they are old', async () => {
    const { fetch } = server()
    await fetchScan(keyAt('110000'), options(fetch))
    const left = `${fileFor(keyAt('110000'))}.3f2b8c1e-0000-4000-8000-000000000000.tmp`
    await rename(fileFor(keyAt('110000')), left)
    await fetchScan(keyAt('111000'), options(fetch))
    expect(existsSync(left)).toBe(true)
    time += 2 * 3600_000
    await fetchScan(keyAt('112000'), options(fetch))
    expect(existsSync(left)).toBe(false)
  })

  it('still returns the scan when the cache cannot be written, and says so', async () => {
    await writeFile(cacheDir, 'a file where the folder should be')
    const key = keyAt('113700')
    expect(await fetchScan(key, options(server().fetch))).toEqual(scanFor(key))
    expect(problems.length).toBeGreaterThan(0)
    expect(await readFile(cacheDir, 'utf8')).toBe('a file where the folder should be')
  })

  it.each([
    ['an HTTP error', () => new Response('missing', { status: 404 }), /404/],
    ['a page that is not a scan', () => wholeFile('<html>Please sign in</html>'), /not a Level 2/],
    [
      'a download that stops early',
      () => new Response('AR2V0006.', { headers: { 'content-length': '5000' } }),
      /9 of 5000/
    ]
  ])('rejects %s and caches nothing', async (_name, reply, message) => {
    const { fetch } = recordingFetch(reply)
    await expect(fetchScan(keyAt('113700'), options(fetch))).rejects.toThrow(message)
    expect(existsSync(cacheDir) ? await readdir(cacheDir) : []).toEqual([])
  })

  it('times out even when the body stalls partway', async () => {
    const pending = fetchScan(keyAt('113700'), { ...options(stallingBodyFetch), timeoutMs: 20 })
    await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(existsSync(cacheDir) ? await readdir(cacheDir) : []).toEqual([])
  })

  it('can be cancelled mid-download', async () => {
    const stop = new AbortController()
    const pending = fetchScan(keyAt('113700'), { ...options(stallingBodyFetch), signal: stop.signal })
    setTimeout(() => stop.abort(), 10)
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does nothing when already cancelled, even for a cached scan', async () => {
    const { fetch, urls } = server()
    const key = keyAt('113700')
    await fetchScan(key, options(fetch))
    const cancelled = { ...options(fetch), signal: AbortSignal.abort() }
    await expect(fetchScan(key, cancelled)).rejects.toMatchObject({ name: 'AbortError' })
    expect(urls).toHaveLength(1)
  })
})

describe('keysUpTo', () => {
  const scan = (day: string, time: string) => `2026/12/${day}/KTLX/KTLX202612${day}_${time}_V06`
  const fetch = () => folders({
    [TODAY]: [scan('24', '000500'), scan('24', '001000'), scan('24', '001000') + '_MDM', scan('24', '002000')],
    [YESTERDAY]: [scan('23', '235000'), scan('23', '235500')],
  })
  it('gives the last scans up to the newest, oldest first, across midnight', async () => {
    const t = fetch()
    expect(await keysUpTo(scan('24', '001000'), 3, t)).toEqual([scan('23', '235500'), scan('24', '000500'), scan('24', '001000')])
    expect(await keysUpTo(scan('24', '002000'), 2, t)).toEqual([scan('24', '001000'), scan('24', '002000')])
  })
  it('reads the time from the name, and refuses other names', async () => {
    expect(scanTimeMs(scan('24', '002000'))).toBe(Date.UTC(2026, 11, 24, 0, 20))
    await expect(keysUpTo('../x', 3, fetch())).rejects.toThrow(/Invalid/)
  })
})
