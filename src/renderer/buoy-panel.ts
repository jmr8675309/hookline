import { BUOYS_LATE_MS, isFixed, kindOf, READING_OLD_MS, sight, warmth, waveText, type Buoy, type Reading } from '../core/buoys'
import { clockTime, movement, speed, toward, USUAL_UNITS, type Units } from '../core/format'
import { SteadyTime } from '../core/steady-time'
import type { BuoyStatus } from '../shared/api'
import { isShown, type BuoyLook } from './buoy-layer'
import { make, refill } from './dom'

const FIRST_LOAD_MS = 45_000
/** How far apart two readings of one station can be before the older one says its own time. */
const SAME_TIME_MS = 15 * 60_000
/** Hiding a reading that turned old, and dimming its mark, needs no more than this. */
const REDRAW_MS = 5 * 60_000
/**
 * What the number is: NDBC, "Measurement Descriptions and Units" (ndbc.noaa.gov/faq/measdes.shtml).
 * That single waves reach about twice of it: NWS, "Significant Wave Height" (weather.gov/key/marine_sigwave).
 */
export const WAVE_HELP = 'Wave height is the average of the highest third of the waves. A single wave can be about twice as high.'
const SOURCE = "NOAA's National Data Buoy Center"

export interface BuoyPanelDeps {
  panel: HTMLElement
  notice: HTMLElement
  /** The place under the switch in the Layers menu, for what there is now. */
  about: HTMLElement
  /** What to draw has changed. */
  changed(buoys: readonly Buoy[], look: BuoyLook): void
  opened(): void
}

