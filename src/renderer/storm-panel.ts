import { SteadyTime } from '../core/steady-time'
import { STORM_PARTS, countParts, describeHail, describeMovement, describeRotation, hasTvs, visibleStorms, type StormPart, type StormView } from '../core/storm-view'
import type { Storm, StormStatus } from '../shared/api'
import { make, refill } from './dom'

/** The main process drops old storms too. This one also works if it falls silent. */
const OVER_MS = 27 * 60_000
/** Short trouble is common and solves itself, so it is only shown in the panel. */
const NOTICE_AFTER_MS = 45_000

/** Rotation outside any storm already has a full name. */
const nameOf = (id: string) => (id.length > 2 ? id : `Storm ${id}`)

export interface StormPanelDeps {
  panel: HTMLElement
  button: HTMLButtonElement
  notice: HTMLElement
  changed(view: StormView, shown: ReadonlySet<StormPart>, selected: string | null): void
  goTo(storm: Storm): void
  opened(): void
}

/** The storms of the chosen radar: what to show, the list, and the details of one. */
export function createStormPanel({ panel, button, notice, changed, goTo, opened }: StormPanelDeps) {
  const shown = new Set<StormPart>(STORM_PARTS.filter((p) => p.on).map((p) => p.part))
  let status: StormStatus | null = null
  let time: SteadyTime | null = null
  let picked: string | null = null
  /** The storm that was open when it disappeared. */
  let gone: string | null = null
  let looping = false
  let troubleSince: number | null = null
  let drawn = ''
  let built = ''

  const isOver = () => status?.timeMs != null && time !== null && time.atLeast() - status.timeMs > OVER_MS
  const view = (): StormView => (status && !isOver() ? visibleStorms(status, shown) : { storms: [], rotations: [] })

  function update(): void {
    // Not the same as "no storms": nothing says that they are over.
    if (isOver()) status = { ...status!, timeMs: null, storms: [], rotations: [], problem: status!.problem ?? 'Storm tracks are out of date. Waiting for new ones.' }
    if (picked && !status?.storms.some((s) => s.id === picked)) {
      // With a problem, its data may only be late.
      if (status?.timeMs != null && !status.problem) gone = picked
      picked = null
    }
    if (gone && status?.storms.some((s) => s.id === gone)) gone = null
    const now = view()
    button.querySelector('b')!.textContent = status?.timeMs != null ? String(now.storms.length) : ''
    showNotice()
    const key = JSON.stringify([now, [...shown], picked, looping])
    if (key !== drawn) {
      drawn = key
      changed(looping ? { storms: [], rotations: [] } : now, shown, picked)
    }
    const content = JSON.stringify([key, gone, status?.site, status?.timeMs, status?.problem, status?.loading, status?.detailed, status && countParts(status)])
    if (!panel.hidden && content !== built) {
      built = content
      build(now)
    }
  }

  /** On the map as well, because the panel is usually closed. */
  function showNotice(): void {
    troubleSince = status?.problem ? (troubleSince ?? performance.now()) : null
    let text = ''
    if (troubleSince !== null && performance.now() - troubleSince > NOTICE_AFTER_MS) {
      text = status!.problem!
      if (status!.timeMs !== null && time) text += ` Storms shown are ${Math.max(0, Math.round((time.now() - status!.timeMs) / 60_000))} min old.`
    }
    if (notice.textContent !== text) notice.textContent = text
    notice.hidden = text === ''
  }

  function build(now: StormView): void {
    const head = make('header')
    const close = make('button', 'Close', 'storms-close')
    close.addEventListener('click', () => show(false))
    const storm = status?.storms.find((s) => s.id === picked)
    if (storm) {
      const back = make('button', 'All storms', 'storms-back')
      back.addEventListener('click', () => { picked = gone = null; panel.scrollTop = 0; update() })
      head.append(back, close)
      refill(panel, [head, describe(storm)])
    } else {
      head.append(make('h2', 'Storms'), close)
      if (gone) head.append(make('p', `${nameOf(gone)} is not in the newest scan.`, 'storm-gone'))
      refill(panel, [head, switches(), ...notes(now), list(now)])
    }
  }

  function switches(): HTMLElement {
    const counts = status && countParts(status)
    const box = make('div')
    box.className = 'kinds'
    for (const { part, name } of STORM_PARTS) {
      const label = make('label')
      const input = make('input', '', `part-${part}`)
      input.type = 'checkbox'
      input.checked = shown.has(part)
      input.addEventListener('change', () => { input.checked ? shown.add(part) : shown.delete(part); update() })
      label.append(input, make('span', name), make('b', status?.timeMs != null ? String(counts![part]) : ''))
      box.append(label)
    }
    return box
  }

  function notes(now: StormView): HTMLElement[] {
    const lines: string[] = []
    if (looping) lines.push('Storms are off the map while you look at past scans.')
    if (status?.problem) lines.push(status.problem)
    if (status?.timeMs != null) lines.push(`From the ${new Date(status.timeMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} scan of ${status.site}. Marks ahead of a storm are 15 minutes apart.`)
    else if (!status) lines.push('Choose a radar to see its storms.')
    else if (status.loading) lines.push('Loading storms.')
    else if (!status.problem) lines.push('No storms are being tracked.')
    if (status?.timeMs != null && now.storms.length === 0) lines.push('None of the kinds you chose right now.')
    return lines.map((line) => make('p', line, 'storm-note'))
  }

  function list({ storms, rotations }: StormView): HTMLElement {
    const items = make('ul')
    for (const s of storms) {
      const tvs = hasTvs(s, rotations)
      const item = make('button', '', 'storm-item')
      item.style.setProperty('--kind', tvs ? 'var(--alarm)' : 'transparent')
      const strongest = Math.max(0, ...rotations.filter((r) => r.storm === s.id).map((r) => r.rank))
      const extra = [tvs ? 'Tornado signature' : '', strongest ? `Rotation strength ${strongest}` : '', s.details?.hail?.chance ? `Hail ${s.details.hail.chance}%` : ''].filter(Boolean)
      item.dataset['key'] = s.id
      item.append(make('strong', s.details ? `${s.id}, ${s.details.maxDbz} dBZ` : s.id), make('span', s.alone ? 'Not part of a tracked storm' : describeMovement(s)))
      if (extra.length > 0) item.append(make('small', extra.join(', ')))
      item.addEventListener('click', () => { pick(s); goTo(s) })
      const row = make('li')
      row.append(item)
      items.append(row)
    }
    return items
  }

  function describe(s: Storm): HTMLElement {
    const all = status!.rotations
    const box = make('article', '', 'storm')
    const tvs = hasTvs(s, all)
    box.style.setProperty('--kind', tvs ? 'var(--alarm)' : 'var(--line)')
    box.append(make('h3', nameOf(s.id)))
    if (tvs) box.append(make('p', 'Tornado signature (TVS): the radar sees tight rotation. This is not proof of a tornado, and tornadoes also happen without it.', 'storm-tvs'))
    const facts = make('ul')
    facts.append(make('li', s.alone ? 'Not part of a storm that the radar tracks' : describeMovement(s)))
    if (s.details) facts.append(make('li', `Strongest echo: ${s.details.maxDbz} dBZ`), make('li', `Top: ${s.details.topAtLeast ? 'at least ' : ''}${Math.round(s.details.topKft * 1000).toLocaleString('en-US')} ft`), make('li', `Water in the storm (VIL): ${s.details.vil} kg/m²`))
    if (!s.alone) facts.append(make('li', describeHail(s, status!.detailed)))
    facts.append(...all.filter((r) => r.storm === s.id).map((r) => make('li', describeRotation(r))))
    box.append(facts, make('small', 'Found by the radar\'s own software, which can miss things or be wrong.'))
    return box
  }

  function show(open: boolean): void {
    if (open) opened()
    else if (panel.contains(document.activeElement)) button.focus() // Else the keyboard loses its place.
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (!open) picked = null
    built = ''
    gone = null
    update()
    panel.scrollTop = 0 // Has no effect while it is hidden.
  }
  function pick(s: Storm): void {
    picked = s.id
    show(true)
  }

  button.addEventListener('click', () => show(panel.hidden === true))
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open], :popover-open')) show(false)
  })
  setInterval(update, 5000)

  return {
    pick,
    close: () => { if (!panel.hidden) show(false) },
    /** What is on the map now. */
    drawn: (): Storm[] => (looping ? [] : view().storms),
    clear(): void { status = picked = gone = troubleSince = null; update() },
    receive(next: StormStatus): void {
      status = next
      time = new SteadyTime(next.nowMs)
      update()
    },
    setLooping(on: boolean): void {
      if (on === looping) return
      looping = on
      update()
    },
  }
}
