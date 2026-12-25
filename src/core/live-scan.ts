/** Turns the pieces of a scan that is still being made into the tilts that are done. */
import { decodeInflated } from './level2/messages'
import { inflateRecord, nexradTimeMs, splitRecords } from './level2/records'
import { buildTilts, velocitiesOf } from './tilts'
import type { Moment, MomentSweep, Tilt } from './types'

/** The volume header at the start of the first piece. */
const HEADER_BYTES = 24
const PREFIX_BYTES = 12
const MESSAGE_HEADER_BYTES = 16
const FRAME_BYTES = 2432
const RADIAL_TYPE = 31
/** Up to where a radial's own header is read here. */
const RADIAL_START_BYTES = 24
/** Radial status codes: beginning of an elevation, of a scan, and of the last elevation. */
const BEGINS: readonly number[] = [0, 3, 5]
const ENDS_ELEVATION = 2
const ENDS_SCAN = 4
/** A longer stop within a circle means that its two parts do not belong together. */
const MAX_PAUSE_MS = 30_000
/** Real circles have exactly 360 or 720 beams. */
const WHOLE_CIRCLE_DEG = 360 * 0.98

/** Tilts of two scans are the same when this close. As in tilts.ts, but measured angles count too. */
const SAME_PLANNED_DEG = 0.02
const SAME_MEASURED_DEG = 0.1
const EPSILON_DEG = 1e-6
/** The slowest scans take 10 minutes, so a sweep this much older is from before an outage. */
const MAX_AGE_MS = 30 * 60_000

/** One turn of the dish that has not ended yet. */
interface Circle {
  elevationNumber: number
  /** Messages, still encoded. */
  parts: Uint8Array[]
  degrees: number
  lastMs: number
  /** The radar stopped within it. */
  broken: boolean
}

/**
 * What has been read of one scan, so that each call only unpacks the new pieces.
 * Keep one per radar. It starts over by itself when the pieces are of another scan.
 * It shares its sweeps with the tilts it returned: do not transfer their buffers to another thread.
 */
export interface LiveCache {
  pieces: Uint8Array[]
  headerMs: number
  /** Everything before the first beam. Holds the plan of the scan. */
  head: Uint8Array[]
  circle: Circle | null
  /** Whether the first beam has come. */
  begun: boolean
  startMs: number | null
  antennaM: number | undefined
  sweeps: MomentSweep[]
  circles: number
  finished: boolean
  /** A piece could not be read. What comes after it cannot be placed. */
  damaged: boolean
}

export interface LiveTilts {
  startMs: number
  antennaM?: number
  tilts: Tilt[]
  /** All velocity sweeps so far, also the ones that were repeated since. */
  velocities: MomentSweep[]
  /** How many circles have been completed. When this has not changed, neither have the tilts. */
  circles: number
  /** Whether the radar marked the end of the scan. */
  finished: boolean
}

export const newLiveCache = (): LiveCache => ({
  pieces: [], headerMs: 0, head: [], circle: null, begun: false, startMs: null, antennaM: undefined, sweeps: [], circles: 0, finished: false, damaged: false,
})

/** The tilts of which a whole circle has arrived. Throws when the first piece is not the start of a scan. */
export function completeTilts(pieces: readonly Uint8Array[], cache: LiveCache = newLiveCache()): LiveTilts {
  const usable = cache.pieces.length > 0 && cache.pieces.length <= pieces.length && cache.pieces.every((p, i) => sameBytes(p, pieces[i]!)) && cache.sweeps.every(isWithUs)
  if (!usable) Object.assign(cache, newLiveCache(), { headerMs: splitRecords((pieces[0] ?? new Uint8Array()).subarray(0, HEADER_BYTES)).startMs })
  for (const piece of pieces.slice(cache.pieces.length)) {
    const isFirst = cache.pieces.length === 0
    cache.pieces.push(piece)
    if (cache.damaged || cache.finished) continue
    try {
      for (const record of splitRecords(isFirst ? piece : withHeader(pieces[0]!, piece)).records) readRecord(cache, inflateRecord(record))
    } catch {
      cache.damaged = true // The circles before it are still good.
      cache.circle = null
    }
  }
  const { startMs, headerMs, antennaM, sweeps, circles, finished } = cache
  return {
    startMs: startMs ?? headerMs, ...(antennaM === undefined ? {} : { antennaM }),
    tilts: buildTilts({ site: '', startMs: 0, finished, sweeps }), velocities: velocitiesOf(sweeps), circles, finished,
  }
}

/** An array that was transferred to another thread is empty here. */
const isWithUs = (s: MomentSweep): boolean => s.raw.length === s.azimuthsDeg.length * s.gateCount

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Only the first piece has the header that every file must start with. */
function withHeader(first: Uint8Array, piece: Uint8Array): Uint8Array {
  const file = new Uint8Array(HEADER_BYTES + piece.length)
  file.set(first.subarray(0, HEADER_BYTES))
  file.set(piece, HEADER_BYTES)
  return file
}

