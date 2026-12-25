import { ALERT_KINDS, NOT_SHOWN, colorOf, hasStarted, isActive, isLate, type Alert, type AlertKind, type Outline } from '../core/alerts'
import { SteadyTime } from '../core/steady-time'
import type { AlertStatus } from '../shared/api'
import { make, refill } from './dom'

const FIRST_LOAD_MS = 30_000
const NO_OUTLINE = 'It has no outline, so it is not on the map.'
const OUTLINES_OF_NOW = 'Warning outlines are those of now, not of the past scan on the map.'

const clockTime = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
/** A time today needs no date. */
function when(ms: number, nowMs: number): string {
  const day = new Date(ms).toDateString() === new Date(nowMs).toDateString() ? '' : `${new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, `
  return day + clockTime(ms)
}
const until = (ms: number | null, nowMs: number) => (ms === null ? 'Until further notice' : `Until ${when(ms, nowMs)}`)
/** A start is days away at most, so the day of the week says which day. */
function starts(ms: number, nowMs: number): string {
  const days = Math.abs(ms - nowMs) / 86_400_000
  if (days >= 6) return `Starts ${when(ms, nowMs)}`
  const day = new Date(ms).toDateString() === new Date(nowMs).toDateString() ? '' : `${new Date(ms).toLocaleDateString([], { weekday: 'short' })} `
  return `Starts ${day}${clockTime(ms)}`
}
function left(ms: number | null, nowMs: number): string {
  if (ms === null) return ''
  const minutes = Math.ceil((ms - nowMs) / 60_000)
  return minutes < 90 ? `${minutes} min left` : minutes < 2880 ? `${Math.round(minutes / 60)} h left` : `${Math.round(minutes / 1440)} days left`
}

/** Several of one kind are often in effect at once, so the kind alone does not say which. */
const nameOf = ({ title, area }: Alert) => (area ? `${title} (${area.length > 60 ? `${area.slice(0, 57).trimEnd()}...` : area})` : title)

export interface AlertPanelDeps {
  panel: HTMLElement
  button: HTMLButtonElement
  notice: HTMLElement
  /** The outlines to draw, or the chosen warning, have changed. */
  changed(shown: Outline[], selected: string | null): void
  goTo(alert: Alert): void
  opened(): void
  /** The outline color of a kind, when it is not the usual one. */
  color?(kind: AlertKind): string
}

