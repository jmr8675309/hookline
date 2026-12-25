import { describe, expect, it } from 'vitest'
import { ALERT_EVENTS, ALERT_KINDS, CHECK_MS, CHECK_TIMEOUT_MS, LATE_MS, REACH_KM, alertsAt, distanceKm, hasStarted, isActive, isLate, isWithinReach, parseAlerts } from '../src/core/alerts'
import { destination, rangeAzimuth } from '../src/core/geometry'

const box = (x: number, y: number, s = 1) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
let n = 0
export const feature = (event: string, more: object = {}, params: object = {}, geometry: unknown = { type: 'Polygon', coordinates: [box(-97, 35)] }) => ({
  type: 'Feature', geometry,
  properties: {
    id: `urn:${++n}`, event, areaDesc: 'Cleveland, OK', sent: '2026-12-24T17:00:00-05:00', expires: '2026-12-24T17:45:00-05:00', ends: '2026-12-24T18:00:00-05:00',
    messageType: 'Alert', senderName: 'NWS Norman OK', description: 'Line one\ngoes on.\n\n* First\n* Second', instruction: 'Take\ncover.', parameters: params, ...more,
  },
})
const parse = (...features: unknown[]) => parseAlerts({ type: 'FeatureCollection', features })
const vtec = (action: string, number: string, end = '261225T0330Z') => ({ VTEC: [`/O.${action}.KBOX.FF.W.${number}.261224T2206Z-${end}/`] })

