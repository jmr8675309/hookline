import type { Site } from '../shared/api'

export const isSiteId = (id: unknown): id is string => typeof id === 'string' && /^[A-Z]{4}$/.test(id)

/** Weather radars and airport radars from the NWS station list. Damaged entries are skipped. */
export function parseSites(json: unknown): Site[] {
  const features = (json as { features?: unknown } | null)?.features
  if (!Array.isArray(features)) throw new Error('The response is not a radar station list')
  const sites: Site[] = []
  for (const f of features) {
    const p = f?.properties
    const [lon, lat] = f?.geometry?.coordinates ?? []
    const elevM = p?.elevation?.value
    if (!isSiteId(p?.id) || !(p.stationType === 'WSR-88D' || (p.stationType === 'TDWR' && p.id.startsWith('T')))) continue
    if (![lon, lat, elevM].every(Number.isFinite)) continue
    sites.push({ id: p.id, name: String(p.name ?? p.id), lat, lon, elevM })
  }
  return sites.sort((a, b) => a.id.localeCompare(b.id))
}