/** The list of warnings, and the full text of one or of several at one place. */
export function createAlertPanel({ panel, button, notice, changed, goTo, opened, color = colorOf }: AlertPanelDeps) {
  const hidden = new Set<AlertKind>(['flood']) // Often over a hundred at once, and lasting for days.
  let all: Alert[] = []
  let time: SteadyTime | null = null
  let sure: SteadyTime | null = null
  let agoMs: number | null = null
  /** Checks that have failed since the list came. */
  let missed = 0
  const openedMs = performance.now()
  /** `updated`: a newer message took its place while it was open. */
  let picked: { alert: Alert; updated: boolean }[] = []
  /** Names of warnings that ended while they were open. */
  let ended: string[] = []
  /** Lines that change while the panel stays as it is: time left, and when the list came. */
  let liveLines: (() => void)[] = []
  let drawn = ''
  let built = ''
  let past = false
  // Beside the number, small and gray: how many more there are that the switches keep off the map and out of the list.
  const more = make('small', '', 'alerts-hidden-count')
  more.hidden = true
  button.append(' ', more)

  const nowMs = () => time?.now() ?? Date.now()
  /** The clocks disagree, for example after the PC's clock was changed. New data settles it. */
  const maybeOver = (a: Alert) => !isActive(a, nowMs())
  /**
   * Sent ahead of its time. By the later of the two clocks: one that may have started
   * must not be passed off as still to come.
   */
  const waiting = (a: Alert) => !hasStarted(a, nowMs())
  const endsText = (a: Alert) => (waiting(a) ? starts(a.startsMs!, nowMs()) : until(a.endsMs, nowMs()) + (maybeOver(a) ? ', may have ended' : ''))
  /** How long ago the list was received. */
  const age = () => (agoMs === null || !time ? null : agoMs + time.elapsed())
  const late = () => isLate(age() ?? 0, missed)
  const active = () => all.filter((a) => isActive(a, sure?.atLeast() ?? Date.now()))
  const shown = () => active().filter((a) => !hidden.has(a.kind))

  function update(): void {
    const visible = shown()
    const known = active()
    if (picked.length > 0) {
      picked = picked.flatMap((p) => {
        const same = known.find((a) => a.id === p.alert.id)
        if (same) return [{ ...p, alert: same }]
        // An update is a new message. Whoever is reading must stay with the same warning.
        const next = known.find((a) => a.replaces.includes(p.alert.id)) ?? known.find((a) => a.event === p.alert.event)
        if (next) return [{ alert: next, updated: true }]
        ended.push(nameOf(p.alert))
        return []
      }).filter((p, i, list) => list.findIndex((q) => q.alert.id === p.alert.id) === i)
    }
    const selected = picked[0]?.alert.id ?? null
    const outlines: Outline[] = visible.map((a) => (waiting(a) ? { ...a, waiting: true } : a))
    const key = JSON.stringify([outlines.map((a) => [a.id, a.waiting]), selected])
    if (key !== drawn) {
      drawn = key
      changed(outlines, selected)
    }
    button.querySelector('b')!.textContent = agoMs !== null ? String(visible.length) : ''
    const unseen = agoMs !== null ? known.length - visible.length : 0
    const hint = unseen > 0 ? `+${unseen} hidden` : ''
    if (more.textContent !== hint) more.textContent = hint
    more.hidden = hint === ''
    const worst = visible[0]
    // The bar stays black and white. Only a tornado warning gives the number a color.
    if (worst?.kind === 'tornado') button.style.setProperty('--kind', color('tornado'))
    else button.style.removeProperty('--kind')
    showNotice(visible.some((a) => a.rings.length > 0))
    // Only what is on show. Most changes are about warnings elsewhere.
    const content = picked.length > 0 ? null : [visible, visible.map(maybeOver), known.map((a) => a.kind), [...hidden]]
    const soon = (picked.length > 0 ? picked.map((p) => p.alert) : visible).map(waiting)
    const view = JSON.stringify([picked, content, soon, agoMs !== null, ended, past])
    if (!panel.hidden && view !== built) {
      built = view
      build(known, visible)
    } else for (const refresh of liveLines) refresh() // Rebuilding would undo a text selection.
  }

  /**
   * Old warnings must never pass for current ones, and neither must the outlines of now for
   * those of a past scan. On the map, because the panel is usually closed.
   */
  function showNotice(outlined: boolean): void {
    const lines: string[] = []
    const old = age()
    if (old !== null && late()) lines.push(`Warnings were last updated ${Math.floor(old / 60_000)} min ago. Newer ones may be missing.`)
    else if (old === null && performance.now() - openedMs > FIRST_LOAD_MS) lines.push('Warnings could not be loaded. Trying again.')
    // Trouble is in the color of a caution. A plain fact about what is on the map is not.
    const level = lines.length > 0 ? 'alarm' : 'note'
    if (past && outlined) lines.push(OUTLINES_OF_NOW)
    const text = lines.join(' ')
    if (notice.textContent !== text) notice.textContent = text
    if (notice.dataset['level'] !== level) notice.dataset['level'] = level
    notice.hidden = text === ''
  }

  function build(known: Alert[], visible: Alert[]): void {
    liveLines = []
    const head = make('header')
    const close = make('button', 'Close', 'alerts-close')
    close.addEventListener('click', () => show(false))
    // In the header, which stays in sight for someone who has scrolled.
    const news: HTMLElement[] = []
    const some = (picked.length > 0 ? picked.map((p) => p.alert) : visible).some(waiting)
    if (past) news.push(make('p', `These are the warnings ${some ? 'in effect now or still to start' : 'in effect now'}, not at the time of the past scan on the map.`, 'alerts-past'))
    const updated = picked.filter((p) => p.updated).map((p) => p.alert)
    const latest = clockTime(Math.max(...updated.map((a) => a.sentMs)))
    if (ended.length === 1) news.push(make('p', `${ended[0]} is no longer in effect.`, 'alerts-ended'))
    else if (ended.length > 1) news.push(make('p', `No longer in effect: ${ended.join(', ')}.`, 'alerts-ended'))
    if (updated.length === 1) news.push(make('p', `${nameOf(updated[0]!)} was updated at ${latest}, while you had it open.`, 'alert-updated'))
    else if (updated.length > 1) news.push(make('p', `${updated.length} of these were updated while you had them open, the latest at ${latest}.`, 'alert-updated'))
    if (picked.length > 0) {
      const back = make('button', 'All warnings', 'alerts-back')
      back.addEventListener('click', () => { picked = []; ended = []; panel.scrollTop = 0; update() })
      head.append(back, updatedLine(), close, ...news)
      refill(panel, [head, ...picked.map((p) => describe(p.alert, p.updated))])
    } else {
      head.append(make('h2', 'Warnings'), updatedLine(), close, ...news)
      refill(panel, [head, kindSwitches(known), ...hiddenNote(known), list(visible)])
    }
  }

  /** Every layer shows its own time. This one is the time of the last list that arrived, not of the last try. */
  function updatedLine(): HTMLElement {
    const line = make('small', '', 'alerts-updated')
    const say = () => {
      const old = age()
      const text = old === null ? 'Not loaded yet' : `Updated ${when(nowMs() - old, nowMs())}`
      if (line.textContent !== text) line.textContent = text
      line.dataset['level'] = late() ? 'late' : 'fresh'
    }
    say()
    liveLines.push(say)
    return line
  }

  function kindSwitches(known: Alert[]): HTMLElement {
    const box = make('div')
    box.className = 'kinds'
    for (const { kind, name } of ALERT_KINDS) {
      const count = known.filter((a) => a.kind === kind).length
      const label = make('label')
      const input = make('input', '', `kind-${kind}`)
      input.type = 'checkbox'
      input.checked = !hidden.has(kind)
      input.addEventListener('change', () => { input.checked ? hidden.delete(kind) : hidden.add(kind); update() })
      const swatch = make('i')
      swatch.style.background = color(kind)
      label.append(input, swatch, make('span', name), make('b', agoMs !== null ? String(count) : ''))
      box.append(label)
    }
    // Always in sight with the switches: an empty list is no all-clear for the kinds that are never asked for.
    box.append(make('small', `Only these kinds are shown. ${NOT_SHOWN}`, 'alerts-not-shown'))
    return box
  }

  /** At the top of the list, for whoever looks there for a warning that a switch keeps out. */
  function hiddenNote(known: Alert[]): HTMLElement[] {
    const unseen = known.filter((a) => hidden.has(a.kind))
    if (agoMs === null || unseen.length === 0) return []
    const kinds = ALERT_KINDS.filter(({ kind }) => unseen.some((a) => a.kind === kind)).map((k) => k.name.toLowerCase())
    const [are, them] = unseen.length === 1 ? ['is', 'it'] : ['are', 'them']
    return [make('p', `${unseen.length} more ${are} hidden: ${kinds.join(', ')}. Tick a kind above to show ${them}.`, 'alerts-hidden')]
  }

  function list(visible: Alert[]): HTMLElement {
    if (visible.length === 0) {
      const none = make('p', agoMs !== null ? 'None of the kinds you chose right now.' : 'Warnings have not loaded yet.', 'alerts-none')
      return none
    }
    const items = make('ul')
    for (const a of visible) {
      const item = make('button', '', 'alert-item')
      item.style.setProperty('--kind', color(a.kind))
      item.dataset['key'] = a.event
      item.append(make('strong', a.title), make('span', a.area), make('small', endsText(a)))
      if (a.rings.length === 0) item.append(make('small', NO_OUTLINE))
      item.addEventListener('click', () => { pick([a]); goTo(a) })
      const row = make('li')
      row.append(item)
      items.append(row)
    }
    return items
  }

  function describe(a: Alert, updated: boolean): HTMLElement {
    const box = make('article', '', 'alert')
    box.style.setProperty('--kind', color(a.kind))
    const ends = make('p')
    ends.className = 'ends'
    const line = () => {
      // One that has not started says when it will, and then until when, not how long is left.
      const rest = waiting(a) ? until(a.endsMs, nowMs()).toLowerCase() : maybeOver(a) ? '' : left(a.endsMs, nowMs())
      const text = [endsText(a), rest].filter(Boolean).join(', ')
      if (ends.textContent !== text) ends.textContent = text
    }
    line()
    liveLines.push(line)
    box.append(make('h3', a.title), ends)
    if (updated) box.append(make('p', `Updated at ${clockTime(a.sentMs)}`))
    box.append(make('p', a.area))
    if (a.rings.length === 0) box.append(make('p', NO_OUTLINE))
    if (a.facts.length > 0) {
      const facts = make('ul')
      facts.append(...a.facts.map((f) => make('li', f)))
      box.append(facts)
    }
    if (a.instruction) box.append(make('h4', 'What to do'), make('p', a.instruction))
    if (a.text) box.append(make('h4', 'Full text'), make('p', a.text))
    box.append(make('small', `${a.sender}, sent ${when(a.sentMs, nowMs())}`))
    return box
  }

  function show(open: boolean): void {
    if (open) opened()
    else if (panel.contains(document.activeElement)) button.focus() // Else the keyboard loses its place.
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    built = ''
    if (!open) picked = []
    ended = []
    update()
    panel.scrollTop = 0 // Has no effect while it is hidden.
  }
  /** Opens these warnings, the first one being the outline to stress. */
  function pick(alerts: Alert[]): void {
    picked = alerts.map((alert) => ({ alert, updated: false }))
    show(true)
  }

  button.addEventListener('click', () => show(panel.hidden === true))
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open], :popover-open')) show(false)
  })
  setInterval(update, 5000)
  update()

  return {
    pick, shown,
    setPast(on: boolean): void {
      if (on === past) return
      past = on
      update()
    },
    close: () => { if (!panel.hidden) show(false) },
    /** The colors of the kinds have changed. */
    recolor(): void {
      built = ''
      update()
    },
    receive(status: AlertStatus): void {
      time = new SteadyTime(status.nowMs)
      sure = new SteadyTime(status.atLeastMs)
      agoMs = status.agoMs
      missed = status.missed ?? 0
      if (JSON.stringify(status.alerts) !== JSON.stringify(all)) {
        all = status.alerts
        drawn = '' // An update may keep its id but change its outline.
      }
      update()
    },
  }
}
