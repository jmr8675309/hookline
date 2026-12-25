import { FLASH_MINUTES, type SatelliteBand, type SatelliteImage } from '../core/satellite'
import { isDark } from '../core/sun'
import type { FlashAnswer, Site, SkyAnswer } from '../shared/api'

/** Infrared pictures are small, so they also cover the ground around the radar's circle. */
const RADIUS_KM = { IR: 900, VAPOR: 900, VISIBLE: 460 } satisfies Record<SatelliteBand, number>
const FLASH_RADIUS_KM = 460

type Place = { lat: number; lon: number; radiusKm: number }
export interface SkyDeps {
  image(request: Place & { band: SatelliteBand; nowMs: number; atMs: number }, signal: AbortSignal): Promise<SatelliteImage | null>
  flashes(request: Place & { fromMs: number; toMs: number }, signal: AbortSignal): Promise<FlashAnswer | null>
  siteOf(id: string): Promise<Site>
  /** The feed's time. */
  nowMs(): number
}

/** What the weather satellites see around a radar, now or at the time of a past scan. Everything is asked for once, also when two ask at the same time. */
export class SkyService {
  private abort = new AbortController()
  private readonly working = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: SkyDeps) {}

  /** Another site was chosen, or the window was closed. */
  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.working.clear()
  }

  /** Rejects when trying again may help. */
  image(site: string, band: SatelliteBand, wantedMs: number | null): Promise<SkyAnswer> {
    return this.once(`${site}|${band}|${wantedMs}`, async (signal) => {
      const { lat, lon } = await this.deps.siteOf(site)
      const nowMs = this.deps.nowMs()
      const atMs = Math.min(wantedMs ?? nowMs, nowMs)
      if (band === 'VISIBLE' && isDark(lat, lon, atMs)) return { none: 'It is dark there, so there is no visible satellite picture. Infrared works day and night.' }
      const image = await this.deps.image({ band, lat, lon, radiusKm: RADIUS_KM[band], nowMs, atMs }, signal)
      return image ? { image } : { none: 'There is no satellite picture of this place for this time.' }
    })
  }

  /** Null when the satellites do not look for lightning there. */
  flashes(site: string, wantedMs: number | null): Promise<FlashAnswer | null> {
    return this.once(`${site}|flashes|${wantedMs}`, async (signal) => {
      const { lat, lon } = await this.deps.siteOf(site)
      const nowMs = this.deps.nowMs()
      const toMs = Math.min(wantedMs ?? nowMs, nowMs)
      return this.deps.flashes({ lat, lon, radiusKm: FLASH_RADIUS_KM, fromMs: toMs - FLASH_MINUTES * 60_000, toMs }, signal)
    })
  }

  private once<T>(name: string, load: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const running = this.working.get(name) as Promise<T> | undefined
    if (running) return running
    const work = load(this.abort.signal).finally(() => {
      if (this.working.get(name) === work) this.working.delete(name)
    })
    this.working.set(name, work)
    return work
  }
}
