import { parentPort } from 'node:worker_threads'
import { decodeInflated } from '../core/level2/messages'
import { inflateRecord, splitRecords } from '../core/level2/records'
import { decodeDigital, type DigitalProduct } from '../core/level3/digital'
import { completeTilts, newLiveCache, type LiveTilts } from '../core/live-scan'
import { make, pictures, type FromScan, type Recipe, type ScanParts } from '../core/products/make'
import { assertUsable, buildTilts, velocitiesOf } from '../core/tilts'
import type { MomentSweep, Volume } from '../core/types'

export type Job =
  | { kind: 'inflate'; records: Uint8Array[] }
  | { kind: 'assemble'; site: string; startMs: number; inflated: Uint8Array[] }
  /** Pictures of a past scan, near one angle. `elevM` is the height of the site, for scans that do not give one. */
  | { kind: 'past'; file: Uint8Array; products: FromScan[]; elevationDeg: number; far: boolean; elevM: number }
  | { kind: 'make'; recipe: Recipe }
  | { kind: 'digital'; file: Uint8Array }
  /** `known`: what the last answer about this scan was. */
  | { kind: 'live'; pieces: Uint8Array[]; known: LiveProgress }

export interface LiveProgress { circles: number; finished: boolean }
export interface DecodedScan extends ScanParts {
  startMs: number
  antennaM?: number
}
export interface PastPictures {
  /** Null where the scan has no such picture. */
  sweeps: Partial<Record<FromScan, MomentSweep | null>>
  antennaM?: number
}
export interface Results {
  inflate: Uint8Array[]
  assemble: DecodedScan
  past: PastPictures
  make: MomentSweep
  digital: DigitalProduct
  /** Null when no circle has been completed since. */
  live: LiveTilts | null
}

/** Pieces of the scan being made come one by one. What was read of it stays here. */
const live = newLiveCache()

const sweepsOf = ({ tilts, velocities }: ScanParts) => [...tilts.flatMap((t) => [...Object.values(t.byMoment), ...(t.firstRef ? [t.firstRef] : [])]), ...velocities]
const buffersOf = (sweeps: (MomentSweep | null)[]) => sweeps.flatMap((s) => (s ? [s.raw.buffer as ArrayBuffer] : []))
const heightOf = ({ antennaM }: { antennaM?: number }) => (antennaM === undefined ? {} : { antennaM })

function usable(volume: Volume): DecodedScan {
  const tilts = buildTilts(volume)
  assertUsable(volume, tilts)
  return { startMs: volume.startMs, tilts, velocities: velocitiesOf(volume.sweeps), ...heightOf(volume) }
}

function run(job: Job): { value: unknown; buffers: ArrayBuffer[] } {
  switch (job.kind) {
    case 'inflate': {
      const value = job.records.map(inflateRecord)
      return { value, buffers: value.map((v) => v.buffer as ArrayBuffer) }
    }
    case 'assemble': {
      const value = usable(decodeInflated(job.site, job.startMs, job.inflated))
      return { value, buffers: buffersOf(sweepsOf(value)) }
    }
    case 'past': {
      const { icao, startMs, records } = splitRecords(job.file)
      const scan = usable(decodeInflated(icao, startMs, records.map(inflateRecord)))
      const sweeps = pictures(job.products, scan, job.elevationDeg, job.far, (scan.antennaM ?? job.elevM) / 1000)
      return { value: { sweeps, ...heightOf(scan) }, buffers: buffersOf(Object.values(sweeps)) }
    }
    case 'make': {
      const value = make(job.recipe)
      return { value, buffers: buffersOf([value]) }
    }
    case 'digital': {
      const value = decodeDigital(job.file)
      return { value, buffers: buffersOf([value.sweep]) }
    }
    case 'live': {
      const done = completeTilts(job.pieces, live)
      if (done.circles === job.known.circles && done.finished === job.known.finished) return { value: null, buffers: [] }
      // Copied here, where nobody waits. The cache needs its own sweeps again for the next piece.
      const value = structuredClone(done)
      return { value, buffers: buffersOf(sweepsOf(value)) }
    }
  }
}

parentPort!.on('message', ({ job }: { job: Job }) => {
  try {
    const { value, buffers } = run(job)
    parentPort!.postMessage({ value }, [...new Set(buffers)])
  } catch (error) {
    // Out of memory says nothing about the scan. Let it stop this worker, so a new one tries again.
    if (error instanceof RangeError && /allocation failed/i.test(error.message)) throw error
    parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
})
