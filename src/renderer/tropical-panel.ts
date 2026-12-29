import { clockTime, movement, speed, USUAL_UNITS, type SpeedUnit } from '../core/format'
import { SteadyTime } from '../core/steady-time'
import { COAST_KINDS, FORECAST_OLD_MS, LIST_LATE_MS, officeOf, strengthAt, strengthOf, strengthText, titleOf, windText, type TropicalStorm } from '../core/tropical'
import type { TropicalStatus } from '../shared/api'
import { make, refill } from './dom'
import { aheadOf, type TropicalLook } from './tropical-layer'

const FIRST_LOAD_MS = 45_000
/** Where the center's own maps are. A place to look, not a link. */
const OFFICIAL = 'hurricanes.gov'
/** What the cone is, after NHC, "Definition of the NHC Track Forecast Cone" (nhc.noaa.gov/aboutcone.shtml): two thirds of the errors of 5 years lie inside its circles. */
export const CONE_HELP = 'The cone is where the center of the storm will probably go. It does not show how large the storm is: dangerous wind, rain, storm surge and tornadoes can reach far outside it. About one time in three the center leaves the cone.'
const NOT_HERE = `Storm surge and inland warnings are not in this list. For everything official see ${OFFICIAL}.`
const NO_STORMS = 'No active hurricanes or tropical storms in the Atlantic or in the eastern and central Pacific.'

export interface TropicalPanelDeps {
  panel: HTMLElement
  notice: HTMLElement
  /** The place under the switch in the Layers menu, for what there is now. */
  list: HTMLElement
  /** What to draw has changed. */
  changed(storms: readonly TropicalStorm[], look: TropicalLook): void
  goTo(storm: TropicalStorm): void
  opened(): void
}