/** The newest readings of weather buoys and coastal stations: on the map, and all of one in a panel. */
export function createBuoyPanel({ panel, notice, about, changed, opened }: BuoyPanelDeps) {
  let on = false
  let status: BuoyStatus | null = null
  /** Goes up with each answer, which is quicker than comparing 800 stations. */
  let answers = 0
  let time: SteadyTime | null = null
  let askedMs = 0
  let past = false
  let utc = false
  let units: Units = USUAL_UNITS
  let simple = true
  let selected: string | null = null
  let [drawn, built] = ['', '']

  const nowMs = () => time?.now() ?? Date.now()
  const when = (ms: number) => clockTime(ms, nowMs(), { utc })
  const age = () => (status?.agoMs == null || !time ? null : status.agoMs + time.elapsed())
  const late = () => (age() ?? 0) > BUOYS_LATE_MS
  const buoys = () => (on ? (status?.buoys ?? []) : [])
  const isOld = (timeMs: number) => nowMs() - timeMs > READING_OLD_MS

  function update(): void {
    const all = buoys()
    const chosen = all.find((b) => b.id === selected)
    if (!chosen) selected = null
    const look: BuoyLook = { selected, units, nowMs: nowMs() }
    const key = JSON.stringify([on, answers, selected, units, Math.floor(look.nowMs / REDRAW_MS)])
    if (key !== drawn) {
      drawn = key
      changed(all, look)
    }
    showNotice(all)
    showAbout(all)
    panel.hidden = !chosen
    const view = JSON.stringify([chosen, units, utc, simple, past, late(), chosen && isOld(chosen.timeMs), chosen && when(chosen.timeMs)])
    if (view === built) return
    built = view
    if (chosen) build(chosen)
  }

  function showNotice(all: readonly Buoy[]): void {
    const old = age()
    let [text, level] = ['', 'alarm']
    if (on && old !== null && late()) text = `Buoys were last updated ${Math.floor(old / 60_000)} min ago. Newer readings are missing.`
    else if (on && old === null && performance.now() - askedMs > FIRST_LOAD_MS) text = 'Buoys could not be loaded. Trying again.'
    else if (past && all.length > 0) [text, level] = ['Buoys are shown as they are now, not at the time of the past scan on the map.', 'note']
    if (notice.textContent !== text) notice.textContent = text
    if (notice.dataset['level'] !== level) notice.dataset['level'] = level
    notice.hidden = text === ''
  }

  function showAbout(all: readonly Buoy[]): void {
    about.hidden = !on
    const atSea = all.filter((b) => !isFixed(b)).length
    const text = age() === null ? 'Not loaded yet.'
      : `Buoys at sea and on the Great Lakes: ${atSea}. Coastal stations, which show when you zoom in: ${all.length - atSea}. Click one for its readings. The arrow points where the wind blows. Updated ${when(nowMs() - age()!)}. From ${SOURCE}.`
    if (about.textContent !== text) about.textContent = text
  }

  function build(b: Buoy): void {
    const head = make('header')
    const close = make('button', 'Close', 'buoy-close')
    close.addEventListener('click', () => show(null))
    const line = make('small', b.id, 'buoy-id')
    head.append(make('h2', kindOf(b)), line, close)
    if (past) head.append(make('p', 'These are the readings of now, not of the time of the past scan on the map.'))
    const box = make('article', '', 'buoy')
    box.dataset['key'] = b.id
    const taken = make('p', `Measured ${when(b.timeMs)}${isOld(b.timeMs) ? '. This is old.' : ''}`, 'buoy-time')
    taken.dataset['level'] = isOld(b.timeMs) ? 'late' : 'fresh'
    const rows = make('ul')
    const say = (name: string, text: string | null, timeMs = b.timeMs) => {
      if (text === null) return
      const row = make('li')
      row.append(make('span', name), make('b', text))
      // Waves in particular come less often than the rest.
      if (b.timeMs - timeMs > SAME_TIME_MS) row.append(make('small', `at ${when(timeMs)}`))
      rows.append(row)
    }
    const reading = (name: string, r: Reading | null, words: (value: number) => string) => say(name, r && words(r.value), r?.timeMs)
    const { wind, waves } = b
    const from = (deg: number) => (simple ? `from the ${toward(deg + 180)}` : `from ${Math.round(deg)}°`)
    if (wind) {
      const plain = speed(wind.ms, units.speed)
      say('Wind', wind.ms === 0 ? 'Calm' : wind.fromDeg === null ? plain : simple ? `${plain} ${from(wind.fromDeg)}` : movement(wind.fromDeg, wind.ms, units.speed), wind.timeMs)
      say('Gusts', wind.gustMs === null ? null : speed(wind.gustMs, units.speed), wind.timeMs)
    }
    if (waves) {
      say('Waves', `${waveText(waves.m, units.distance)}${waves.fromDeg === null ? '' : ` ${from(waves.fromDeg)}`}`, waves.timeMs)
      say(simple ? 'Time between waves' : 'Dominant period', waves.periodS === null ? null : `${waves.periodS} seconds`, waves.timeMs)
      if (!simple) say('Average period', waves.averageS === null ? null : `${waves.averageS} seconds`, waves.timeMs)
    }
    reading('Water', b.waterC, (c) => warmth(c, units.distance))
    reading('Air', b.airC, (c) => warmth(c, units.distance))
    if (!simple) reading('Dew point', b.dewC, (c) => warmth(c, units.distance))
    reading('Pressure', b.pressureMb, (mb) => `${mb.toFixed(1)} mb`)
    reading(simple ? 'Pressure in 3 hours' : 'Pressure change in 3 hours', b.trendMb, (mb) => (mb === 0 ? 'Steady' : `${mb > 0 ? 'Up' : 'Down'} ${Math.abs(mb).toFixed(1)} mb`))
    reading('Visibility', b.visibilityNmi, (nmi) => sight(nmi, units.distance))
    if (!simple) {
      reading('Water level (MLLW)', b.tideFt, (ft) => waveText(ft * 0.3048, units.distance))
      say('Place', `${Math.abs(b.lat).toFixed(2)}° ${b.lat < 0 ? 'S' : 'N'}, ${Math.abs(b.lon).toFixed(2)}° ${b.lon < 0 ? 'W' : 'E'}`)
    }
    box.append(make('h3', b.name ?? `Station ${b.id}`), taken, rows)
    if (waves) box.append(make('p', WAVE_HELP, 'buoy-help'))
    box.append(make('small', `From ${SOURCE}.${b.owner ? ` Owner: ${b.owner}.` : ''}`, 'buoy-source'))
    refill(panel, [head, box])
  }

  function show(id: string | null): void {
    if (id) opened()
    selected = id
    update()
    panel.scrollTop = 0
  }

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open], :popover-open')) show(null)
  })
  setInterval(update, 5000)
  update()

  return {
    pick: (id: string) => show(id),
    /** Those with a mark on the map at this zoom. */
    drawn: (zoom: number) => buoys().filter((b) => isShown(b, selected, zoom)),
    close: () => { if (selected) show(null) },
    /** Whether buoys are shown at all. */
    setOn(next: boolean): void {
      if (next === on) return
      on = next
      status = time = null // What was known may be hours old when it is switched on again.
      askedMs = performance.now()
      update()
    },
    setLook(next: { utc: boolean; units: Units; simple: boolean }): void {
      ;({ utc, units, simple } = next)
      update()
    },
    setPast(next: boolean): void {
      if (next === past) return
      past = next
      update()
    },
    receive(next: BuoyStatus): void {
      status = next
      answers++
      time = new SteadyTime(next.nowMs)
      update()
    },
  }
}
