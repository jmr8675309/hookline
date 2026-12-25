import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError } from '../src/main/feeds/bucket'
import { LiveFeed, fetchPiece, listFolders, listPieces, type LiveScan, type Piece } from '../src/main/feeds/live'

const settle = async () => { for (let i = 0; i < 400; i++) await Promise.resolve() }
const SECOND = 1000
const MINUTE = 60 * SECOND
const T = Date.UTC(2026, 11, 24, 12)
const nameOf = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')

/** A bucket, a clock and a timer that only move when told. */
function setup(site = 'KTLX') {
  const files = new Map<string, Piece & { data: Uint8Array }>()
  const pc = { now: T }
  const log: string[] = []
  const seen: LiveScan[] = []
  const plans: { ms: number; run: () => void; cancelled: boolean }[] = []
  const state = { open: 0, mostListings: 0, mostLoads: 0, loads: 0, offline: false, failing: new Map<string, Error>(), hold: null as Promise<void> | null }
  const listing = async <T>(what: string, signal: AbortSignal, answer: () => T): Promise<T> => {
    log.push(what)
    state.mostListings = Math.max(state.mostListings, ++state.open)
    try {
      await state.hold
      signal.throwIfAborted()
      if (state.offline) throw new Error('offline')
      return answer()
    } finally { state.open-- }
  }
  const of = (from: string) => [...files.values()].filter((f) => f.key.startsWith(from)).sort((a, b) => (a.key < b.key ? -1 : 1))
  const feed = new LiveFeed({
    folders: (s, signal) => listing(`folders ${s}`, signal, () => [...new Set(of(`${s}/`).map((f) => f.folder))].sort()),
    pieces: (s, folder, after, signal) => listing(`${s}/${folder}`, signal, () => of(`${s}/${folder}/`).filter((f) => after === undefined || f.key > after).map(({ data: _, ...p }) => p)),
    fetchPiece: async (piece, signal) => {
      state.mostLoads = Math.max(state.mostLoads, ++state.loads)
      try {
        log.push(`get ${piece.folder}-${piece.number}`)
        await state.hold
        await Promise.resolve()
        signal.throwIfAborted()
        const file = files.get(piece.key)
        if (!file) throw new HttpError(404, new URL('https://x.test/'))
        const error = state.offline ? new Error('no answer') : state.failing.get(piece.key)
        if (error) throw error
        return file.data
      } finally { state.loads-- }
    },
    nowMs: () => pc.now,
    emit: (scan) => void seen.push(scan),
    after: (ms, run) => { const p = { ms, run, cancelled: false }; plans.push(p); return () => { p.cancelled = true } },
  })
  /** Puts pieces `from` to `to` of a scan that began at `startMs` in the bucket. */
  const put = (folder: number, startMs: number, from: number, to = from, end?: number, postedMs = pc.now, bytes = 3, where = site) => {
    for (let number = from; number <= to; number++) {
      const name = nameOf(startMs)
      const key = `${where}/${folder}/${name}-${String(number).padStart(3, '0')}-${number === 1 ? 'S' : number === end ? 'E' : 'I'}`
      files.set(key, { key, folder, name, number, last: number === end, bytes, postedMs, data: new Uint8Array(bytes).fill(number) })
    }
  }
  /** Whole scans in these folders, 5 minutes apart, the last one ending at `endMs`. */
  const fill = (folders: number[], endMs: number) => folders.forEach((folder, i) => {
    const start = endMs - (folders.length - i) * 5 * MINUTE
    put(folder, start, 1, 3, 3, start + 5 * MINUTE)
  })
  /** Lets the planned check happen after its wait. */
  const next = async (extraMs = 0) => {
    const plan = plans.at(-1)!
    expect(plan.cancelled).toBe(false)
    pc.now += plan.ms + extraMs
    log.length = 0
    plan.run()
    await settle()
    return plan.ms
  }
  const start = async () => { feed.select(site); await settle() }
  const last = () => { const s = seen.at(-1); return s && `${s.name} ${s.pieces.map((p) => p[0])}${s.finished ? ' whole' : ''}` }
  return { feed, files, pc, log, seen, plans, state, put, fill, next, start, last }
}
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('finding the newest scan', () => {
  it('needs two listings, and loads what is there several at once', async () => {
    const t = setup()
    t.fill([3, 7, 8, ...range(20, 60)], T - MINUTE)
    t.put(61, T - 50 * SECOND, 1, 20)
    await t.start()
    expect(t.log.filter((l) => !l.startsWith('get'))).toEqual(['folders KTLX', 'KTLX/61'])
    expect(t.seen).toHaveLength(1)
    expect(t.last()).toBe(`20261224-115910 ${range(1, 20)}`)
    expect(t.seen[0]).toMatchObject({ site: 'KTLX', startMs: T - 50 * SECOND, finished: false })
    expect(t.state.mostLoads).toBe(6)
  })

  it('works after the wrap from 999 to 1', async () => {
    const t = setup()
    t.fill([300, 310, ...range(700, 999), 1, 2], T - MINUTE)
    t.put(3, T - 30 * SECOND, 1, 2)
    await t.start()
    expect(t.log.filter((l) => !l.startsWith('get'))).toEqual(['folders KTLX', 'KTLX/3'])
    expect(t.last()).toBe('20261224-115930 1,2')
  })

  it.each([
    ['leftovers join on to it', [...range(400, 899)], [...range(100, 399)]],
    ['every number is in use', [...range(400, 999)], [...range(1, 399)]],
  ])('searches when %s', async (_, old, recent) => {
    const t = setup()
    t.fill([...old, ...recent], T - 5 * MINUTE) // Newest is 399, and 400 is the oldest.
    t.put(399, T - MINUTE, 1, 2) // Shares its folder with an older scan.
    await t.start()
    expect(t.last()).toBe('20261224-115900 1,2')
    expect(t.log.filter((l) => !l.startsWith('get')).length).toBeLessThanOrEqual(13)
    expect(t.state.mostListings).toBe(1)
  })

  it('stays quiet about a site without live pieces, and about a scan from hours ago', async () => {
    const none = setup()
    await none.start()
    expect(await none.next()).toBe(3 * MINUTE)
    expect(none.log).toEqual(['folders KTLX'])
    const down = setup()
    down.fill(range(1, 50), T - 5 * 60 * MINUTE)
    await down.start()
    await down.next()
    expect(await down.next()).toBe(3 * MINUTE)
    expect(down.log).toEqual(['KTLX/51', 'folders KTLX'])
    expect([...none.seen, ...down.seen]).toEqual([])
    down.put(51, down.pc.now, 1, 2) // The radar is back.
    await down.next()
    expect(down.last()).toMatch(/ 1,2$/)
    expect(await down.next()).toBeLessThanOrEqual(15 * SECOND)
  })

  it('notices a site that begins to send pieces, and numbers that jump', async () => {
    const t = setup()
    await t.start()
    t.put(500, t.pc.now, 1)
    await t.next()
    expect(t.last()).toMatch(/ 1$/)
    t.put(7, t.pc.now + 4 * MINUTE, 1, 2, undefined, t.pc.now + 4 * MINUTE)
    for (let i = 0; i < 40 && t.seen.length < 2; i++) await t.next()
    expect(t.last()).toMatch(/ 1,2$/)
    expect(t.pc.now - T).toBeLessThan(15 * MINUTE)
  })

  it('finds a live scan also when the clock is hours wrong', async () => {
    const t = setup()
    t.fill(range(1, 50), T - MINUTE)
    t.put(51, T, 1, 2)
    t.pc.now += 5 * 60 * MINUTE
    await t.start()
    expect(t.seen).toEqual([])
    t.put(51, T, 3)
    await t.next()
    expect(t.last()).toMatch(/ 1,2,3$/)
    expect(await t.next()).toBe(5 * SECOND)
  })
})

