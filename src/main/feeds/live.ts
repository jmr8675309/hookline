/**
 * Scans while they are still being made. The bucket holds the pieces of each scan in a
 * folder of its own, SITE/1 to SITE/999 and then 1 again. About two days are kept.
 * Joined in order, the pieces are the start of a normal Level 2 file.
 */
import { HttpError, request, type ListOptions } from './bucket'

const BUCKET = 'https://unidata-nexrad-level2-chunks.s3.amazonaws.com/'
const LAST_FOLDER = 999
const KEY = /^[A-Z]{4}\/(\d{1,3})\/(\d{8}-\d{6})-(\d{3})-([SIE])$/
const LIST_TIMEOUT_MS = 15_000
const PIECE_TIMEOUT_MS = 20_000
/** The largest seen are about 0.5 MB. */
const MAX_PIECE_BYTES = 20_000_000
const CONNECTIONS = 6

const SECOND = 1000
const MINUTE = 60 * SECOND
const CHECK_MS = 5 * SECOND
const MAX_BACKOFF_MS = 2 * MINUTE
/** How long to wait between checks, by how long nothing new has come. */
const PACES: readonly [quietMs: number, waitMs: number][] = [[MINUTE, CHECK_MS], [5 * MINUTE, 15 * SECOND], [30 * MINUTE, MINUTE], [Infinity, 3 * MINUTE]]
/** Pieces come 2 to 20 s apart. After this long the radar may have dropped the scan and begun another. */
const SILENT_MS = 20 * SECOND
/** After this long, look through all folders: the numbering itself may have jumped. */
const LOST_MS = 5 * MINUTE
/** A scan that ended longer ago is not live. The normal feed has it. */
const LIVE_MS = 15 * MINUTE
/** A folder this much older than the scan before it is left over from the last round. */
const LEFTOVER_MS = 60 * MINUTE
/** Checks are never planned this far apart, so the PC must have slept. */
const SLEPT_MS = 10 * MINUTE

export interface Piece {
  key: string
  folder: number
  /** When the scan began: 20261224-235519. */
  name: string
  /** Its place in the scan, from 1. */
  number: number
  /** Whether the scan ends with it. */
  last: boolean
  bytes: number
  postedMs: number
}

export interface LiveScan {
  site: string
  startMs: number
  /** When the scan began: 20261224-235519. The normal file has the same time in its name. */
  name: string
  /** From the first piece on, without gaps. */
  pieces: Uint8Array[]
  /** Whether that is the whole scan. */
  finished: boolean
}

// --- Requests ---

/** The numbers of all scan folders of a site. Empty for a site without live pieces. */
export async function listFolders(site: string, options: ListOptions = {}): Promise<number[]> {
  const xml = await list({ prefix: `${checked(site)}/`, delimiter: '/' }, options)
  return Array.from(xml.matchAll(/<Prefix>[A-Z]{4}\/(\d{1,3})\/<\/Prefix>/g), (m) => Number(m[1])).filter((n) => n >= 1)
}

