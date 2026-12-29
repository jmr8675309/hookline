import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readRows, readShapes } from '../src/core/shapefile'
import { categoryOf, parseStormList, strengthAt, strengthText, titleOf, windText, type Forecast } from '../src/core/tropical'
import { fetchForecast, fetchStormList, unpackForecast } from '../src/main/feeds/nhc'

/** The real forecast of Tropical Storm Edouard, advisory 4, as the National Hurricane Center published it on September 1, 2026. */
const zip = new Uint8Array(readFileSync(join(import.meta.dirname, 'fixtures', 'al052026_5day_004.zip')))
const ISSUED = Date.UTC(2026, 8, 1, 9)
const about = { advisory: '4', issuedMs: ISSUED }
const url = 'https://www.nhc.noaa.gov/gis/forecast/archive/al052026_5day_004.zip'
/** One storm as in the center's own sample of the list, with the numbers of that advisory. */
const listed = {
  id: 'al052026', binNumber: 'AT5', name: 'Edouard', classification: 'TS', intensity: '35', pressure: '1004', latitude: '28.7N', longitude: '92.8W', latitudeNumeric: 28.7, longitudeNumeric: -92.8,
  movementDir: 300, movementSpeed: 8, lastUpdate: '2026-09-01T09:00:00.000Z', publicAdvisory: { advNum: '004A', issuance: '2026-09-01T12:00:00.000Z' },
  trackCone: { advNum: '004', issuance: '2026-09-01T09:00:00.000Z', fileUpdateTime: '2026-09-01T08:52:00.000Z', zipFile: url },
}

describe('a real forecast', () => {
  const f = unpackForecast(zip, about)
  it('has its cone, track, points and coastal watches', () => {
    expect(f).toMatchObject({ advisory: '4', issuedMs: ISSUED, fullName: 'Tropical Storm Edouard' })
    expect(f.cone).toHaveLength(1)
    const [ring] = f.cone[0]!
    expect(ring!).toHaveLength(724)
    expect(ring![0]).toEqual(ring!.at(-1))
    const lons = ring!.map((p) => p[0])
    expect([Math.min(...lons), Math.max(...lons)].map((v) => Number(v.toFixed(1)))).toEqual([-96.9, -92.5])
    expect(f.points.map((p) => [p.hours, p.windKt, p.strength, new Date(p.timeMs).toISOString()])).toEqual([
      [0, 35, 'S', '2026-09-01T09:00:00.000Z'], [12, 55, 'S', '2026-09-01T18:00:00.000Z'], [24, 30, 'D', '2026-09-02T06:00:00.000Z'], [36, 20, 'D', '2026-09-02T18:00:00.000Z'],
    ])
    // The most urgent kind comes last, to be drawn on top.
    expect(f.coast.map((c) => [c.kind, c.lines.length])).toEqual([['TWR', 3], ['HWA', 1]])
  })
  it('has its track inside its cone', () => {
    const [ring] = f.cone[0]!
    const inside = (lon: number, lat: number) => ring!.reduce((odd, [x1, y1], i) => {
      const [x2, y2] = ring![(i + 1) % ring!.length]!
      return y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1 ? !odd : odd
    }, false)
    for (const p of f.points.filter((p) => p.hours > 0 && p.hours < 36)) expect(inside(p.lon, p.lat)).toBe(true)
  })
  it('is refused when it is cut off, too large or not a ZIP file', () => {
    expect(() => unpackForecast(zip.subarray(0, zip.length - 400), about)).toThrow()
    expect(() => unpackForecast(new TextEncoder().encode('<html>Not found</html>'), about)).toThrow('Not a whole ZIP file')
    expect(() => unpackForecast(new Uint8Array(), about)).toThrow()
  })
  it('never hangs or gives nonsense when bytes are damaged', () => {
    let seed = 7
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 300; i++) {
      const bad = zip.slice()
      for (let k = 0; k < 6; k++) bad[next(bad.length)] = next(256)
      let read: Forecast | null = null
      try { read = unpackForecast(bad, about) } catch (error) { expect(error).toBeInstanceOf(Error) }
      for (const [lon, lat] of read?.cone.flat(2) ?? []) expect(Math.abs(lon) <= 900 && Math.abs(lat) <= 90).toBe(true)
    }
  })
})