describe('parseAlerts', () => {
  it('reads what the panel shows', () => {
    const [a] = parse(feature('Severe Thunderstorm Warning', {}, { maxHailSize: ['1.75'], maxWindGust: ['70 MPH'], tornadoDetection: ['POSSIBLE'], thunderstormDamageThreat: ['DESTRUCTIVE'] }))
    expect(a).toMatchObject({
      kind: 'severe', title: 'Severe Thunderstorm Warning, destructive', area: 'Cleveland, OK', sender: 'NWS Norman OK',
      facts: ['Tornado: possible', 'Hail: up to 1.75 in', 'Wind: up to 70 mph'],
      text: 'Line one goes on.\n\n* First\n* Second', instruction: 'Take cover.',
      sentMs: Date.UTC(2026, 11, 24, 22), endsMs: Date.UTC(2026, 11, 24, 23),
    })
    expect(a!.rings).toEqual([box(-97, 35)])
  })

  it('leaves out the routing code at the top of the text', () => {
    expect(parse(feature('Tornado Warning', { description: 'FFWBOX\n\nThe National\nWeather Service' }))[0]!.text).toBe('The National Weather Service')
  })

  it('names the most dangerous warnings', () => {
    const title = (event: string, params: object) => parse(feature(event, {}, params))[0]!.title
    expect(title('Tornado Warning', { tornadoDamageThreat: ['CATASTROPHIC'] })).toBe('Tornado Emergency')
    expect(title('Tornado Warning', { tornadoDamageThreat: ['CONSIDERABLE'] })).toMatch(/particularly dangerous/)
    expect(title('Flash Flood Warning', { flashFloodDamageThreat: ['CATASTROPHIC'] })).toBe('Flash Flood Emergency')
    expect(title('Tornado Warning', {})).toBe('Tornado Warning')
  })

  it('leaves out hail and wind that are zero', () => {
    expect(parse(feature('Special Marine Warning', {}, { maxHailSize: ['0.00'], maxWindGust: ['40 knots'] }))[0]!.facts).toEqual(['Wind: up to 40 knots'])
    expect(parse(feature('Special Marine Warning', {}, { maxHailSize: ['Up to .75'], maxWindGust: ['0 MPH'] }))[0]!.facts).toEqual(['Hail: up to 0.75 in'])
  })

  it('sorts by danger, then newest', () => {
    const list = parse(feature('Flood Warning'), feature('Tornado Warning', { sent: '2026-12-24T16:00:00-05:00' }), feature('Severe Thunderstorm Warning'), feature('Tornado Warning'))
    expect(list.map((a) => a.kind)).toEqual(['tornado', 'tornado', 'severe', 'flood'])
    expect(list[0]!.sentMs).toBeGreaterThan(list[1]!.sentMs)
  })

  it('keeps only the newest message about one warning, and drops cancelled ones', () => {
    const list = parse(
      feature('Flash Flood Warning', { sent: '2026-12-24T17:20:00-05:00', areaDesc: 'New', references: [{ identifier: 'urn:first' }, null, {}] }, vtec('CON', '0017')),
      feature('Flash Flood Warning', { id: 'urn:first', areaDesc: 'Old' }, vtec('NEW', '0017')),
      feature('Flash Flood Warning', { areaDesc: 'Other' }, vtec('NEW', '0018')),
      feature('Flash Flood Warning', { messageType: 'Cancel' }, vtec('CAN', '0019')),
    )
    expect(list.map((a) => a.area)).toEqual(['New', 'Other'])
    expect(list[0]!.replaces).toEqual(['urn:first'])
  })

  it('keeps two warnings with one number, because numbers start again in January', () => {
    const list = parse(
      feature('Flood Warning', { areaDesc: 'Since last year' }, vtec('CON', '0003', '000000T0000Z')),
      feature('Flood Warning', { areaDesc: 'This year', sent: '2027-01-02T17:00:00-05:00' }, vtec('NEW', '0003')),
    )
    expect(list.map((a) => a.area).sort()).toEqual(['Since last year', 'This year'])
  })

  it('drops a cancelled or upgraded warning also when the message type does not say so', () => {
    expect(parse(feature('Flood Advisory', {}, vtec('CAN', '0099')), feature('Flood Advisory', {}, vtec('UPG', '0098')))).toEqual([])
    expect(parse(feature('Tornado Warning', {}, vtec('EXP', '0097')))).toHaveLength(1) // Sent shortly before the end.
    const both = { VTEC: [...vtec('CAN', '0099').VTEC, ...vtec('NEW', '0100').VTEC] }
    expect(parse(feature('Flood Advisory', {}, both))[0]!.event).toBe('KBOX.FF.W.0100')
  })

  it('knows when a warning ends, also without an end time', () => {
    const ends = (more: object, params = {}) => parse(feature('Flood Warning', more, params))[0]!.endsMs
    expect(ends({ ends: null })).toBe(Date.UTC(2026, 11, 24, 22, 45)) // The message runs out.
    expect(ends({ ends: null }, vtec('NEW', '1', '000000T0000Z'))).toBe(Date.UTC(2026, 11, 24, 22, 45)) // Not a valid code.
    expect(ends({ ends: null }, vtec('NEW', '0001', '000000T0000Z'))).toBeNull() // Until further notice.
  })

  it('knows when a warning starts, which can be long after it was sent', () => {
    const starts = (more: object) => parse(feature('Flood Warning', more))[0]!.startsMs
    expect(starts({ onset: '2026-12-26T13:00:00-05:00', effective: '2026-12-24T17:00:00-05:00' })).toBe(Date.UTC(2026, 11, 26, 18))
    expect(starts({ effective: '2026-12-24T17:05:00-05:00' })).toBe(Date.UTC(2026, 11, 24, 22, 5)) // No onset: when the message counts.
    expect(starts({ onset: 'soon', effective: '2026-12-24T17:05:00-05:00' })).toBe(Date.UTC(2026, 11, 24, 22, 5))
    expect(starts({})).toBeNull()
    expect(starts({ onset: 7 })).toBeNull()
  })

  it('keeps a warning without an outline, but not a general statement', () => {
    expect(parse(feature('Tornado Warning', {}, {}, null), feature('Special Weather Statement', {}, {}, null))).toMatchObject([{ kind: 'tornado', rings: [] }])
  })

  it('survives nonsense in single entries', () => {
    const bad = [null, 5, {}, { properties: null }, feature('Tornado Warning', { id: 7 }), feature('Tornado Warning', { sent: 'soon' }), feature('Something Else'),
      feature('Tornado Warning', { description: null, instruction: 4, areaDesc: {}, parameters: 'x' }, {}, { type: 'Polygon', coordinates: [[[0, 0], [1, 'a'], [2, 2], [0, 0]]] })]
    expect(parse(...bad)).toMatchObject([{ kind: 'tornado', text: '', area: '', rings: [], facts: [] }])
  })

  it('never takes a wrong reply for "no warnings"', () => {
    for (const reply of [null, [], {}, { features: 'x' }, { title: 'Service unavailable' }]) expect(() => parseAlerts(reply)).toThrow()
    expect(parse()).toEqual([])
  })

  it('reads several outlines', () => {
    expect(parse(feature('Flood Warning', {}, {}, { type: 'MultiPolygon', coordinates: [[box(0, 0)], [box(5, 5)]] }))[0]!.rings).toHaveLength(2)
  })

  it('knows every kind it asks for', () => {
    expect(new Set(ALERT_EVENTS).size).toBe(ALERT_EVENTS.length)
    for (const event of ALERT_EVENTS) expect(parse(feature(event))).toHaveLength(1)
    expect(new Set(ALERT_KINDS.map((k) => k.color)).size).toBe(ALERT_KINDS.length)
  })
})