describe('following a scan', () => {
  it('reports each new piece, then goes on to the next scan, also over the wrap', async () => {
    const t = setup()
    t.put(999, T, 1, 2)
    await t.start()
    expect(await t.next()).toBe(5 * SECOND)
    expect(t.log).toEqual(['KTLX/999'])
    expect(t.seen).toHaveLength(1) // Nothing new, nothing said.
    t.put(999, T, 3, 4, 4)
    await t.next()
    expect(t.last()).toBe('20261224-120000 1,2,3,4 whole')
    expect(t.log).toEqual(['KTLX/999', 'get 999-3', 'get 999-4', 'KTLX/1'])
    expect(t.seen[0]!.pieces).toHaveLength(2) // What was handed out does not change.
    expect(t.seen.at(-1)!.pieces[0]).toBe(t.seen[0]!.pieces[0])
    t.put(1, T - 3 * 24 * 60 * MINUTE, 1, 3, 3, T - 3 * 24 * 60 * MINUTE) // Left over from the last round.
    await t.next()
    expect(t.log).toEqual(['KTLX/1'])
    expect(t.seen).toHaveLength(2)
    t.put(1, T + 15 * SECOND, 1)
    await t.next()
    expect(t.last()).toBe('20261224-120015 1')
  })

  it('goes on after a restart: no last piece, and the clock of the radar was set back', async () => {
    const t = setup()
    t.put(361, T, 1, 5)
    await t.start()
    t.put(362, T - 4 * MINUTE, 1, 2, undefined, T + 31 * SECOND)
    for (let i = 0; i < 8 && t.seen.length < 2; i++) await t.next()
    expect(t.last()).toBe('20261224-115600 1,2')
    expect(t.pc.now - T).toBeLessThanOrEqual(25 * SECOND)
  })

  it('stops at a missing or empty piece until it comes', async () => {
    const t = setup()
    t.put(5, T, 1, 2)
    t.put(5, T, 3, 3, undefined, T, 0) // Empty.
    t.put(5, T, 4, 5)
    await t.start()
    expect(t.last()).toMatch(/ 1,2$/)
    t.put(5, T, 6)
    await t.next()
    expect(t.log).toEqual(['KTLX/5', 'get 5-6']) // The later ones are kept meanwhile.
    expect(t.seen).toHaveLength(1)
    t.put(5, T, 3)
    await t.next()
    expect(t.last()).toMatch(/ 1,2,3,4,5,6$/)
  })

  it('leaves a scan behind when a piece never comes or never loads', async () => {
    for (const broken of ['missing', 'failing', 'gone']) {
      const t = setup()
      t.put(5, T, 1, 6, 6)
      const key = 'KTLX/5/20261224-120000-003-I'
      if (broken === 'missing') t.files.delete(key)
      if (broken === 'failing') t.state.failing.set(key, new Error('no answer'))
      if (broken === 'gone') t.state.failing.set(key, new HttpError(404, new URL('https://x.test/')))
      await t.start()
      expect(t.last()).toBe('20261224-120000 1,2')
      t.put(6, T + MINUTE, 1)
      await t.next()
      expect(t.last()).toBe('20261224-120100 1')
    }
  })

  it('does not use a file that was changed since it was listed', async () => {
    const t = setup()
    t.put(5, T, 1, 2)
    t.files.get('KTLX/5/20261224-120000-002-I')!.data = new Uint8Array(9).fill(2)
    await t.start()
    expect(t.last()).toMatch(/ 1$/)
    t.put(5, T, 2, 2, undefined, T, 9)
    await t.next()
    expect(t.last()).toMatch(/ 1,2$/)
  })

  it('asks less and less often when nothing comes or errors come', async () => {
    const t = setup()
    t.put(5, T, 1)
    await t.start()
    const waits: number[] = []
    while (t.pc.now < T + 60 * MINUTE) waits.push((await t.next()) / SECOND)
    expect([...new Set(waits)]).toEqual([5, 15, 60, 180])
    expect(waits.length).toBeLessThan(70)

    const e = setup()
    e.put(5, T, 1)
    await e.start()
    e.state.offline = true
    const pauses: number[] = []
    for (let i = 0; i < 8; i++) pauses.push((await e.next()) / SECOND)
    expect(pauses).toEqual([5, 5, 10, 20, 40, 80, 120, 120])
    e.state.offline = false
    e.put(5, T, 2)
    await e.next()
    expect(e.last()).toMatch(/ 1,2$/)
    await e.next()
    expect(await e.next()).toBe(5 * SECOND)
    expect(e.state.mostListings).toBe(1)
  })
})

