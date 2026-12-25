/** Reads what a job needs out of a large NetCDF file in a bucket, without downloading the rest. */
import type { Worker } from 'node:worker_threads'
import { BLOCK_BYTES, type Answer, type Job, type Question } from '../../core/goes-job'
import type { Flash, SatelliteImage } from '../../core/satellite'
import { HttpError, request, type FeedOptions } from './bucket'
import { UnreadableError, blameFile, errorOf, type Failure } from './unreadable'

const PART_TIMEOUT_MS = 30_000
/** The descriptions at the start of a picture take up to about 100 KB. Lightning files are about 0.3 MB and fit whole. */
const HEAD_BYTES: Record<Job['kind'], number> = { image: 128 * 1024, flashes: 1024 * 1024 }
/** Blocks this few apart are fetched in one request: 64 KB cost less time than another request. */
const BRIDGE = 4
/** Real files need 3 or 4. */
const MAX_ROUNDS = 12
const CONNECTIONS = 6
/** Reading takes well under a second, so a job this slow is stuck. */
const LIMIT_MS = 15_000

type Result = SatelliteImage | Flash[] | null
export type Ask = (question: Question) => Promise<Answer<Result>>
/** Lends out something that reads files, for as long as `use` runs. */
export type WithReader = <T>(use: (ask: Ask) => Promise<T>, signal?: AbortSignal) => Promise<T>

/** Without a worker. Loaded late, because the library is large. */
export const inPlace: WithReader = async (use) => {
  const { answer } = await import('../../core/goes-files')
  return use((question) => answer(question).catch(blameFile))
}

/** Rejects with an UnreadableError when the file arrived but is no good. */
export async function readRemote(url: URL, job: Job, ask: Ask, options: FeedOptions): Promise<Result> {
  const blocks = new Map<number, Uint8Array>()
  let size = 0
  let need = Array.from({ length: HEAD_BYTES[job.kind] / BLOCK_BYTES }, (_, n) => n)
  for (let round = 0; round < MAX_ROUNDS; round++) {
    await eachOf(join(need), CONNECTIONS, async ([from, to]) => {
      const part = await fetchPart(url, from * BLOCK_BYTES, (to + 1) * BLOCK_BYTES, options)
      size = part.size
      for (let n = from; (n - from) * BLOCK_BYTES < part.bytes.length; n++) {
        blocks.set(n, part.bytes.subarray((n - from) * BLOCK_BYTES, (n - from + 1) * BLOCK_BYTES))
      }
    })
    options.signal?.throwIfAborted()
    const reply = await ask({ job, size, blocks })
    if ('value' in reply) return reply.value
    need = reply.need
  }
  throw new UnreadableError('Satellite file could not be read in parts')
}

/** Runs `work` for each item, a few at a time. */
export async function eachOf<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  const left = items.values()
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { for (const item of left) await work(item) }))
}

function join(blocks: number[]): [from: number, to: number][] {
  const runs: [number, number][] = []
  for (const n of blocks) {
    const last = runs.at(-1)
    if (last && n - last[1] <= BRIDGE) last[1] = n
    else runs.push([n, n])
  }
  return runs
}

/** The bucket now and then drops a connection. Asking again at once then helps. */
export const twice = <T>(get: () => Promise<T>, signal?: AbortSignal): Promise<T> =>
  get().catch((error: unknown) => {
    if (!(error instanceof TypeError) || signal?.aborted) throw error
    return get()
  })

async function fetchPart(url: URL, from: number, end: number, options: FeedOptions): Promise<{ size: number; bytes: Uint8Array }> {
  return twice(() => request(url, PART_TIMEOUT_MS, options, async (response) => {
    const [, first, last, size] = (/^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '') ?? []).map(Number)
    if (response.status !== 206 || first !== from || last !== Math.min(end, size!) - 1) {
      await response.body?.cancel()
      throw new Error('Satellite download does not give the part asked for')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== last - from + 1) throw new Error(`Satellite download stopped early: ${bytes.length} of ${last - from + 1} bytes`)
    return { size: size!, bytes }
  }, { Range: `bytes=${from}-${end - 1}` }), options.signal).catch((error: unknown) => {
    // An empty file has no first byte to send.
    throw from === 0 && error instanceof HttpError && error.status === 416 ? new UnreadableError('Satellite file is empty') : error
  })
}

/** Reads in at most `count` workers (satellite-worker.ts) at a time. Each is stopped after its task, which gives its memory back. */
export function inWorkers(create: () => Worker, count = 3, limitMs = LIMIT_MS): WithReader {
  let running = 0
  const waiting: (() => void)[] = []
  return async (use, signal) => {
    // A task that ends hands its place to the next one waiting.
    if (running < count) running++
    else await new Promise<void>((go, stop) => {
      waiting.push(go)
      signal?.addEventListener('abort', () => {
        const place = waiting.indexOf(go)
        if (place < 0) return
        waiting.splice(place, 1)
        stop(signal.reason)
      }, { once: true })
    })
    let worker: Worker | undefined
    try {
      signal?.throwIfAborted()
      worker = create()
      return await use(oneByOne(worker, limitMs, signal))
    } finally {
      void worker?.terminate()
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

function oneByOne(worker: Worker, limitMs: number, signal: AbortSignal | undefined): Ask {
  let before: Promise<unknown> = Promise.resolve()
  let broken: Error | undefined
  // Without a listener an error between two questions would end the app.
  worker.on('error', (error) => { broken = error })
  const one: Ask = (question) => new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    if (broken) throw broken
    const end = (settle: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      worker.off('message', reply).off('error', fail).off('exit', stopped)
      settle()
    }
    const fail = (reason: unknown) => end(() => reject(reason))
    const cancel = () => fail(signal!.reason)
    const stopped = () => fail(new Error('Reading the satellite file stopped'))
    const reply = (message: Answer<Result> | Failure) => ('error' in message ? fail(errorOf(message)) : end(() => resolve(message)))
    const timer = setTimeout(() => fail(new Error('Reading the satellite file took too long')), limitMs)
    signal?.addEventListener('abort', cancel)
    worker.on('message', reply).on('error', fail).on('exit', stopped)
    worker.postMessage(question)
  })
  return (question) => {
    const answer = before.then(() => one(question))
    before = answer.catch(() => {})
    return answer
  }
}
