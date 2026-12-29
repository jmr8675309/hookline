import type { Alert } from '../core/alerts'
import type { ColorSettings } from '../core/color-settings'
import type { Units } from '../core/format'
import type { ScanMotion } from '../core/products/motion'
import type { Movement, RotationRow, TableRow } from '../core/level3/storms'
import type { SystemInfo } from '../core/system'
import type { Flash, SatelliteBand, SatelliteImage } from '../core/satellite'
import type { Asked, Grid, Moment, MomentSweep, Product } from '../core/types'
import type { Buoy } from '../core/buoys'
import type { TropicalStorm } from '../core/tropical'
import type { KeptSettings } from './kept'

export interface Site {
  id: string
  name: string
  lat: number
  lon: number
  /** Metres above sea level, as listed by the NWS. */
  elevM: number
}

export interface TiltInfo {
  elevationDeg: number
  moments: Moment[]
  /** See `Tilt.far`. */
  far?: true
}

export interface ScanInfo {
  site: string
  /** Changes with every new scan, and with every circle that a scan still being made gains. */
  id: string
  tilts: TiltInfo[]
  startMs: number
  /** The radar is still making this scan. What it has not reached yet is from the scan before. */
  live?: true
  /** Antenna height above sea level in metres, from the scan itself. */
  antennaM?: number
}

export interface RadarStatus {
  site: string
  /** The newest good scan, kept when a later one fails. */
  scan: ScanInfo | null
  loading: boolean
  problem: string | null
  /** The feed's time when this was sent. The PC's clock may be wrong. */
  nowMs: number
}

export interface FrameInfo {
  id: string
  startMs: number
}

/** One picture for the map. */
export type Picture = { sweep: MomentSweep; antennaM?: number } | { grid: Grid }
/** `none` says why there is no picture, in words for the user. */
export type Answer = { picture: Picture } | { none: string }

export interface ViewSettings {
  /** Everyday words and fewer products. */
  simple: boolean
  panes: 1 | 2 | 4 | 8
  /** One per pane, also for panes that are not shown now. */
  products: Product[]
  /** Drawn beneath the radar on every map. */
  satellite: SatelliteBand | null
  lightning: boolean
  /** Hurricanes and tropical storms: their cones, tracks and coastal watches. */
  tropical: boolean
  /** The newest readings of weather buoys and coastal stations. */
  buoys: boolean
  /** Times in UTC. Only the full view follows it: the simple view always has the time of this computer. */
  utc: boolean
  /** For speeds and distances. Only the full view follows it: the simple view always has miles and miles per hour. */
  units: Units
}
/** A picture of a past scan. Null when that scan has none, with the reason in `none` where it is known. When not `final`, a better one can still come, so it has to be asked for again. */
export interface FrameAnswer { picture: Picture | null; final: boolean; none?: string }

/** `newestMs` is when the newest lightning file that can be read ends, or null when there was none. No file is not the same as no lightning. */
export interface FlashAnswer { flashes: Flash[]; newestMs: number | null }
/** `none` says why, in words for the user. */
export type SkyAnswer = { image: SatelliteImage } | { none: string }

export interface AlertStatus {
  /** Most urgent first. */
  alerts: Alert[]
  /** How long ago the list was received, or null when it never was. */
  agoMs: number | null
  /** Checks that have failed since then, one after the other. Left out counts as none. */
  missed?: number
  /** The time now. After a change of the PC's clock it can be too late, never too early. */
  nowMs: number
  /** The time that has surely been reached, for deciding which warnings are over. */
  atLeastMs: number
}

export interface TropicalStatus {
  /** All that are active now, by the last list that arrived. */
  storms: TropicalStorm[]
  /** Storms in that list that could not be read. */
  unread: number
  /** How long ago the list was received, or null when it never was. */
  agoMs: number | null
  /** The last check got no good answer. */
  failed: boolean
  /** The time now, by the checked clock. */
  nowMs: number
}

export interface BuoyStatus {
  /** All that have reported in the last hours. */
  buoys: Buoy[]
  /** How long ago the readings were received, or null when they never were. */
  agoMs: number | null
  /** The last check got no good answer. */
  failed: boolean
  /** The time now, by the checked clock. */
  nowMs: number
}

export interface Storm {
  id: string
  /** Rotation that belongs to none of the storms the radar tracks. */
  alone?: true
  lat: number
  lon: number
  /** Null when the radar gives none, as for a new storm. */
  movement: Movement | null
  forecast: { minutes: number; lat: number; lon: number }[]
  details: TableRow | null
}
export type Rotation = Omit<RotationRow, 'azDeg' | 'km'> & { lat: number; lon: number }