/** The active hurricanes and tropical storms: in the Layers menu, on the map and with all that is known in a panel. */
export function createTropicalPanel({ panel, notice, list, changed, goTo, opened }: TropicalPanelDeps) {
  let on = false
  let status: TropicalStatus | null = null
  let time: SteadyTime | null = null
  let askedMs = 0
  let past = false
  let utc = false
  let unit: SpeedUnit = USUAL_UNITS.speed
  let simple = true
  let selected: string | null = null
  let [drawn, listed, built] = ['', '', '']

  const nowMs = () => time?.now() ?? Date.now()
  const when = (ms: number) => clockTime(ms, nowMs(), { day: 'weekday-date', utc })
  const age = () => (status?.agoMs == null || !time ? null : status.agoMs + time.elapsed())
  const late = () => (age() ?? 0) > LIST_LATE_MS
  const storms = () => (on ? (status?.storms ?? []) : [])
  /** The forecast that a cone belongs to is older than the center's own rhythm allows. */
  const isOld = (s: TropicalStorm) => s.forecast !== null && nowMs() - s.forecast.issuedMs > FORECAST_OLD_MS

  function update(): void {
    const all = storms()
    if (selected && !all.some((s) => s.id === selected)) selected = null
    const look: TropicalLook = { selected: panel.hidden ? null : selected, unit, utc, nowMs: nowMs() }
    // A time of today has no day beside it, so the names are written again as time passes.
    const key = JSON.stringify([all, look.selected, unit, utc, Math.floor(look.nowMs / 3_600_000)])
    if (key !== drawn) {
      drawn = key
      changed(all, look)
    }
    showNotice(all)
    showList(all)
    if (panel.hidden) return
    if (!on) return show(false)
    const view = JSON.stringify([all, unit, utc, simple, past, selected, late(), status?.agoMs === null, status?.unread, all.map(isOld), updated()])
    if (view === built) return
    built = view
    build(all)
  }

  const updated = () => (age() === null ? 'Not loaded yet' : `Updated ${when(nowMs() - age()!)}`)
  const unreadText = () => {
    const unread = status?.unread ?? 0
    return unread > 0 ? `${unread} more active ${unread === 1 ? 'storm' : 'storms'} could not be read. See ${OFFICIAL}.` : null
  }

  /** On the map, because the panel is usually closed: an old cone must never pass for the newest. */
  function showNotice(all: readonly TropicalStorm[]): void {
    const lines: string[] = []
    if (on) {
      const old = age()
      if (old !== null && late()) lines.push(`Hurricanes were last updated ${Math.floor(old / 60_000)} min ago. Newer forecasts may be missing.`)
      else if (old === null && performance.now() - askedMs > FIRST_LOAD_MS) lines.push('Hurricanes could not be loaded. Trying again.')
      for (const s of all) {
        if (s.forecastLate) lines.push(`${titleOf(s)}: the newest forecast could not be loaded. ${s.forecast ? `The cone on the map is from ${when(s.forecast.issuedMs)}.` : 'There is no cone on the map.'}`)
        else if (isOld(s)) lines.push(`${titleOf(s)}: the cone on the map is old, from ${when(s.forecast!.issuedMs)}.`)
      }
      const unread = unreadText()
      if (unread) lines.push(unread)
    }
    const level = lines.length > 0 ? 'alarm' : 'note'
    if (past && all.length > 0) lines.push('Hurricanes are shown as they are now, not at the time of the past scan on the map.')
    const text = lines.join(' ')
    if (notice.textContent !== text) notice.textContent = text
    if (notice.dataset['level'] !== level) notice.dataset['level'] = level
    notice.hidden = text === ''
  }

  function showList(all: readonly TropicalStorm[]): void {
    list.hidden = !on
    const none = age() === null ? 'Not loaded yet.' : all.length === 0 && !unreadText() ? NO_STORMS : null
    const key = JSON.stringify([on, none, unreadText(), updated(), all.map((s) => [s.id, titleOf(s), strengthText(s, unit)])])
    if (key === listed) return
    listed = key
    const buttons = all.map((s) => {
      const button = make('button', '', 'tropical-item')
      button.dataset['key'] = s.id
      button.append(make('span', titleOf(s)), make('small', strengthText(s, unit)))
      button.addEventListener('click', () => { pick(s.id); goTo(s) })
      return button
    })
    const words = [none, unreadText(), age() === null ? null : `${updated()}. From the National Hurricane Center.`].filter((w) => w !== null)
    refill(list, [...buttons, make('p', words.join(' '), 'tropical-help')])
  }

  function build(all: readonly TropicalStorm[]): void {
    const head = make('header')
    const close = make('button', 'Close', 'tropical-close')
    close.addEventListener('click', () => show(false))
    const line = make('small', updated(), 'tropical-updated')
    line.dataset['level'] = late() ? 'late' : 'fresh'
    head.append(make('h2', 'Hurricanes'), line, close)
    if (past) head.append(make('p', 'These are the storms as they are now, not at the time of the past scan on the map.'))
    // The chosen one first.
    const order = all.toSorted((a, b) => Number(b.id === selected) - Number(a.id === selected))
    const words = [all.length === 0 ? (age() === null ? 'Not loaded yet.' : NO_STORMS) : `${CONE_HELP} ${NOT_HERE}`, unreadText()].filter((w) => w !== null)
    refill(panel, [head, ...order.map(describe), ...words.map((w) => make('p', w, 'tropical-about'))])
  }

  function describe(s: TropicalStorm): HTMLElement {
    const box = make('article', '', 'tropical-storm')
    box.dataset['key'] = s.id
    box.style.setProperty('--kind', strengthOf(strengthAt(s.windKt)).color)
    const ends = make('p', strengthText(s, unit))
    ends.className = 'ends'
    const facts = make('ul')
    const say = (text: string | null) => { if (text) facts.append(make('li', text)) }
    // The full view as in the advisory, by the degrees it moves toward.
    if (s.move) {
      const { towardDeg, ms } = s.move
      say(ms === 0 ? 'Hardly moving' : simple ? `Moving ${movement(towardDeg + 180, ms)}` : `Moving toward ${Math.round(towardDeg)}° at ${speed(ms, unit)}`)
    }
    if (!simple) {
      say(s.pressureMb === null ? null : `Lowest pressure: ${s.pressureMb} mb`)
      say(`Center: ${Math.abs(s.lat).toFixed(1)}° ${s.lat < 0 ? 'S' : 'N'}, ${Math.abs(s.lon).toFixed(1)}° ${s.lon < 0 ? 'W' : 'E'}`)
    }
    const button = make('button', 'Show on the map', 'tropical-go')
    button.dataset['key'] = s.id
    button.addEventListener('click', () => { selected = s.id; goTo(s); update() })
    box.append(make('h3', titleOf(s)), ends, make('p', `As of ${when(s.asOfMs)}`), facts, button)
    const { forecast } = s
    if (forecast && (forecast.coast.length > 0)) {
      const kinds = make('ul')
      kinds.className = 'coast'
      for (const { kind, name, color } of COAST_KINDS) {
        if (!forecast.coast.some((c) => c.kind === kind)) continue
        const swatch = make('i')
        swatch.style.background = color
        const row = make('li')
        row.append(swatch, make('span', name))
        kinds.append(row)
      }
      box.append(make('h4', 'On the coast'), kinds)
    }
    const ahead = aheadOf(s)
    if (ahead.length > 0) {
      const rows = make('ul')
      rows.className = 'ahead'
      for (const p of ahead) {
        const swatch = make('i', p.strength)
        const { color, name } = strengthOf(p.strength)
        swatch.style.background = color
        swatch.title = name
        const row = make('li')
        row.append(swatch, make('span', when(p.timeMs)), make('b', windText(p.windKt, unit)))
        rows.append(row)
      }
      box.append(make('h4', 'Forecast: highest wind near the center'), rows)
    }
    const number = (advisory: string) => (advisory ? `advisory ${advisory}, ` : '')
    const source = forecast ? `Cone and forecast: ${officeOf(s.id)}, ${number(forecast.advisory)}${when(forecast.issuedMs)}` : `${officeOf(s.id)}. There is no cone for this storm right now.`
    const credit = make('small', `${source}${s.forecastLate && forecast ? '. A newer one could not be loaded yet.' : isOld(s) ? '. This is old.' : ''}`, 'tropical-source')
    box.append(credit)
    return box
  }

  function show(open: boolean): void {
    if (open) opened()
    panel.hidden = !open
    built = ''
    if (!open) selected = null
    update()
    panel.scrollTop = 0
  }
  function pick(id: string): void {
    selected = id
    show(true)
  }

  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open], :popover-open')) show(false)
  })
  setInterval(update, 5000)
  update()

  return {
    pick,
    /** Every place on the map that a click can mean, with the storm it belongs to. */
    drawn: () => storms().flatMap((s) => [{ id: s.id, lon: s.lon, lat: s.lat }, ...aheadOf(s).map(({ lon, lat }) => ({ id: s.id, lon, lat }))]),
    close: () => { if (!panel.hidden) show(false) },
    /** Whether hurricanes are shown at all. */
    setOn(next: boolean): void {
      if (next === on) return
      on = next
      status = time = null // What was known may be hours old when it is switched on again.
      askedMs = performance.now()
      update()
    },
    setLook(next: { utc: boolean; unit: SpeedUnit; simple: boolean }): void {
      ;({ utc, unit, simple } = next)
      update()
    },
    setPast(next: boolean): void {
      if (next === past) return
      past = next
      update()
    },
    receive(next: TropicalStatus): void {
      status = next
      time = new SteadyTime(next.nowMs)
      update()
    },
  }
}