describe('changes from outside', () => {
  it('tries again within seconds when the network is not up yet, at launch or after sleep', async () => {
    const pauses = async (t: ReturnType<typeof setup>) => { const all: number[] = []; for (let i = 0; i < 7; i++) all.push((await t.next()) / SECOND); return all }
    const launched = setup()
    launched.state.offline = true
    await launched.start()
    expect(await pauses(launched)).toEqual([5, 10, 20, 40, 80, 120, 120])
    const slept = setup()
    slept.put(5, T, 1, 3)
    await slept.start()
    slept.pc.now += 8 * 60 * MINUTE
    slept.state.offline = true
    slept.feed.refresh()
    await settle()
    expect((await pauses(slept)).slice(0, 3)).toEqual([5, 10, 20])
    slept.state.offline = false
    slept.put(6, slept.pc.now, 1)
    await slept.next()
    expect(slept.last()).toMatch(/ 1$/)
  })

  it('starts again when refreshed, also while a request hangs, and keeps the pieces it has', async () => {
    const t = setup()
    t.put(5, T, 1, 3)
    await t.start()
    t.state.hold = new Promise(() => {})
    const hanging = t.plans.at(-1)!
    hanging.run()
    await settle()
    t.state.hold = null
    t.put(5, T, 4)
    t.log.length = 0
    t.feed.refresh()
    await settle()
    expect(t.log).toEqual(['folders KTLX', 'KTLX/5', 'get 5-4'])
    expect(t.last()).toMatch(/ 1,2,3,4$/)
    expect(t.plans).toHaveLength(2) // The hanging check plans nothing.
  })

  it.each(['by refresh', 'without being told'])('finds the newest scan after hours of sleep, %s', async (how) => {
    const t = setup()
    t.put(5, T, 1, 3)
    await t.start()
    const wake = T + 3 * 60 * MINUTE
    t.fill(range(6, 40), wake - MINUTE)
    t.put(41, wake, 1, 2, undefined, wake)
    if (how === 'by refresh') {
      t.pc.now = wake
      t.feed.refresh()
      await settle()
    } else await t.next(3 * 60 * MINUTE)
    expect(t.last()).toBe('20261224-150000 1,2')
    expect(t.seen).toHaveLength(2)
  })

  it('says nothing about a site that is no longer selected', async () => {
    const t = setup()
    t.put(5, T, 1, 3)
    t.put(8, T, 1, 2, undefined, T, 3, 'KBOX')
    let release = () => {}
    t.state.hold = new Promise((done) => { release = done })
    await t.start()
    t.feed.select('KBOX')
    release()
    await settle()
    expect(t.seen.map((s) => s.site)).toEqual(['KBOX'])
    t.feed.stop()
    expect(t.plans.every((p) => p.cancelled)).toBe(true)
    t.feed.refresh()
    await settle()
    expect(t.seen).toHaveLength(1)
  })

  it('says it again when the same site is selected once more', async () => {
    const t = setup()
    t.put(5, T, 1)
    await t.start()
    t.feed.select('KTLX')
    expect(t.seen).toHaveLength(2)
    expect(t.seen[1]).toBe(t.seen[0])
  })
})

