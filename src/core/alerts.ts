/** Warnings from the National Weather Service. Everything in the reply is treated as untrusted. */

import { rangeAzimuth, type LatLon } from './geometry'

export type AlertKind = 'tornado' | 'wind' | 'severe' | 'flash' | 'snow' | 'dust' | 'marine' | 'statement' | 'flood'

/**
 * Most urgent first. This is also the order in lists, and what is drawn on top among the
 * outlines in effect. Those that have not started are under all of them (see alert-layer.ts).
 *
 * The colors are the ones an outline has until someone picks another. Each was measured
 * against every palette that Hookline starts with, and stays far enough from all of their
 * colors that the line can be told from what lies under it (see `clashes` in contrast.ts,
 * and tests/warning-sets.test.ts). That is why flash flood is not green, as rain is in two
 * products. The red, yellow and green that many programs use are the "Traditional" set in
 * warning-sets.ts.
 */
export const ALERT_KINDS: { kind: AlertKind; name: string; color: string; events: string[] }[] = [
  { kind: 'tornado', name: 'Tornado', color: '#ff2a1f', events: ['Tornado Warning'] },
  { kind: 'wind', name: 'Extreme wind', color: '#ff4dff', events: ['Extreme Wind Warning'] },
  { kind: 'severe', name: 'Severe thunderstorm', color: '#ffe600', events: ['Severe Thunderstorm Warning'] },
  { kind: 'flash', name: 'Flash flood', color: '#00e1ff', events: ['Flash Flood Warning'] },
  { kind: 'snow', name: 'Snow squall', color: '#afbefd', events: ['Snow Squall Warning'] },
  { kind: 'dust', name: 'Dust storm', color: '#b0996d', events: ['Dust Storm Warning', 'Dust Advisory'] },
  { kind: 'marine', name: 'Special marine', color: '#8f94ff', events: ['Special Marine Warning'] },
  { kind: 'statement', name: 'Special statement', color: '#b1a0b1', events: ['Special Weather Statement'] },
  { kind: 'flood', name: 'River and area flood', color: '#86a8bd', events: ['Flood Warning', 'Flood Advisory'] },
]
export const ALERT_EVENTS = ALERT_KINDS.flatMap((k) => k.events)
/**
 * Said wherever the kinds are listed. Only the events above are asked for, so a blizzard warning
 * never shows, and a hurricane warning only as a line on the coast with the cone (tropical.ts), and a list without one must not pass for "no warnings".
 * The About text in index.html holds the same sentence.
 */
export const NOT_SHOWN = 'Hookline does not show watches, or winter, high wind, tropical, coastal and most marine warnings, among others. Look those up at weather.gov. While a storm is active, hurricane and tropical storm watches and warnings are drawn along the coast, with Hurricanes under Layers.'
export const rankOf = (kind: AlertKind): number => ALERT_KINDS.findIndex((k) => k.kind === kind)
export const colorOf = (kind: AlertKind): string => ALERT_KINDS[rankOf(kind)]!.color

/** How often the list is asked for, and how long an answer may take. */
export const CHECK_MS = 30_000
export const CHECK_TIMEOUT_MS = 20_000
/** After this many checks in a row without a good answer the list is called late. */
const LATE_CHECKS = 2
/** Two checks at their slowest, with a little to spare. For when nothing is heard about the checks at all. */
export const LATE_MS = LATE_CHECKS * (CHECK_MS + CHECK_TIMEOUT_MS) + 5000
/**
 * Whether a list of this age may lack new warnings. `missed`: checks that failed since it came.
 * Checks that fail in a hurry, as after waking up, do not make a list late that is younger than two usual checks.
 */
export const isLate = (ageMs: number, missed = 0): boolean => ageMs > LATE_MS || (missed >= LATE_CHECKS && ageMs >= LATE_CHECKS * CHECK_MS)

export type Ring = [lon: number, lat: number][]

export interface Alert {
  id: string
  /** Older messages about the same warning. */
  replaces: string[]
  /** The same in every message about one warning. Numbers start again each year, so it is no proof on its own. */
  event: string
  kind: AlertKind
  /** The event, or its stronger form such as "Tornado Emergency". */
  title: string
  area: string
  /** Hail, wind and how it was detected, when the warning says so. */
  facts: string[]
  text: string
  instruction: string
  sender: string
  sentMs: number
  /** When it takes effect, which can be days after it was sent. Null or left out when the feed does not say. */
  startsMs?: number | null
  /** Null when it lasts until further notice. */
  endsMs: number | null
  /** Outer rings. Empty when the warning has no outline. */
  rings: Ring[]
}

/** A warning as the map draws it. */
export interface Outline extends Alert {
  /** Not in effect yet: a dashed line. */
  waiting?: boolean
  /** May have ended, because the clocks disagree: a dim line. */
  faint?: boolean
}

type Fields = Record<string, unknown>
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const time = (v: unknown): number | null => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? ms : null
}

