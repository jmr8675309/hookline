import { describe, expect, it } from 'vitest'
import { isFixed, joinReports, kindOf, readReports, readStations, sight, warmth, waveText } from '../src/core/buoys'

const LATEST = `#STN       LAT      LON  YYYY MM DD hh mm WDIR WSPD   GST WVHT  DPD APD MWD   PRES  PTDY  ATMP  WTMP  DEWP  VIS   TIDE
#text      deg      deg   yr mo day hr mn degT  m/s   m/s   m   sec sec degT   hPa   hPa  degC  degC  degC  nmi     ft
`
const HOURLY = `#STN    YY   MM DD hh mm WDIR WSPD GST  WVHT   DPD   APD MWD   PRES  ATMP  WTMP  DEWP  VIS PTDY  TIDE
#txt    yr   mo dy hr mn degT m/s  m/s     m   sec   sec deg    hPa  degC  degC  degC  nmi  hPa    ft
`
const A = '41004    32.502  -79.099 2026 12 29 00 10 300   9.0  11.0   MM  MM   MM  MM 1014.7    MM  14.6  20.5   6.4   MM     MM\n'
const at = (h: number, m: number, day = 29) => Date.UTC(2026, 11, day, h, m)
const NOW = at(0, 47)
const join = (latest: string, hourly = '', now = NOW) => joinReports(readReports(LATEST + latest), readReports(HOURLY + hourly), new Map(), now)

describe('readReports', () => {
  it('reads values by the names of their columns, and MM as not reported', () => {
    const [r] = readReports(LATEST + A)
    expect(r).toMatchObject({ id: '41004', timeMs: at(0, 10), lat: 32.502, lon: -79.099 })
    expect([r!.of('WDIR'), r!.of('WSPD'), r!.of('WVHT'), r!.of('WTMP')]).toEqual([300, 9, null, 20.5])
    // The two kinds of file have the pressure change in different places.
    expect(readReports(`${HOURLY}41004 2026 12 28 23 00 280 9.0 12.0 MM MM MM MM 1014.1 14.5 20.6 6.9 MM +1.4 MM`)[0]!.of('PTDY')).toBe(1.4)
  })
  it('takes no number that a station cannot have measured, and no line that is cut off', () => {
    const [r] = readReports(`${LATEST}41004 32.5 -79.1 2026 12 29 00 10 999 99.0 99.0 99.00 99 99 999 9999.0 MM 999.0 -99.0 x MM MM`)
    for (const c of ['WDIR', 'WSPD', 'GST', 'WVHT', 'DPD', 'APD', 'MWD', 'PRES', 'ATMP', 'WTMP', 'DEWP'] as const) expect(r!.of(c), c).toBeNull()
    expect(readReports(`${LATEST}41004 32.5 -79.1 2026 12 29 00`)).toEqual([])
  })
  it('refuses a file that is something else', () => {
    expect(() => readReports('<html>Sorry</html>')).toThrow('usual columns')
    expect(() => readReports('')).toThrow('usual columns')
  })
})

it('reads the list of stations, and refuses one that is cut off', () => {
  const xml = '<?xml version="1.0"?><stations count="2">\n<!--Site--><station id="sauf1" lat="29.857" lon="-81.264" elev="8.8" name="St. Augustine &quot;A&quot;, FL" owner="NDBC" type="fixed" met="y"/><station id="41004" lat="32.5" lon="-79.1" name="EDISTO" owner="NDBC" type="buoy"/></stations>\n'
  const list = readStations(xml)
  expect([...list.keys()]).toEqual(['SAUF1', '41004'])
  expect(list.get('SAUF1')).toEqual({ name: 'St. Augustine "A", FL', owner: 'NDBC', type: 'fixed', lat: 29.857, lon: -81.264 })
  expect(() => readStations(xml.slice(0, 200))).toThrow('not complete')
})

describe('joinReports', () => {
  it('fills what the newest report lacks from the ones before, each with its own time', () => {
    const [b] = join(A, `41004 2026 12 28 23 50 300 10.0 12.0 1.2 5 4.2 233 1014.5 14.6 20.6 6.3 MM MM MM
41004 2026 12 28 23 20 280 9.0 12.0 1.1 5 4.1 249 1014.2 14.4 20.6 6.4 MM MM MM
41004 2026 12 28 23 00 280 9.0 12.0 MM MM MM MM 1014.1 14.5 20.6 6.9 MM +1.4 MM`)
    expect(b).toMatchObject({
      timeMs: at(0, 10), wind: { ms: 9, gustMs: 11, fromDeg: 300, timeMs: at(0, 10) }, waves: { m: 1.2, periodS: 5, averageS: 4.2, fromDeg: 233, timeMs: at(23, 50, 28) },
      waterC: { value: 20.5, timeMs: at(0, 10) }, trendMb: { value: 1.4, timeMs: at(23, 0, 28) }, tideFt: null, name: null,
    })
  })
  it("takes nothing from yesterday's hour, which the file holds until the new hour has reports", () => {
    const [b] = join(A, '41004 2026 12 28 00 50 330 9.0 11.0 2.6 6 5.6 302 1012.1 13.6 20.9 10.8 MM MM MM')
    expect(b!.waves).toBeNull()
  })
  it('leaves out a station with nothing new, nothing measured or a clock that is ahead', () => {
    expect(join(A, '', NOW + 3 * 3_600_000)).toEqual([])
    expect(join(A, '', at(0, 10) - 20 * 60_000)).toEqual([])
    expect(join('41004 32.5 -79.1 2026 12 29 00 10 MM MM MM MM MM MM MM MM MM MM MM MM MM MM')).toEqual([])
  })
  it('reads a wave period of 0 as not measured', () => {
    expect(join('22101 37.24 126.02 2026 12 29 00 00 0 2.0 MM 0.5 0 MM MM MM MM 1.5 9.6 MM MM MM')[0]!.waves).toMatchObject({ m: 0.5, periodS: null })
  })
})

it('writes heights and temperatures in the units of the distances', () => {
  expect([waveText(1.2, 'mi'), waveText(1.2, 'nmi'), waveText(1.2, 'km')]).toEqual(['3.9 ft', '3.9 ft', '1.2 m'])
  expect([warmth(20.5, 'mi'), warmth(-17.8, 'mi'), warmth(20.5, 'km')]).toEqual(['69 °F', '0 °F', '20.5 °C'])
  expect([sight(10, 'nmi'), sight(10, 'mi')]).toEqual(['10.0 nmi', '11.5 mi'])
})
it('tells buoys from stations on land', () => {
  expect([null, 'buoy', 'tao', 'fixed', 'oilrig', 'other'].map((type) => [kindOf({ type }), isFixed({ type })])).toEqual([
    ['Station', false], ['Buoy', false], ['Buoy', false], ['Coastal station', true], ['Offshore platform', true], ['Coastal station', true],
  ])
})