/** The pieces in one folder that come after the key `after`, or all of them. */
export async function listPieces(site: string, folder: number, after: string | undefined, options: ListOptions = {}): Promise<Piece[]> {
  const xml = await list({ prefix: `${checked(site)}/${folder}/`, ...(after === undefined ? {} : { 'start-after': after }) }, options)
  return Array.from(xml.matchAll(/<Contents>(.*?)<\/Contents>/gs)).flatMap(([, entry]) => {
    const text = (name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(entry!)?.[1] ?? ''
    const key = text('Key')
    const parts = KEY.exec(key)
    const postedMs = Date.parse(text('LastModified'))
    if (!parts || !Number.isFinite(postedMs)) return []
    return [{ key, folder: Number(parts[1]), name: parts[2]!, number: Number(parts[3]), last: parts[4] === 'E', bytes: Number(text('Size')), postedMs }]
  })
}

export async function fetchPiece(piece: Piece, options: ListOptions = {}): Promise<Uint8Array> {
  if (!KEY.test(piece.key)) throw new Error(`Invalid piece key: ${JSON.stringify(piece.key)}`)
  return ask(new URL(piece.key, BUCKET), PIECE_TIMEOUT_MS, options, async (response) => {
    const expected = Number(response.headers.get('content-length') ?? NaN)
    if (!(expected >= 0 && expected <= MAX_PIECE_BYTES)) {
      await response.body?.cancel()
      throw new Error('Piece download does not give a usable length')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== expected) throw new Error(`Piece download stopped early: ${bytes.length} of ${expected} bytes`)
    return bytes
  })
}

/** The bucket now and then drops a connection. Asking again at once then helps. */
function ask<T>(url: URL, timeoutMs: number, options: ListOptions, read: (response: Response) => Promise<T>): Promise<T> {
  return request(url, timeoutMs, options, read).catch((error: unknown) => {
    if (!(error instanceof TypeError) || options.signal?.aborted) throw error
    return request(url, timeoutMs, options, read)
  })
}

function checked(site: string): string {
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  return site
}

/** One page is enough: a site has at most 999 folders, and a scan about 100 pieces. */
async function list(query: Record<string, string>, options: ListOptions): Promise<string> {
  const url = new URL(BUCKET)
  for (const [name, value] of Object.entries({ 'list-type': '2', ...query })) url.searchParams.set(name, value)
  const xml = await ask(url, LIST_TIMEOUT_MS, options, (response) => {
    options.onReplyDate?.(response.headers.get('date'))
    return response.text()
  })
  if (!xml.includes('<ListBucketResult') || !xml.trimEnd().endsWith('</ListBucketResult>')) throw new Error(`Bucket listing for ${query.prefix} arrived incomplete`)
  if (!xml.includes('<IsTruncated>false<')) throw new Error(`Bucket listing for ${query.prefix} is longer than expected`)
  return xml
}

// --- Following ---

export interface LiveDeps {
  folders(site: string, signal: AbortSignal): Promise<number[]>
  pieces(site: string, folder: number, after: string | undefined, signal: AbortSignal): Promise<Piece[]>
  fetchPiece(piece: Piece, signal: AbortSignal): Promise<Uint8Array>
  /** The feed's time. */
  nowMs(): number
  emit(scan: LiveScan): void
  /** Runs something later. Returns a way to cancel it. */
  after(ms: number, run: () => void): () => void
}

interface Held {
  folder: number
  name: string
  /** Loaded so far, without gaps. */
  pieces: Uint8Array[]
  /** The key of the last of these. */
  upTo: string | undefined
  /** Pieces that came before one in front of them, by number. */
  early: Map<number, { key: string; bytes: Uint8Array }>
  /** The number of the final piece, once it is there. */
  end: number | null
  postedMs: number
  /** Whether it is being made now. Pieces of an old scan are not loaded. */
  live: boolean
}

interface Session {
  site: string
  abort: AbortController
  cancelWait: () => void
  scan: Held | null
  /** All folder numbers when they were last looked through. */
  known: Set<number>
  /** Whether to look through the folders at the next check. */
  lost: boolean
  /** When something new last came. */
  newsMs: number
  checkedMs: number
  failures: number
  sent: LiveScan | null
}

/** Follows the newest scan of one site, piece by piece. Quiet when there is nothing to tell. */
export class LiveFeed {
  private session: Session | null = null

  constructor(private readonly deps: LiveDeps) {}

  select(site: string): void {
    if (this.session?.site === site) {
      if (this.session.sent) this.deps.emit(this.session.sent) // The page may have reloaded.
      return
    }
    this.stop()
    this.session = {
      site, abort: new AbortController(), cancelWait: () => {}, scan: null, known: new Set(), lost: true,
      newsMs: -Infinity, checkedMs: this.deps.nowMs(), failures: 0, sent: null,
    }
    void this.check(this.session)
  }

  /** Looks for the newest scan again now, for example when the PC wakes up. */
  refresh(): void {
    const s = this.session
    if (!s) return
    s.abort.abort()
    s.cancelWait()
    s.abort = new AbortController()
    s.lost = true
    s.failures = 0
    void this.check(s)
  }

  stop(): void {
    this.session?.abort.abort()
    this.session?.cancelWait()
    this.session = null
  }

  private async check(s: Session): Promise<void> {
    const { signal } = s.abort
    if (this.deps.nowMs() - s.checkedMs > SLEPT_MS) s.lost = true
    s.checkedMs = this.deps.nowMs()
    try {
      if (s.lost || !s.scan) await this.find(s, signal)
      else await this.follow(s, s.scan, signal)
      if (!signal.aborted) s.failures = 0
    } catch (error) {
      if (signal.aborted) return
      console.warn(`Live pieces of ${s.site}:`, error)
      s.failures++
    }
    if (signal.aborted) return
    const quietMs = this.deps.nowMs() - s.newsMs
    const pace = PACES.find(([limit]) => quietMs < limit)?.[1] ?? PACES.at(-1)![1]
    const pause = s.failures ? Math.min(CHECK_MS * 2 ** (s.failures - 1), MAX_BACKOFF_MS) : 0
    // The network is often not up yet at launch or after sleep. How quiet the radar is then says nothing.
    const wait = s.failures && s.lost ? pause : Math.max(pace, pause)
    s.cancelWait = this.deps.after(wait, () => void this.check(s))
  }

  private async follow(s: Session, scan: Held, signal: AbortSignal): Promise<void> {
    // A piece that cannot be loaded must not keep us from the next scan.
    const problems: unknown[] = []
    const isOver = isWhole(scan) || (!scan.live && scan.end !== null)
    if (!isOver) {
      const listed = await this.deps.pieces(s.site, scan.folder, scan.upTo, signal)
      await this.take(s, listed, signal).catch((error: unknown) => problems.push(error))
    }
    const quietMs = this.deps.nowMs() - s.newsMs
    if (signal.aborted) return
    if (scan.end === null && quietMs < SILENT_MS) {
      if (problems.length > 0) throw problems[0]
      return
    }
    // Going by the names could miss the next scan: after a restart its clock may be behind.
    const next = await this.deps.pieces(s.site, following(scan.folder), undefined, signal)
    if (signal.aborted) return
    if (newestMs(next) > scan.postedMs - LEFTOVER_MS) return this.take(s, next, signal)
    if (quietMs > LOST_MS) await this.find(s, signal)
    if (problems.length > 0) throw problems[0]
  }

  /** Usually two requests: the list of folders, and the one at the end of the longest run of numbers. */
  private async find(s: Session, signal: AbortSignal): Promise<void> {
    const folders = (await this.deps.folders(s.site, signal)).sort((a, b) => a - b)
    if (signal.aborted) return
    const added = folders.filter((n) => !s.known.has(n))
    if (folders.length > 0 && (s.lost || added.length > 0)) {
      let best: Piece[] = []
      const probe = async (folder: number): Promise<number> => {
        signal.throwIfAborted()
        const pieces = await this.deps.pieces(s.site, folder, undefined, signal)
        if (newestMs(pieces) > newestMs(best)) best = pieces
        return newestMs(pieces)
      }
      const end = endOfLongestRun(folders)
      const likely = new Set([...(end === null ? [] : [end]), ...(s.known.size > 0 ? added.slice(-3) : [])])
      const isNews = () => this.isLive(newestMs(best)) && newestMs(best) > (s.scan?.postedMs ?? -Infinity)
      for (const folder of likely) if (!isNews()) await probe(folder)
      if (!this.isLive(newestMs(best))) await searchNewest(folders, probe)
      if (signal.aborted) return
      if (newestMs(best) >= (s.scan?.postedMs ?? -Infinity)) await this.take(s, best, signal)
    }
    if (signal.aborted) return
    s.known = new Set(folders)
    s.lost = false
  }

  private isLive = (postedMs: number) => this.deps.nowMs() - postedMs <= LIVE_MS

  /** Notes the newest scan among these pieces and loads what is missing of it. */
  private async take(s: Session, listed: Piece[], signal: AbortSignal): Promise<void> {
    if (signal.aborted || listed.length === 0) return
    const postedMs = newestMs(listed)
    const { folder, name } = listed.find((p) => p.postedMs === postedMs)!
    let scan = s.scan
    if (scan?.folder !== folder || scan.name !== name) {
      s.newsMs = Math.min(postedMs, this.deps.nowMs())
      // Anything that follows a scan we watched is new, whatever the clocks say.
      const live = this.isLive(postedMs) || (!s.lost && scan !== null)
      scan = s.scan = { folder, name, pieces: [], upTo: undefined, early: new Map(), end: null, postedMs, live }
    } else if (postedMs > scan.postedMs) {
      s.newsMs = this.deps.nowMs()
      scan.postedMs = postedMs
      scan.live = true
    }
    const own = listed.filter((p) => p.name === name)
    scan.end ??= own.find((p) => p.last)?.number ?? null
    if (scan.live) await this.load(s, scan, own, signal)
  }

  private async load(s: Session, scan: Held, listed: Piece[], signal: AbortSignal): Promise<void> {
    const queue = listed.filter((p) => p.bytes > 0 && p.number > scan.pieces.length && !scan.early.has(p.number))
    const errors: unknown[] = []
    await Promise.all(Array.from({ length: Math.min(CONNECTIONS, queue.length) }, async () => {
      for (let p = queue.shift(); p && !signal.aborted; p = queue.shift()) {
        try {
          const bytes = await this.deps.fetchPiece(p, signal)
          // Another size than listed means that the file was changed just now. The next check gets it.
          if (bytes.length === p.bytes) scan.early.set(p.number, { key: p.key, bytes })
        } catch (error) {
          if (!(error instanceof HttpError && error.status === 404)) errors.push(error)
        }
      }
    }))
    if (signal.aborted) return
    const before = scan.pieces.length
    for (let next = scan.early.get(before + 1); next; next = scan.early.get(scan.pieces.length + 1)) {
      scan.pieces.push(next.bytes)
      scan.early.delete(scan.pieces.length)
      scan.upTo = next.key
    }
    if (scan.pieces.length > before) {
      s.sent = { site: s.site, startMs: nameMs(scan.name), name: scan.name, pieces: [...scan.pieces], finished: isWhole(scan) }
      this.deps.emit(s.sent)
    }
    if (errors.length > 0) throw errors[0]
  }
}

const isWhole = (scan: Held): boolean => scan.end !== null && scan.pieces.length >= scan.end
const following = (folder: number): number => (folder % LAST_FOLDER) + 1
const newestMs = (pieces: Piece[]): number => pieces.reduce((max, p) => Math.max(max, p.postedMs), -Infinity)

function nameMs(name: string): number {
  const [year, month, day, hour, minute, second] = /^(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)$/.exec(name)!.slice(1).map(Number)
  return Date.UTC(year!, month! - 1, day, hour, minute, second)
}

/** Old folders vanish bit by bit, which leaves short runs. The long one ends at the newest scan. */
function endOfLongestRun(folders: number[]): number | null {
  const present = new Set(folders)
  let best: { end: number; length: number } | null = null
  for (const first of folders) {
    if (present.has(first === 1 ? LAST_FOLDER : first - 1)) continue
    let end = first
    let length = 1
    for (; present.has(following(end)); length++) end = following(end)
    if (!best || length >= best.length) best = { end, length }
  }
  return best?.end ?? null // Null when all numbers are in use.
}

/**
 * For when leftovers join on to the newest folder and hide where it ends. Going up through
 * the numbers, times rise to the newest, then drop to the oldest and rise again.
 */
async function searchNewest(folders: number[], probe: (folder: number) => Promise<number>): Promise<void> {
  const first = await probe(folders[0]!)
  let low = 0
  let high = folders.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((await probe(folders[middle]!)) >= first) low = middle
    else high = middle - 1
  }
}