describe('requests', () => {
  const answer = (body: string | Uint8Array<ArrayBuffer>, init?: ResponseInit) => {
    const urls: URL[] = []
    return { urls, fetch: (async (url: URL) => { urls.push(url); return new Response(body, init) }) as unknown as typeof globalThis.fetch }
  }
  const page = (inside: string, more = false) => `<ListBucketResult><IsTruncated>${more}</IsTruncated>${inside}</ListBucketResult>`
  const entry = (key: string) => `<Contents><Key>${key}</Key><LastModified>2026-12-24T23:55:33.000Z</LastModified><ETag>&quot;a&quot;</ETag><Size>58190</Size></Contents>`

  it('reads folder numbers and pieces', async () => {
    const folders = answer(page('<Prefix>KTLX/</Prefix><CommonPrefixes><Prefix>KTLX/1/</Prefix></CommonPrefixes><CommonPrefixes><Prefix>KTLX/999/</Prefix></CommonPrefixes>'))
    expect(await listFolders('KTLX', folders)).toEqual([1, 999])
    expect(folders.urls[0]!.search).toBe('?list-type=2&prefix=KTLX%2F&delimiter=%2F')
    const pieces = answer(page(entry('KTLX/818/20261224-235519-002-I') + entry('KTLX/818/readme') + entry('KTLX/818/20261224-235519-049-E')))
    const found = await listPieces('KTLX', 818, 'KTLX/818/20261224-235519-001-S', pieces)
    expect(found).toEqual([
      { key: 'KTLX/818/20261224-235519-002-I', folder: 818, name: '20261224-235519', number: 2, last: false, bytes: 58190, postedMs: Date.UTC(2026, 11, 24, 23, 55, 33) },
      expect.objectContaining({ number: 49, last: true }),
    ])
    expect(pieces.urls[0]!.searchParams.get('start-after')).toBe('KTLX/818/20261224-235519-001-S')
  })

  it('asks once more when the connection is dropped, but not when the bucket refuses or nobody waits', async () => {
    const dropping = (error: Error, times: number) => {
      let calls = 0
      const fetch = (async () => { if (++calls <= times) throw error; return new Response(page('')) }) as unknown as typeof globalThis.fetch
      return { fetch, calls: () => calls }
    }
    const once = dropping(new TypeError('fetch failed'), 1)
    expect(await listFolders('KTLX', once)).toEqual([])
    const down = dropping(new TypeError('fetch failed'), 9)
    await expect(listFolders('KTLX', down)).rejects.toThrow('fetch failed')
    const other = dropping(new Error('no'), 9)
    await expect(listFolders('KTLX', other)).rejects.toThrow('no')
    const left = dropping(new TypeError('fetch failed'), 9)
    await expect(listFolders('KTLX', { ...left, signal: AbortSignal.abort() })).rejects.toThrow()
    expect([once.calls(), down.calls(), other.calls(), left.calls()]).toEqual([2, 2, 1, 1])
  })

  it('refuses wrong names, cut-off lists and cut-off pieces', async () => {
    await expect(listFolders('ktlx', answer(''))).rejects.toThrow('Invalid radar site')
    await expect(listFolders('KTLX', answer('<ListBucketResult><IsTruncated>false</IsTruncated>'))).rejects.toThrow('incomplete')
    await expect(listFolders('KTLX', answer(page('', true)))).rejects.toThrow('longer than expected')
    const [piece] = await listPieces('KTLX', 818, undefined, answer(page(entry('KTLX/818/20261224-235519-002-I'))))
    await expect(fetchPiece(piece!, answer(new Uint8Array(3), { headers: { 'content-length': '5' } }))).rejects.toThrow('stopped early')
    expect(await fetchPiece(piece!, answer(new Uint8Array(3), { headers: { 'content-length': '3' } }))).toHaveLength(3)
    await expect(fetchPiece({ ...piece!, key: '../x' }, answer(''))).rejects.toThrow('Invalid piece key')
  })
})