describe('shapefiles', () => {
  /** A file with one polygon of these rings. */
  const polygon = (...rings: [number, number][][]) => {
    const points = rings.flat()
    const content = 44 + rings.length * 4 + points.length * 16
    const view = new DataView(new ArrayBuffer(108 + content))
    view.setInt32(0, 9994)
    view.setInt32(24, view.byteLength / 2)
    view.setInt32(104, content / 2)
    view.setInt32(108, 5, true)
    view.setInt32(144, rings.length, true)
    view.setInt32(148, points.length, true)
    let from = 0
    rings.forEach((r, i) => { view.setInt32(152 + i * 4, from, true); from += r.length })
    points.forEach(([x, y], i) => { view.setFloat64(152 + rings.length * 4 + i * 16, x, true); view.setFloat64(160 + rings.length * 4 + i * 16, y, true) })
    return new Uint8Array(view.buffer)
  }
  const square: [number, number][] = [[0, 0], [0, 1], [1, 1], [0, 0]]
  it('gives every ring of a polygon', () => {
    expect(readShapes(polygon(square, [[2, 2], [2, 3], [3, 3], [2, 2]]))).toEqual([[square, [[2, 2], [2, 3], [3, 3], [2, 2]]]])
  })
  it('refuses a cut file, places off the earth and other files', () => {
    expect(() => readShapes(polygon(square).subarray(0, 150))).toThrow('cut off')
    expect(() => readShapes(polygon([[0, 0], [NaN, 1], [1, 1], [0, 0]]))).toThrow('not on the earth')
    expect(() => readShapes(polygon([[0, 0], [0, 95], [1, 1], [0, 0]]))).toThrow('not on the earth')
    expect(() => readShapes(new Uint8Array(200))).toThrow('Not a shapefile')
    expect(() => readRows(new Uint8Array(40))).toThrow('cut off')
  })
})

describe('the list of storms', () => {
  it('has a storm with its movement in meters per second and its newest file', () => {
    const { storms, unread } = parseStormList({ activeStorms: [listed] })
    expect(unread).toBe(0)
    expect(storms).toEqual([{
      id: 'al052026', name: 'Edouard', type: 'TS', windKt: 35, pressureMb: 1004, lat: 28.7, lon: -92.8, asOfMs: ISSUED, advisory: '4A',
      move: { towardDeg: 300, ms: expect.closeTo(3.576, 3) }, file: { url, advisory: '4', issuedMs: ISSUED, version: '2026-09-01T08:52:00.000Z' },
    }])
  })
  it('is empty when no storm is active, and is never empty for a reply that is not the list', () => {
    expect(parseStormList({ activeStorms: [] })).toEqual({ storms: [], unread: 0 })
    for (const bad of [null, [], {}, 'x', { activeStorms: null }, { activeStorms: {} }]) expect(() => parseStormList(bad)).toThrow('not a list of storms')
  })
  it('counts the storms that it cannot read, and does not hide them', () => {
    const bad = [null, {}, { ...listed, latitudeNumeric: 95 }, { ...listed, intensity: 'strong' }, { ...listed, name: '' }, { ...listed, id: '../x' }, { ...listed, lastUpdate: 'soon' }]
    expect(parseStormList({ activeStorms: [listed, ...bad] })).toMatchObject({ storms: [{ id: 'al052026' }], unread: bad.length })
  })
  it('only names files of the center, and says when a file makes no sense', () => {
    const file = (trackCone: unknown) => parseStormList({ activeStorms: [{ ...listed, trackCone }] }).storms[0]!.file
    expect(file(null)).toBeNull()
    for (const zipFile of ['http://www.nhc.noaa.gov/gis/forecast/archive/a.zip', 'https://www.nhc.noaa.gov.example.com/gis/forecast/archive/a.zip', 'https://www.nhc.noaa.gov/gis/forecast/archive/../../a.zip', 'https://example.com/gis/forecast/archive/a.zip', 7]) {
      expect(file({ ...listed.trackCone, zipFile })).toBe('unreadable')
    }
    expect(file({ ...listed.trackCone, zipFile: 'https://www.hurricanes.gov/gis/forecast/archive/al112017_5day_042.zip' })).toMatchObject({ advisory: '4' })
  })
  it('leaves out what the list does not say', () => {
    const { storms: [s] } = parseStormList({ activeStorms: [{ ...listed, movementDir: null, pressure: null, publicAdvisory: null }] })
    expect(s).toMatchObject({ move: null, pressureMb: null, advisory: '' })
  })
})

