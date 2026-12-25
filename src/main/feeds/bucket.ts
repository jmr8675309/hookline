const REQUEST = { headers: { 'User-Agent': 'hookline-dev' }, redirect: 'error' } as const
/** A full day is about 600 keys, so this only stops a listing that never ends. */
const MAX_PAGES = 50
const LIST_TIMEOUT_MS = 15_000

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, url: URL) {
    super(`HTTP ${status} from ${url.host}${url.pathname}`)
    this.status = status
  }
}

export interface FeedOptions {
  fetch?: typeof globalThis.fetch
  /** Cancels the request. The promise then rejects with the signal's reason. */
  signal?: AbortSignal
  /** Per request, including its body. Rejects with a `TimeoutError`. */
  timeoutMs?: number
}

export interface ListOptions extends FeedOptions {
  /** Gets the Date header of each reply, to check the PC's clock against. */
  onReplyDate?: (date: string | null) => void
}

export async function request<T>(
  url: URL,
  defaultTimeoutMs: number,
  options: FeedOptions,
  readBody: (response: Response) => Promise<T>,
  headers: Record<string, string> = {}
): Promise<T> {
  const timeout = AbortSignal.timeout(options.timeoutMs ?? defaultTimeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    ...REQUEST,
    headers: { ...REQUEST.headers, ...headers },
    signal,
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new HttpError(response.status, url)
  }
  return readBody(response)
}

/** Every file whose name starts with `prefix`, in one public S3 bucket. */
export async function listKeys(bucket: string, prefix: string, options: ListOptions = {}): Promise<string[]> {
  const keys: string[] = []
  let token: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const url = new URL(bucket)
    url.searchParams.set('list-type', '2')
    url.searchParams.set('prefix', prefix)
    if (token !== undefined) url.searchParams.set('continuation-token', token)

    const xml = await request(url, LIST_TIMEOUT_MS, options, (response) => {
      options.onReplyDate?.(response.headers.get('date'))
      return response.text()
    })
    if (!xml.includes('<ListBucketResult')) throw new Error(`Reply for ${prefix} is not a bucket listing`)
    const more = elementTexts(xml, 'IsTruncated')[0]
    if (!xml.trimEnd().endsWith('</ListBucketResult>') || (more !== 'true' && more !== 'false')) {
      throw new Error(`Bucket listing for ${prefix} arrived incomplete`)
    }
    keys.push(...elementTexts(xml, 'Key'))
    if (more === 'false') return keys
    token = elementTexts(xml, 'NextContinuationToken')[0]
    if (!token) throw new Error(`Bucket listing for ${prefix} is cut off with no way to continue`)
  }
  throw new Error(`Bucket listing for ${prefix} ran past ${MAX_PAGES} pages`)
}

/** Enough XML for S3 listings, whose text elements hold no child elements. */
function elementTexts(xml: string, name: string): string[] {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
  return Array.from(xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, 'g')), (match) =>
    match[1]!.replace(/&(amp|lt|gt|quot|apos);/g, (_, entity: string) => entities[entity]!)
  )
}
