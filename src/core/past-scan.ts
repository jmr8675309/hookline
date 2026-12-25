/**
 * Pictures of one past scan, for a loop.
 *
 * A Level 2 file packs its records one by one, and says nothing about what is in them: which
 * turn of the dish a record holds is only known once it is unpacked. Whether the scan can be
 * shown at all (the radar finished it, without a break) also takes every radial. So a scan is
 * read whole the first time. That reading leaves a small index of where its tilts are, and with
 * it any later reading unpacks only the records it needs.
 */
import { decodeCuts, type Cut } from './level2/messages'
import { inflateRecord, splitRecords } from './level2/records'
import { isMade, isWholeScan, pictures, type FromScan } from './products/make'
import { SAME_VIEW_DEG, assertUsable, buildTilts, velocitiesOf } from './tilts'
import type { MomentSweep, Tilt } from './types'

/** Where the parts of a scan are in its file. Only a scan that was read whole and found usable has one. */
export interface ScanIndex {
  /** Size of the file and number of its records, so that this is never used for another file. */
  bytes: number
  records: number
  antennaM?: number
  /** The angles the scan was told to visit, as its file gives them. */
  plan: number[]
  /** Lowest first. `made` names the sweeps that a tilt holds. */
  tilts: { elevationDeg: number; made: string }[]
  cuts: IndexedCut[]
}

/** One turn of the dish. */
interface IndexedCut {
  number: number
  /** The first and the last record that hold its radials. */
  from: number
  to: number
  /** The angle of the tilt that its sweeps belong to. */
  tiltDeg: number
  velocity: boolean
}

export interface PastAsk {
  products: FromScan[]
  elevationDeg: number
  far: boolean
  /** The height of the site, for scans that do not give one. */
  elevM: number
  /** From an earlier reading of the same file. */
  index?: ScanIndex
}

export interface PastPictures {
  /** Null where the scan has no such picture. */
  sweeps: Partial<Record<FromScan, MomentSweep | null>>
  antennaM?: number
  /** Only after reading the scan whole. */
  index?: ScanIndex
}

/** Throws when the scan is damaged or the radar did not finish it. */
export function readPast(file: Uint8Array, ask: PastAsk, inflate = inflateRecord): PastPictures {
  return (ask.index && readPart(file, ask, ask.index, inflate)) ?? readWhole(file, ask, inflate)
}

const heightOf = ({ antennaM }: { antennaM?: number }) => (antennaM === undefined ? {} : { antennaM })

function readWhole(file: Uint8Array, ask: PastAsk, inflate: typeof inflateRecord): PastPictures {
  const { icao, startMs, records } = splitRecords(file)
  const { volume, cuts, plan } = decodeCuts(icao, startMs, records.map(inflate))
  const tilts = buildTilts(volume)
  assertUsable(volume, tilts)
  const sweeps = pictures(ask.products, { tilts, velocities: velocitiesOf(volume.sweeps) }, ask.elevationDeg, ask.far, (volume.antennaM ?? ask.elevM) / 1000)
  const index = { bytes: file.length, records: records.length, ...heightOf(volume), plan, tilts: tilts.map(signer(cuts)), cuts: cuts.map((cut) => indexed(cut, tilts)) }
  return { sweeps, ...heightOf(volume), index }
}

/** Null when the scan has to be read whole after all. */
function readPart(file: Uint8Array, ask: PastAsk, index: ScanIndex, inflate: typeof inflateRecord): PastPictures | null {
  if (ask.products.some(isWholeScan)) return null
  const { icao, startMs, records } = splitRecords(file)
  if (file.length !== index.bytes || records.length !== index.records) return null
  // No tilt further off is ever chosen, so the others need not be there.
  const near = (deg: number) => Math.abs(deg - ask.elevationDeg) <= SAME_VIEW_DEG
  // Unfolding the wind of one tilt looks at every velocity sweep of the scan.
  const allWind = ask.products.some(isMade)
  const ofTilts = new Set(index.cuts.filter((cut) => near(cut.tiltDeg)).map((cut) => cut.number))
  const wanted = ofTilts.size === 0 ? [] : index.cuts.filter((cut) => ofTilts.has(cut.number) || (allWind && cut.velocity))
  const holds = records.map((_record, at) => wanted.some((cut) => cut.from <= at && at <= cut.to))
  const inflated = records.filter((_record, at) => holds[at]).map(inflate)
  const cuts = inflated.length > 0 ? decodeCuts(icao, startMs, inflated, { plan: index.plan, only: new Set(wanted.map((cut) => cut.number)) }).cuts : []
  const sweepsOf = (some: Cut[]) => some.flatMap((cut) => cut.sweeps)
  const tilts = buildTilts({ site: icao, startMs, finished: true, sweeps: sweepsOf(cuts.filter((cut) => ofTilts.has(cut.number))) })
  // The tilts must come out as they did from the whole scan, sweep for sweep.
  const expected = index.tilts.filter((tilt) => near(tilt.elevationDeg))
  if (tilts.map(signer(cuts)).map((tilt) => tilt.made).join('\n') !== expected.map((tilt) => tilt.made).join('\n')) return null
  const sweeps = pictures(ask.products, { tilts, velocities: velocitiesOf(sweepsOf(cuts)) }, ask.elevationDeg, ask.far, (index.antennaM ?? ask.elevM) / 1000)
  return { sweeps, ...heightOf(index) }
}

/** Names the sweeps of a tilt by the turn of the dish they came from, to tell whether two readings made the same tilt. */
function signer(cuts: Cut[]): (tilt: Tilt) => ScanIndex['tilts'][number] {
  const names = new Map<MomentSweep, string>()
  for (const cut of cuts) cut.sweeps.forEach((sweep, i) => names.set(sweep, `${cut.number}.${i}`))
  const name = (sweep: MomentSweep | undefined) => (sweep ? names.get(sweep) : undefined) ?? '-'
  return (tilt) => ({
    elevationDeg: tilt.elevationDeg,
    made: [tilt.elevationDeg, tilt.far ?? false, ...Object.entries(tilt.byMoment).map(([moment, sweep]) => `${moment}=${name(sweep)}`), `first=${name(tilt.firstRef)}`].join(' '),
  })
}

/**
 * A tilt holds the sweeps from its own angle up to the angle of the next tilt (`buildTilts`),
 * also the ones it then leaves out, which still decide which it keeps.
 */
function indexed(cut: Cut, tilts: Tilt[]): IndexedCut {
  const first = cut.sweeps[0]
  const angle = first ? (first.plannedDeg ?? first.elevationDeg) : NaN
  const tiltDeg = Math.max(...tilts.map((tilt) => tilt.elevationDeg).filter((deg) => deg <= angle))
  return { number: cut.number, from: cut.from, to: cut.to, tiltDeg, velocity: cut.sweeps.some((sweep) => sweep.moment === 'VEL') }
}