describe('the feed', () => {
  const reply = (body: BodyInit, status = 200) => async () => new Response(body, { status })
  it('gets the list and a forecast, and passes trouble on', async () => {
    expect((await fetchStormList({ fetch: reply(JSON.stringify({ activeStorms: [listed] })) as typeof fetch })).storms).toHaveLength(1)
    await expect(fetchStormList({ fetch: reply('gone', 503) as typeof fetch })).rejects.toThrow('HTTP 503')
    const file = { url, version: '', ...about }
    expect((await fetchForecast(file, { fetch: reply(zip) as typeof fetch })).points).toHaveLength(4)
    await expect(fetchForecast(file, { fetch: reply(new Uint8Array(5_000_001)) as typeof fetch })).rejects.toThrow('too large')
  })
})

describe('words', () => {
  it('gives the wind as the advisories do, to the nearest 5 miles per hour', () => {
    // Milton, advisory 20, had 90 kt and 105 mph. Helene, advisory 12A, had 85 kt and 100 mph.
    expect([90, 85, 35, 65, 100, 140].map((kt) => windText(kt, 'mph'))).toEqual(['105 mph', '100 mph', '40 mph', '75 mph', '115 mph', '160 mph'])
    expect(windText(90, 'kt')).toBe('90 kt')
    expect(windText(90, 'm/s')).toBe('46.3 m/s')
  })
  it('gives the category by the limits of the scale', () => {
    expect([63, 64, 82, 83, 95, 96, 112, 113, 136, 137].map(categoryOf)).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5])
    expect([33, 34, 63, 64, 95, 96].map(strengthAt)).toEqual(['D', 'S', 'S', 'H', 'H', 'M'])
    expect(strengthText({ type: 'HU', windKt: 100 }, 'mph')).toBe('Category 3, winds up to 115 mph')
    expect(strengthText({ type: 'PTC', windKt: 70 }, 'mph')).toBe('Winds up to 80 mph')
  })
  it('names a storm by its kind, and one that is not quite tropical as the center does', () => {
    const forecast = { fullName: 'Potential Tropical Cyclone One' } as Forecast
    expect(titleOf({ type: 'HU', name: 'Milton', forecast: null })).toBe('Hurricane Milton')
    expect(titleOf({ type: 'PTC', name: 'One', forecast })).toBe('Potential Tropical Cyclone One')
    expect(titleOf({ type: 'PTC', name: 'Hilary', forecast: null })).toBe('Post-Tropical Cyclone Hilary')
    // A storm that has just become a hurricane, while the forecast is from before.
    expect(titleOf({ type: 'HU', name: 'Edouard', forecast: { fullName: 'Tropical Storm Edouard' } as Forecast })).toBe('Hurricane Edouard')
    expect(titleOf({ type: 'constructor', name: 'X', forecast: null })).toBe('Storm X')
  })
})