/** Cuts a record where circles begin and end, and decodes each circle once it is whole. */
function readRecord(cache: LiveCache, record: Uint8Array): void {
  const view = new DataView(record.buffer, record.byteOffset, record.byteLength)
  let from = 0 // Where the part begins that has not been handed out yet.
  const cut = (at: number): void => {
    const parts = cache.circle?.parts ?? (cache.begun ? null : cache.head)
    if (at > from) parts?.push(record.subarray(from, at))
    from = at
  }
  for (let pos = 0; pos < record.length; ) {
    const header = pos + PREFIX_BYTES
    if (header + MESSAGE_HEADER_BYTES > record.length) throw new Error('A message header is cut off')
    if (view.getUint8(header + 3) !== RADIAL_TYPE) {
      pos += FRAME_BYTES
      continue
    }
    const body = header + MESSAGE_HEADER_BYTES
    const end = header + view.getUint16(header) * 2
    if (end > record.length || end < body + RADIAL_START_BYTES) throw new Error('A radial is cut off')
    const timeMs = nexradTimeMs(view.getUint16(body + 8), view.getUint32(body + 4))
    const status = view.getUint8(body + 21)
    const elevationNumber = view.getUint8(body + 22)

    if (BEGINS.includes(status) || cache.circle?.elevationNumber !== elevationNumber) {
      cut(pos)
      close(cache)
      cache.begun = true
      cache.circle = { elevationNumber, parts: [], degrees: 0, lastMs: timeMs, broken: false }
    }
    const circle = cache.circle!
    circle.degrees += view.getUint8(body + 20) === 1 ? 0.5 : 1
    if (Math.abs(timeMs - circle.lastMs) > MAX_PAUSE_MS) circle.broken = true
    circle.lastMs = timeMs
    pos = end
    if (status === ENDS_ELEVATION || status === ENDS_SCAN) {
      cut(pos)
      close(cache)
      if (status === ENDS_SCAN) {
        cache.finished = true
        return
      }
    }
  }
  cut(record.length)
}

function close(cache: LiveCache): void {
  const { circle } = cache
  cache.circle = null
  if (!circle || circle.broken || circle.degrees < WHOLE_CIRCLE_DEG) return
  const volume = decodeInflated('', cache.headerMs, [...cache.head, ...circle.parts])
  cache.startMs ??= volume.startMs
  cache.antennaM ??= volume.antennaM
  cache.sweeps.push(...volume.sweeps)
  cache.circles++
}

/**
 * The newest sweep of each tilt and product: from the scan being made where it has one,
 * otherwise from the scan before. Tilts that only the scan before has are kept until the
 * new scan is `finished`, because only then is it sure that they will not come again.
 */
export function mergeTilts(newer: Tilt[], older: Tilt[], finished = false): Tilt[] {
  if (finished) return newer
  const sweepsOf = (t: Tilt) => Object.values(t.byMoment)
  const latestMs = Math.max(-Infinity, ...newer.flatMap(sweepsOf).map((s) => s.startMs))
  const merged = newer.map((t): Tilt => ({ ...t, byMoment: { ...t.byMoment } }))
  const alone: Tilt[] = []
  for (const old of older) {
    const recent = Object.entries(old.byMoment).filter(([, s]) => latestMs - s.startMs <= MAX_AGE_MS) as [Moment, MomentSweep][]
    if (recent.length === 0) continue
    const same = nearest(merged, old)
    if (!same) {
      alone.push({ ...old, byMoment: Object.fromEntries(recent) })
      continue
    }
    // Not by time: after a restart the clock of the new scan can be behind.
    for (const [moment, sweep] of recent) same.byMoment[moment] ??= sweep
  }
  return [...merged, ...alone].sort((a, b) => a.elevationDeg - b.elevationDeg || Number(a.far ?? false) - Number(b.far ?? false))
}

/** The tilt that is the same as this one, if any. */
function nearest(tilts: Tilt[], tilt: Tilt): Tilt | null {
  const planned = (t: Tilt) => Object.values(t.byMoment).some((s) => s.plannedDeg !== undefined)
  const off = (t: Tilt) => Math.abs(t.elevationDeg - tilt.elevationDeg)
  const best = tilts.filter((t) => t.far === tilt.far).reduce<Tilt | null>((held, t) => (held && off(held) <= off(t) ? held : t), null)
  if (!best) return null
  return off(best) <= (planned(best) && planned(tilt) ? SAME_PLANNED_DEG : SAME_MEASURED_DEG) + EPSILON_DEG ? best : null
}
