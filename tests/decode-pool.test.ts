import { EventEmitter } from 'node:events'
import type { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DecodePool, DecoderStoppedError } from '../src/main/decode-pool'
import type { Job } from '../src/main/decode-worker'

/** A Level 2 container with `count` one-byte records. */
function file(count = 6): Uint8Array {
  const out = new Uint8Array(24 + count * 5)
  out.set(new TextEncoder().encode('AR2V0006.001'))
  out.set(new TextEncoder().encode('KTLX'), 20)
  const v = new DataView(out.buffer)
  for (let i = 0; i < count; i++) { v.setInt32(24 + i * 5, 1); out[28 + i * 5] = i }
  return out
}

class FakeWorker extends EventEmitter {
  jobs: Job[] = []
  terminated = false
  constructor(private readonly behave: (w: FakeWorker, job: Job) => void) { super() }
  postMessage({ job }: { job: Job }, _given?: unknown[]) { this.jobs.push(job); this.behave(this, job) }
  reply(message: { value?: unknown; error?: string }) { queueMicrotask(() => this.emit('message', message)) }
  terminate() { this.terminated = true; queueMicrotask(() => this.emit('exit', 1)); return Promise.resolve(1) }
}
const works = (w: FakeWorker, job: Job) =>
  w.reply({ value: job.kind === 'inflate' ? job.records.map((r) => Uint8Array.from(r)) : { startMs: 7, tilts: [], order: job.kind === 'assemble' ? job.inflated.map((r) => r[0]) : [] } })
const hangs = () => {}

