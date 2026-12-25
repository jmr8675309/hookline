/** What the main process and the worker that reads the files tell each other. Apart, so that only the worker loads the large library. */
import type { SatelliteBand } from './satellite'

export const BLOCK_BYTES = 16 * 1024
/** Parts of a file by number: 0 is the first 16 KB, 1 the next. */
export type Blocks = ReadonlyMap<number, Uint8Array>
/** A result, or the blocks that are still missing for it. */
export type Answer<T> = { value: T } | { need: number[] }

/** Number of each band on the camera (ABI): 10.3, 6.2 and 0.64 micrometers. */
export const CHANNELS: Record<SatelliteBand, number> = { IR: 13, VAPOR: 8, VISIBLE: 2 }

export interface Place { lat: number; lon: number; radiusKm: number }
export type Job = ({ kind: 'image'; band: SatelliteBand } & Place) | { kind: 'flashes' }
/** A job, and the part of the file that is here. */
export interface Question { job: Job; size: number; blocks: Blocks }