it('finds the warnings at a point, most urgent first', () => {
  const list = parse(feature('Flood Warning', {}, {}, { type: 'Polygon', coordinates: [box(-98, 34, 3)] }), feature('Tornado Warning'))
  expect(alertsAt(list, -96.5, 35.5).map((a) => a.kind)).toEqual(['tornado', 'flood'])
  expect(alertsAt(list, -97.5, 35.5).map((a) => a.kind)).toEqual(['flood'])
  expect(alertsAt(list, -90, 35.5)).toEqual([])
})

it('drops a warning when its time is up, but not one until further notice', () => {
  const [a] = parse(feature('Tornado Warning'))
  expect(isActive(a!, a!.endsMs! - 1)).toBe(true)
  expect(isActive(a!, a!.endsMs!)).toBe(false)
  expect(isActive({ ...a!, endsMs: null }, 9e15)).toBe(true)
})

it('tells a warning that was sent ahead of its time from one in effect', () => {
  const [a] = parse(feature('Flood Warning', { onset: '2026-12-26T13:00:00-05:00' }))
  expect(hasStarted(a!, a!.startsMs! - 1)).toBe(false)
  expect(hasStarted(a!, a!.startsMs!)).toBe(true)
  expect(hasStarted({ ...a!, startsMs: null }, 0)).toBe(true)
  const { startsMs: _none, ...old } = a!
  expect(hasStarted(old, 0)).toBe(true) // Nothing said about the start: as before.
})

describe('a list that may lack new warnings', () => {
  it('is late after two checks in a row have failed, not after one', () => {
    expect(isLate(CHECK_MS, 1)).toBe(false)
    expect(isLate(2 * CHECK_MS, 1)).toBe(false) // One slow check that failed, and the next one is still out.
    expect(isLate(2 * CHECK_MS, 2)).toBe(true)
    expect(isLate(2 * (CHECK_MS + CHECK_TIMEOUT_MS), 2)).toBe(true) // Both ran into the time limit.
  })

  it('is late by its age alone when nothing is heard about the checks, and long before three minutes', () => {
    expect(isLate(2 * (CHECK_MS + CHECK_TIMEOUT_MS))).toBe(false)
    expect(isLate(LATE_MS + 1)).toBe(true)
    expect(LATE_MS).toBeLessThan(120_000)
  })

  it('is not late because checks failed in a hurry a moment after it came', () => {
    expect(isLate(4000, 3)).toBe(false)
  })
})