function pool(behaviors: ((w: FakeWorker, job: Job) => void)[], size = 2) {
  const made: FakeWorker[] = []
  const p = new DecodePool(() => {
    const w = new FakeWorker(behaviors[made.length] ?? works)
    made.push(w)
    return w as unknown as Worker
  }, size, 1000, 250)
  return { p, made }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('DecodePool', () => {
  it('shares out the records and puts them back in file order', async () => {
    const { p, made } = pool([])
    expect(await p.decode(file(7))).toMatchObject({ startMs: 7, order: [0, 1, 2, 3, 4, 5, 6] })
    expect(made).toHaveLength(2)
  })

  it('passes on a decoding error as an ordinary error and keeps the worker', async () => {
    const { p, made } = pool([(w, job) => (job.kind === 'inflate' ? w.reply({ error: 'Bad block CRC' }) : works(w, job))], 1)
    const failure = await p.decode(file()).catch((e: unknown) => e)
    expect(failure).toMatchObject({ message: 'Bad block CRC' })
    expect(failure).not.toBeInstanceOf(DecoderStoppedError)
    expect(made[0]!.terminated).toBe(false)
  })

  it('stops a worker that never answers, says so, and works again with a new one', async () => {
    const { p, made } = pool([hangs], 1)
    const failed = expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    await vi.advanceTimersByTimeAsync(1001)
    await failed
    expect(made[0]!.terminated).toBe(true)
    await expect(p.decode(file())).resolves.toMatchObject({ startMs: 7 })
    expect(made).toHaveLength(2)
  })

  it('does not let one stuck scan fail the next one waiting behind it', async () => {
    const { p } = pool([hangs], 1)
    const stuck = expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    const next = expect(p.decode(file())).resolves.toMatchObject({ startMs: 7 })
    await vi.advanceTimersByTimeAsync(1001)
    await Promise.all([stuck, next])
  })

  it('reports a crashed worker as stopped, not as a bad file', async () => {
    const { p } = pool([(w) => queueMicrotask(() => { w.emit('error', new Error('out of memory')); w.emit('exit', 1) })], 1)
    await expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    await expect(p.decode(file())).resolves.toMatchObject({ startMs: 7 })
  })

  it('never starts cancelled work that is still waiting', async () => {
    const { p, made } = pool([hangs], 1)
    const stuck = p.decode(file()).catch(() => {})
    const stop = new AbortController()
    const cancelled = expect(p.decode(file(), stop.signal)).rejects.toMatchObject({ name: 'AbortError' })
    stop.abort()
    await vi.advanceTimersByTimeAsync(1001)
    await Promise.all([stuck, cancelled])
    expect(made.flatMap((w) => w.jobs)).toHaveLength(1)
  })

  it('fails waiting work when closed, and leaves no timer or worker running', async () => {
    const { p, made } = pool([hangs], 1)
    const a = expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    const b = expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    p.close()
    await Promise.all([a, b])
    expect(made).toHaveLength(1)
    expect(made[0]!.terminated).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('recovers when a worker cannot be started or cannot be given work', async () => {
    let broken = true
    const workers: FakeWorker[] = []
    const p = new DecodePool(() => {
      if (broken) throw new Error('ERR_WORKER_INIT_FAILED')
      const w = new FakeWorker(works)
      workers.push(w)
      return w as unknown as Worker
    }, 2, 1000)
    const both = [p.decode(file()), p.decode(file())].map((d) => d.catch((e: unknown) => e))
    for (const failure of await Promise.all(both)) expect(failure).toBeInstanceOf(DecoderStoppedError)
    expect(vi.getTimerCount()).toBe(0)
    broken = false
    await expect(p.decode(file())).resolves.toMatchObject({ startMs: 7 })
    workers[0]!.postMessage = () => { throw new Error('DataCloneError') }
    await expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    expect(vi.getTimerCount()).toBe(0)
    await expect(p.decode(file())).resolves.toMatchObject({ startMs: 7 })
  })

  it('frees a stuck worker soon after its scan is no longer wanted', async () => {
    const { p, made } = pool([hangs], 1)
    const stop = new AbortController()
    const old = p.decode(file(), stop.signal).catch((e: unknown) => e)
    let next: unknown
    void p.decode(file()).then((v) => (next = v))
    stop.abort()
    await vi.advanceTimersByTimeAsync(260)
    expect(await old).toBeInstanceOf(Error)
    expect(made[0]!.terminated).toBe(true)
    expect(next).toMatchObject({ startMs: 7 })
  })

  it('keeps a healthy worker when its scan is no longer wanted', async () => {
    const { p, made } = pool([(w, job) => void setTimeout(() => works(w, job), 100)], 1)
    const stop = new AbortController()
    const old = p.decode(file(), stop.signal).catch((e: unknown) => e)
    stop.abort()
    await vi.advanceTimersByTimeAsync(500)
    await old
    expect(made).toHaveLength(1)
    expect(made[0]!.terminated).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ignores a late answer from a worker it gave up on', async () => {
    const { p, made } = pool([hangs, hangs], 1)
    const first = p.decode(file()).catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(1001)
    await first
    let second = 'waiting'
    p.decode(file()).then(() => (second = 'answered'), () => (second = 'failed'))
    made[0]!.emit('message', { value: [Uint8Array.of(1)] })
    await vi.advanceTimersByTimeAsync(10)
    expect(second).toBe('waiting')
    p.close()
  })

  it('refuses work after it was closed', async () => {
    const { p, made } = pool([], 2)
    p.close()
    await expect(p.decode(file())).rejects.toBeInstanceOf(DecoderStoppedError)
    expect(made).toHaveLength(0)
  })
})

it('spreads single jobs over the workers', async () => {
  const { p, made } = pool([hangs, hangs], 2)
  const both = [p.work<'digital'>({ kind: 'digital', file: new Uint8Array(1) }), p.work<'digital'>({ kind: 'digital', file: new Uint8Array(1) })]
  expect(made).toHaveLength(2)
  for (const w of made) w.reply({ value: 7 })
  expect(await Promise.all(both)).toEqual([7, 7])
})

it('copies what a job holds, and gives away only the unpacked records of a scan', async () => {
  const { p, made } = pool([], 1)
  const given: unknown[][] = []
  const first = p.decode(file())
  const send = made[0]!.postMessage.bind(made[0])
  made[0]!.postMessage = (message, list: unknown[] = []) => { given.push([message.job.kind, list.length]); send(message) }
  await first
  await p.work<'live'>({ kind: 'live', pieces: [new Uint8Array(9)], known: { circles: 0, finished: false } })
  expect(given).toEqual([['assemble', 6], ['live', 0]])
})

it('stops workers that have had nothing to do for a while, and starts new ones when needed', async () => {
  const made: FakeWorker[] = []
  const p = new DecodePool(() => {
    const w = new FakeWorker((me) => me.reply({ value: { tilt: null } }))
    made.push(w)
    return w as unknown as Worker
  }, 1, 1000, 250, 5000)
  const go = () => p.work<'digital'>({ kind: 'digital', file: new Uint8Array(1) })
  await go()
  await vi.advanceTimersByTimeAsync(4000)
  await go()
  await vi.advanceTimersByTimeAsync(4000)
  expect(made.map((w) => w.terminated)).toEqual([false])
  await vi.advanceTimersByTimeAsync(2000)
  expect(made.map((w) => w.terminated)).toEqual([true])
  expect(await go()).toEqual({ tilt: null })
  expect(made).toHaveLength(2)
})
