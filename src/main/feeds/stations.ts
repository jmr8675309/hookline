import { parseSites } from '../../core/sites'
import type { Site } from '../../shared/api'

const URL = 'https://api.weather.gov/radar/stations'
const TIMEOUT_MS = 8000

export interface StationDeps {
  fetch?: typeof globalThis.fetch
  read(): Promise<unknown>
  save(json: unknown): Promise<void>
}

/** The list of radars, or the one saved earlier when it cannot be loaded. */
export async function loadSites({ fetch = globalThis.fetch, read, save }: StationDeps): Promise<Site[]> {
  try {
    const res = await fetch(URL, {
      headers: { 'user-agent': 'hookline', accept: 'application/geo+json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'error',
    })
    if (!res.ok) throw new Error(`Radar station list: HTTP ${res.status}`)
    const json: unknown = await res.json()
    const sites = parseSites(json)
    if (sites.length === 0) throw new Error('Radar station list is empty')
    await save(json).catch((e) => console.error('Could not save stations', e))
    return sites
  } catch (error) {
    const saved = await read()
    if (saved === null) throw error
    console.warn('Using the saved station list:', error)
    return parseSites(saved)
  }
}