/** Throws when the reply as a whole is not a list of alerts, so that it is never read as "no warnings". */
export function parseAlerts(json: unknown): Alert[] {
  if (!isObject(json) || !Array.isArray(json['features'])) throw new Error('The reply is not a list of warnings')
  const all = new Map<string, Alert>()
  for (const feature of json['features']) {
    const alert = readAlert(feature)
    if (alert) all.set(alert.id, alert)
  }
  const list = [...all.values()]
  const old = new Set(list.flatMap((a) => a.replaces.filter((id) => id !== a.id && (all.get(id)?.sentMs ?? Infinity) <= a.sentMs)))
  return list.filter((a) => !old.has(a.id)).sort((a, b) => rankOf(a.kind) - rankOf(b.kind) || b.sentMs - a.sentMs)
}

/** Cancelled, or replaced by a stronger warning. `messageType` does not always say so. */
const OVER = ['CAN', 'UPG']
const VTEC = /^\/O\.([A-Z]{3})\.([A-Z]{4}\.[A-Z]{2}\.[A-Z]\.\d{4})\.\d{6}T\d{4}Z-(\d{6}T\d{4}Z)\/$/

function readAlert(feature: unknown): Alert | null {
  const p = isObject(feature) ? feature['properties'] : null
  if (!isObject(p)) return null
  const kind = ALERT_KINDS.find((k) => k.events.includes(p['event'] as string))?.kind
  const id = text(p['id'], 300)
  const sentMs = time(p['sent'])
  if (!kind || !id || sentMs === null || p['messageType'] === 'Cancel') return null
  const rings = readRings((feature as Fields)['geometry'])
  // Statements for whole forecast areas have no outline, and are too general for a radar map.
  if (kind === 'statement' && rings.length === 0) return null

  const params = isObject(p['parameters']) ? p['parameters'] : {}
  const param = (name: string) => {
    const v = params[name]
    return text(Array.isArray(v) ? v[0] : v, 200)
  }
  const codes = [params['VTEC']].flat().slice(0, 20).flatMap((v) => (typeof v === 'string' ? [VTEC.exec(v) ?? []] : [])).filter((c) => c.length > 0)
  const vtec = codes.find((c) => !OVER.includes(c[1]!))
  if (codes.length > 0 && !vtec) return null
  const openEnded = vtec?.[3] === '000000T0000Z'
  const references = Array.isArray(p['references']) ? p['references'].slice(0, 200) : []
  return {
    id, kind, sentMs, rings,
    event: vtec?.[2] ?? id,
    replaces: references.flatMap((r) => (isObject(r) && typeof r['identifier'] === 'string' ? [r['identifier'].slice(0, 300)] : [])),
    title: titleOf(p['event'] as string, param),
    area: text(p['areaDesc'], 2000),
    facts: factsOf(param),
    text: unwrap(text(p['description'], 20_000).replace(/^[A-Z0-9]{5,6}\s*\n\s*\n/, '')),
    instruction: unwrap(text(p['instruction'], 5000)),
    sender: text(p['senderName'], 200),
    // `onset` is when the weather is expected, `effective` when the message counts. Most warnings start as they are sent.
    startsMs: time(p['onset']) ?? time(p['effective']),
    endsMs: time(p['ends']) ?? (openEnded ? null : time(p['expires'])),
  }
}

function titleOf(event: string, param: (name: string) => string): string {
  const [tornado, flood, storm] = [param('tornadoDamageThreat'), param('flashFloodDamageThreat'), param('thunderstormDamageThreat')]
  if (event === 'Tornado Warning' && tornado === 'CATASTROPHIC') return 'Tornado Emergency'
  if (event === 'Tornado Warning' && tornado === 'CONSIDERABLE') return 'Tornado Warning, particularly dangerous'
  if (event === 'Flash Flood Warning' && flood === 'CATASTROPHIC') return 'Flash Flood Emergency'
  if (event === 'Flash Flood Warning' && flood === 'CONSIDERABLE') return 'Flash Flood Warning, considerable'
  if (event === 'Severe Thunderstorm Warning' && storm) return `Severe Thunderstorm Warning, ${storm.toLowerCase()}`
  return event
}

function factsOf(param: (name: string) => string): string[] {
  const facts: string[] = []
  const say = (what: string, found: string) => {
    if (found) facts.push(`${what}: ${found.toLowerCase()}`)
  }
  say('Tornado', param('tornadoDetection'))
  say('Waterspout', param('waterspoutDetection'))
  say('Flash flooding', param('flashFloodDetection'))
  const hail = Number(/\d*\.?\d+/.exec(param('maxHailSize'))?.[0] ?? 0)
  if (hail > 0) facts.push(`Hail: up to ${hail} in`)
  const wind = param('maxWindGust')
  if (/[1-9]/.test(wind)) facts.push(`Wind: up to ${wind.replace(/^up to /i, '').replace(/mph/i, 'mph')}`)
  return facts
}