export interface StormStatus {
  site: string
  /** Nothing has arrived yet, so nothing is known. */
  loading: boolean
  /** When the scan began. Null when the radar reports no storms. */
  timeMs: number | null
  /** Whether details were loaded. The radar gives them for the 32 strongest storms only. */
  detailed: boolean
  /** Whether the radar's rotation was loaded. Until then `rotations` is empty, which does not say that nothing rotates. */
  rotationLoaded: boolean
  storms: Storm[]
  rotations: Rotation[]
  /** The time now, by the checked clock. */
  nowMs: number
  problem: string | null
}

/** The scans that are kept on this computer so that they need not be downloaded again. */
export interface SavedScans {
  bytes: number
  scans: number
}

/** A color table file: its name without the folder, and what is in it. */
export interface ColorFile { name: string; text: string }

/** Everything the page is allowed to ask the main process for. */
export interface HooklineApi {
  listSites(): Promise<Site[]>
  lastSite(): Promise<string | null>
  /** Whether "I understand" was pressed on this computer before. */
  disclaimerAccepted(): Promise<boolean>
  acceptDisclaimer(): Promise<void>
  selectSite(id: string): Promise<void>
  /** What was saved last. Null when nothing was, or when it is damaged. */
  loadView(): Promise<ViewSettings | null>
  saveView(view: ViewSettings): Promise<void>
  /** The colors that were saved last, with anything damaged left out. Those of a first start when nothing was saved. */
  loadColors(): Promise<ColorSettings>
  saveColors(colors: ColorSettings): Promise<void>
  /** What else the user set: the loop, the hidden warnings, the storm switches and the tilt. Rejects when the saved settings cannot be read right now. */
  loadKept(): Promise<KeptSettings>
  /** Keeps the values that are given, and leaves the others as they are. */
  saveKept(change: Partial<KeptSettings>): Promise<void>
  /** Lets the user pick a color table file. Null when they picked none. `error` is a sentence for the user. */
  openColorFile(): Promise<ColorFile | { error: string } | null>
  /** Lets the user choose where to save a color table file. False when they chose nowhere. */
  saveColorFile(name: string, text: string): Promise<boolean | { error: string }>
  /** Null when that scan is no longer held. Rejects when trying again may help. */
  getProduct(scanId: string, tilt: number, product: Asked): Promise<Answer | null>
  /** The last scans of the chosen site, oldest first. Empty until its newest scan has loaded. */
  listFrames(count: number): Promise<FrameInfo[]>
  /** Rejects when trying again may help. */
  getFrame(id: string, product: Asked, elevationDeg: number, far: boolean): Promise<FrameAnswer>
  /** The storms' movement at the time of a past scan of the chosen site: their average, and each storm's own. Null when the radar gave none then. Rejects when trying again may help. */
  getMotion(id: string): Promise<ScanMotion | null>
  /** The satellite picture around a site: the newest, or the one nearest to a past time. Rejects when trying again may help, and when `site` is not the chosen one. */
  getSatellite(site: string, band: SatelliteBand, atMs: number | null): Promise<SkyAnswer>
  /** Lightning of the 15 minutes before that. Null when the satellites do not look for it there. */
  getFlashes(site: string, atMs: number | null): Promise<FlashAnswer | null>
  /** Starts reporting warnings through `onAlerts`. */
  watchAlerts(): Promise<void>
  onAlerts(listener: (status: AlertStatus) => void): () => void
  /** Starts or stops reporting hurricanes through `onTropical`. */
  watchTropical(on: boolean): Promise<void>
  onTropical(listener: (status: TropicalStatus) => void): () => void
  /** Starts or stops reporting buoys through `onBuoys`. */
  watchBuoys(on: boolean): Promise<void>
  onBuoys(listener: (status: BuoyStatus) => void): () => void
  onStorms(listener: (status: StormStatus) => void): () => void
  onStatus(listener: (status: RadarStatus) => void): () => void
  /** Which build this is and what it runs on, for a computer that it is slow on. */
  systemInfo(): Promise<SystemInfo>
  /** How much room the saved scans take on this computer. */
  savedScans(): Promise<SavedScans>
  /** Removes the saved scans, and says how much that was. They are downloaded again when they are needed. */
  clearSavedScans(): Promise<SavedScans>
  /** The PC has its connection back. The feeds are looked at now and not when their waits are over. */
  connectionBack(): Promise<void>
  /** "About Hookline" was chosen in the menu bar of a Mac. The page opens its own About. */
  onAbout(listener: () => void): () => void
  /** The window is about to close. The page saves what it has not saved yet and then calls `savedForClosing`. */
  onClosing(listener: () => void): () => void
  savedForClosing(): Promise<void>
}