describe('how far a warning is from a radar', () => {
  /** One degree of arc on the sphere that the distances are measured on. */
  const DEGREE_KM = (6371 * Math.PI) / 180
  const ring = (...points: [number, number][]) => ({ ...parse(feature('Tornado Warning'))[0]!, rings: [points] })
  const line = (a: [number, number], b: [number, number]) => ring(a, b, a)

  it('is measured to the nearest point of the outline, which need not be a corner', () => {
    const equator = line([-1, 0], [1, 0])
    expect(distanceKm(equator, { lon: 0, lat: 1 })).toBeCloseTo(DEGREE_KM, 6) // Abeam of the middle of an edge.
    expect(distanceKm(equator, { lon: 3, lat: 0 })).toBeCloseTo(2 * DEGREE_KM, 6) // Past its end.
    expect(distanceKm(equator, { lon: -3, lat: 0 })).toBeCloseTo(2 * DEGREE_KM, 6) // Before its start.
    expect(distanceKm(equator, { lon: 1, lat: 0 })).toBeCloseTo(0, 6)
  })

  it('follows the great circle of each edge, like many small steps along it', () => {
    const [a, b] = [{ lon: -100, lat: 40 }, { lon: -88, lat: 43 }]
    const whole = rangeAzimuth(a, b)
    // Abeam of the path on both sides, off both of its ends, and two places most of the way around the earth.
    const places = [{ lon: -95, lat: 45 }, { lon: -94, lat: 38 }, { lon: -105, lat: 41 }, { lon: -80, lat: 44 }, { lon: -97.3, lat: 35.3 }, { lon: 144.8, lat: 13.5 }, { lon: 80, lat: -50 }, { lon: 78, lat: -41 }, { lon: 82, lat: -39 }, { lon: 80, lat: -38 }]
    for (const place of places) {
      let best = Infinity
      for (let i = 0; i <= 20_000; i++) {
        const step = destination(a.lat, a.lon, whole.azimuthDeg, (whole.rangeKm * i) / 20_000)
        best = Math.min(best, rangeAzimuth(step, place).rangeKm)
      }
      expect(distanceKm(line([a.lon, a.lat], [b.lon, b.lat]), place)).toBeCloseTo(best, 1)
    }
  })

  it('is nothing inside the outline, and unknown without one', () => {
    const [a] = parse(feature('Tornado Warning'))
    expect(distanceKm(a!, { lon: -96.5, lat: 35.5 })).toBe(0)
    expect(distanceKm({ ...a!, rings: [] }, { lon: -96.5, lat: 35.5 })).toBeNull()
  })

  it('takes the nearest of several outlines', () => {
    const two = { ...ring([10, 0], [11, 0], [11, 1], [10, 0]), rings: [[[10, 0], [11, 0], [11, 1], [10, 0]], [[2, 0], [3, 0], [3, 1], [2, 0]]] as [number, number][][] }
    expect(distanceKm(two, { lon: 0, lat: 0 })).toBeCloseTo(2 * DEGREE_KM, 6)
  })

  it('counts a warning as within reach up to 460 km from the radar, and never one that cannot be placed', () => {
    const radar = { lon: -97.28, lat: 35.33 }
    /** A small outline whose south edge is this far north of the radar. */
    const north = (km: number) => {
      const lat = radar.lat + km / DEGREE_KM
      return ring([radar.lon - 0.05, lat], [radar.lon + 0.05, lat], [radar.lon + 0.05, lat + 0.3], [radar.lon - 0.05, lat + 0.3], [radar.lon - 0.05, lat])
    }
    expect(REACH_KM).toBe(460)
    expect(distanceKm(north(459), radar)).toBeCloseTo(459, 1)
    expect(isWithinReach(north(459), radar)).toBe(true)
    expect(isWithinReach(north(461), radar)).toBe(false)
    expect(isWithinReach(north(0), radar)).toBe(true)
    expect(isWithinReach({ ...north(10), rings: [] }, radar)).toBe(false)
    expect(isWithinReach(north(10), null)).toBe(false) // No radar chosen: nothing is near.
  })
})