/** The text is broken into short lines for old printers. Paragraphs and lists stay apart. */
const unwrap = (s: string) => s.replace(/\r/g, '').replace(/([^\n])\n(?![\n*-]|\s*\n)/g, '$1 ').trim()

function readRings(geometry: unknown): Ring[] {
  if (!isObject(geometry) || !Array.isArray(geometry['coordinates'])) return []
  const { type, coordinates } = geometry as { type: unknown; coordinates: unknown[] }
  const polygons = type === 'Polygon' ? [coordinates] : type === 'MultiPolygon' ? coordinates : []
  return polygons.flatMap((polygon) => {
    const ring: unknown = Array.isArray(polygon) ? polygon[0] : null
    if (!Array.isArray(ring) || ring.length < 4 || ring.length > 5000) return []
    const good = ring.every((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]) && Math.abs(c[0]) <= 180 && Math.abs(c[1]) <= 90)
    return good ? [ring.map((c) => [c[0], c[1]] as [number, number])] : []
  })
}

/** Also true for old warnings when the connection is gone, so an expired one never stays. */
export const isActive = (a: Alert, nowMs: number): boolean => a.endsMs === null || a.endsMs > nowMs

/** False for a warning that was sent ahead of its time, as flood warnings for the days to come are. */
export const hasStarted = (a: Alert, nowMs: number): boolean => a.startsMs == null || a.startsMs <= nowMs

/** Warnings whose outline holds this point, most urgent first. */
export function alertsAt(alerts: Alert[], lon: number, lat: number): Alert[] {
  return alerts.filter((a) => a.rings.some((ring) => inside(ring, lon, lat)))
}

/**
 * How far a radar's picture of rain reaches: the 248 nautical miles (460 km) of the WSR-88D's
 * long-range reflectivity. Source: NOAA Radar Operations Center, Interface Control Document
 * for the RPG to Class 1 User (2620001), product 20, "Base Reflectivity, 248 nmi".
 */
export const REACH_KM = 460
/** The sphere of geometry.ts, whose distances are turned back into angles here. */
const EARTH_RADIUS_KM = 6371
const rad = (deg: number): number => (deg * Math.PI) / 180

/**
 * Kilometers over the ground from a place to the nearest point of the great-circle path from `a` to `b`.
 *
 * The distance to the whole great circle is the cross-track distance, and the distance along it to
 * the point abeam is the along-track distance. Both from Ed Williams, Aviation Formulary V1.47,
 * "Cross track error" (edwilliams.org/avform147.htm#XTE), with angles in radians of arc:
 *   XTD = asin(sin(dist_AD) * sin(crs_AD - crs_AB))
 *   ATD = acos(cos(dist_AD) / cos(XTD)) = asin(sqrt(sin(dist_AD)^2 - sin(XTD)^2) / cos(XTD))
 * The sine of ATD over its cosine, with the first line put in, is
 *   tan(ATD) = sin(dist_AD) * cos(crs_AD - crs_AB) / cos(dist_AD)
 * which holds at any distance and is negative for a point abeam that lies before `a`.
 * When that point is not between `a` and `b`, one of the two ends is the nearest point.
 */
function pathDistanceKm(place: LatLon, a: LatLon, b: LatLon): number {
  const toPlace = rangeAzimuth(a, place)
  const path = rangeAzimuth(a, b)
  const turn = rad(toPlace.azimuthDeg - path.azimuthDeg)
  const away = toPlace.rangeKm / EARTH_RADIUS_KM
  const alongKm = Math.atan2(Math.sin(away) * Math.cos(turn), Math.cos(away)) * EARTH_RADIUS_KM
  if (alongKm >= 0 && alongKm <= path.rangeKm) return Math.abs(Math.asin(Math.sin(away) * Math.sin(turn))) * EARTH_RADIUS_KM
  return Math.min(toPlace.rangeKm, rangeAzimuth(b, place).rangeKm)
}

/** Kilometers from a place to the nearest point of a warning's outline. 0 inside it, and null when it has no outline. */
export function distanceKm(alert: Alert, place: LatLon): number | null {
  let nearest: number | null = null
  for (const ring of alert.rings) {
    if (inside(ring, place.lon, place.lat)) return 0
    for (let i = 1; i < ring.length; i++) {
      const [[lon1, lat1], [lon2, lat2]] = [ring[i - 1]!, ring[i]!]
      nearest = Math.min(nearest ?? Infinity, pathDistanceKm(place, { lon: lon1, lat: lat1 }, { lon: lon2, lat: lat2 }))
    }
  }
  return nearest
}

/**
 * Whether a radar at this place sees the weather that the warning is about. One without an
 * outline cannot be placed, so it is never said to be near.
 */
export function isWithinReach(alert: Alert, radar: LatLon | null): boolean {
  const km = radar && distanceKm(alert, radar)
  return km != null && km <= REACH_KM
}

function inside(ring: Ring, lon: number, lat: number): boolean {
  let odd = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [[x1, y1], [x2, y2]] = [ring[i]!, ring[j]!]
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) odd = !odd
  }
  return odd
}
