import type { Worker } from 'node:worker_threads'
import { splitRecords } from '../core/level2/records'
import type { DecodedScan, Job, Results } from './decode-worker'

/** A whole scan takes about a second, so a job this slow is stuck. */
const LIMIT_MS = 30_000
/** How long a job may still run once nobody wants its result. */
const UNWANTED_LIMIT_MS = 2000

/** The decoder crashed or hung. This says nothing about whether the scan is good. */
export class DecoderStoppedError extends Error {
  override name = 'DecoderStoppedError'
}


interface Task {
  job: Job
  signal: AbortSignal | undefined
  done: (value: unknown) => void
  fail: (error: unknown) => void
}

/** One worker, started when first needed, doing one job at a time. */
interface Slot {
  worker: Worker | null
  busy: Task | null
  timer: ReturnType<typeof setTimeout> | undefined
  /** Stops listening for the running job being cancelled. */
  unwatch: () => void
  queue: Task[]
}

/** Unpacks and decodes scans on background threads, so the window never waits. */
export class DecodePool {
  private readonly slots: Slot[]
  private closed = false

  constructor(
    private readonly create: () => Worker,
    size: number,
    private readonly limitMs = LIMIT_MS,
    private readonly unwantedLimitMs = UNWANTED_LIMIT_MS,
    /** Workers hold on to much memory. After this long without work they are stopped. */
    private readonly idleMs = Infinity
  ) {
    this.slots = Array.from({ length: size }, () => ({ worker: null, busy: null, timer: undefined, unwatch: () => {}, queue: [] }))
  }

  async decode(file: Uint8Array, signal?: AbortSignal): Promise<DecodedScan> {
    const { icao, startMs, records } = splitRecords(file)
    const size = this.slots.length
    const shares = await Promise.all(
      this.slots.map((slot, n) =>
        this.run(slot, { kind: 'inflate', records: records.filter((_r, i) => i % size === n) }, signal)
      )
    )
    const inflated = records.map((_r, i) => shares[i % size]![Math.floor(i / size)]!)
    return this.run(this.slots[0]!, { kind: 'assemble', site: icao, startMs, inflated }, signal)
  }

  /** One job on one thread, so that many can be done side by side. What the job holds is copied. */
  work<K extends Job['kind']>(job: Extract<Job, { kind: K }>, signal?: AbortSignal): Promise<Results[K]> {
    const load = (slot: Slot) => slot.queue.length + (slot.busy ? 1 : 0)
    return this.run<K>(this.slots.reduce((least, s) => (load(s) < load(least) ? s : least)), job, signal)
  }

  close(): void {
    this.closed = true
    for (const slot of this.slots) {
      for (const task of slot.queue.splice(0)) task.fail(new DecoderStoppedError('The app is closing'))
      if (slot.worker) this.lose(slot, slot.worker, 'The app is closing')
    }
  }

  private run<K extends Job['kind']>(slot: Slot, job: Extract<Job, { kind: K }>, signal: AbortSignal | undefined): Promise<Results[K]> {
    if (this.closed) return Promise.reject(new DecoderStoppedError('The app is closing'))
    return new Promise((done, fail) => {
      slot.queue.push({ job, signal, done: done as (value: unknown) => void, fail })
      this.next(slot)
    })
  }

  private next(slot: Slot): void {
    while (!slot.busy) {
      const task = slot.queue.shift()
      if (!task) return this.rest(slot)
      if (task.signal?.aborted) {
        task.fail(task.signal.reason)
        continue
      }
      let worker: Worker
      try {
        worker = slot.worker ??= this.start(slot)
      } catch (error) {
        task.fail(new DecoderStoppedError(`The decoder could not start: ${String(error)}`))
        continue
      }
      slot.busy = task
      this.limit(slot, worker, this.limitMs)
      const { job, signal } = task
      const unwanted = () => this.limit(slot, worker, this.unwantedLimitMs)
      signal?.addEventListener('abort', unwanted)
      slot.unwatch = () => signal?.removeEventListener('abort', unwanted)
      const buffers = job.kind === 'assemble' ? job.inflated.map((r) => r.buffer as ArrayBuffer) : []
      try {
        worker.postMessage({ job }, [...new Set(buffers)])
      } catch (error) {
        this.lose(slot, worker, `The decoder could not be given work: ${String(error)}`)
      }
    }
  }

  private rest(slot: Slot): void {
    clearTimeout(slot.timer)
    const { worker } = slot
    if (worker && this.idleMs < Infinity) slot.timer = setTimeout(() => this.lose(slot, worker, 'Not needed'), this.idleMs)
  }

  private limit(slot: Slot, worker: Worker, ms: number): void {
    clearTimeout(slot.timer)
    slot.timer = setTimeout(() => this.lose(slot, worker, 'The decoder took too long'), ms)
  }

  private start(slot: Slot): Worker {
    const worker = this.create()
    worker.on('message', ({ value, error }: { value?: unknown; error?: string }) => {
      if (slot.worker !== worker) return // A late reply from a worker we gave up on.
      const task = this.release(slot)
      if (error !== undefined) task?.fail(new Error(error))
      else task?.done(value)
      this.next(slot)
    })
    worker.on('error', (error) => this.lose(slot, worker, `The decoder crashed: ${error.message}`))
    worker.on('exit', () => this.lose(slot, worker, 'The decoder stopped'))
    return worker
  }

  /** Gives up on a worker. The next job starts a new one. */
  private lose(slot: Slot, worker: Worker, reason: string): void {
    if (slot.worker !== worker) return
    slot.worker = null
    void worker.terminate()
    this.release(slot)?.fail(new DecoderStoppedError(reason))
    this.next(slot)
  }

  private release(slot: Slot): Task | null {
    clearTimeout(slot.timer)
    slot.unwatch()
    const task = slot.busy
    slot.busy = null
    return task
  }
}
