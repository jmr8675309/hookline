import { clockTime } from '../core/format'
import { infoOf } from '../core/products/catalog'
import { AVERAGE, describeChoice, isOver as isStormOver, readTyped, scanMotion, type MotionChoice } from '../core/products/motion'
import { SteadyTime } from '../core/steady-time'
import { STORM_COLUMNS, STORM_PARTS, countParts, describeGone, describeSort, hasTvs, nextSort, partName, sortTable, stormFacts, stormName, stormRow, stormTable, tvsCaution, visibleStorms, type StormPart, type StormSort, type StormView } from '../core/storm-view'
import type { Storm, StormStatus } from '../shared/api'
import { FIRST_KEPT } from '../shared/kept'
import { make, refill } from './dom'

/** The main process drops old storms too. This one also works if it falls silent. */
const OVER_MS = 27 * 60_000
/** Short trouble is common and solves itself, so it is only shown in the panel. */
const NOTICE_AFTER_MS = 45_000

export interface StormPanelDeps {
  panel: HTMLElement
  button: HTMLButtonElement
  notice: HTMLElement
  /** `simple`: the map names storms in plain words, as the list does. */
  changed(view: StormView, shown: ReadonlySet<StormPart>, selected: string | null, simple: boolean): void
  goTo(storm: Storm): void
  opened(): void
  /** The switches that are on at the start, as they were kept. */
  parts?: readonly StormPart[]
  /** A switch was changed: all that are on now, so that they can be kept. */
  switched?(parts: StormPart[]): void
  /** Whose movement storm-relative velocity is to take out from now on. */
  movement(choice: MotionChoice): void
  /** Where the chosen radar stands, for the bearing and distance of a storm. */
  radar(): { lat: number; lon: number } | null
}

/** The storms of the chosen radar: what to show, the list, and the details of one. */
export function createStormPanel({ panel, button, notice, changed, goTo, opened, parts = FIRST_KEPT.stormParts, switched, movement, radar }: StormPanelDeps) {
  const shown = new Set<StormPart>(parts)
  let status: StormStatus | null = null
  let time: SteadyTime | null = null
  let picked: string | null = null
  /** The storm that was open when it disappeared. */
  let gone: string | null = null
  let looping = false
  /** The simple view: plain words, and none of the radar's codes and numbers. */
  let simple = false
  /** Times in UTC. */
  let utc = false
  let troubleSince: number | null = null
  let drawn = ''
  let built = ''
  /** A map shows storm-relative velocity, so the panel offers whose movement it takes out. */
  let relative = false
  let taking: MotionChoice = AVERAGE
  /** The chosen storm, when it stopped being tracked and the average took over. */
  let lost: string | null = null
  /** The full view can show the storms as a table, in the order of one of its columns. Null: the most dangerous first, as in the list. */
  let asTable = false
  let sort: StormSort | null = null
  /** What stands in the two boxes for a typed movement, and why it could not be used. */
  const typed = { from: '', knots: '', error: '' }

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
    const key = JSON.stringify([now, [...shown], picked, looping, simple])
    if (key !== drawn) {
      drawn = key
      changed(looping ? { storms: [], rotations: [] } : now, shown, picked, simple)
    }
    const content = JSON.stringify([key, utc, gone, status?.site, status?.timeMs, status?.problem, status?.loading, status?.detailed, status && countParts(status), relative, taking, lost, typed.error, relative && status?.storms.map((s) => s.movement), asTable, sort, asTable && radar()])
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
      panel.classList.remove('wide')
      refill(panel, [head, describe(storm), ...(relative ? [taken()] : [])])
    } else {
      // The simple view keeps its plain list. An empty table would say nothing that the notes do not.
      const tabled = asTable && !simple && now.storms.length > 0
      panel.classList.toggle('wide', tabled)
      head.append(make('h2', 'Storms'), close)
      if (gone) head.append(make('p', describeGone(gone, simple), 'storm-gone'))
      refill(panel, [head, switches(), ...(relative ? [taken()] : []), ...(simple ? [] : [shapes()]), ...notes(now), tabled ? table(now) : list(now)])
    }
  }

  function switches(): HTMLElement {
    const counts = status && countParts(status)
    const box = make('div')
    box.className = 'kinds'
    for (const { part } of STORM_PARTS) {
      const label = make('label')
      const input = make('input', '', `part-${part}`)
      input.type = 'checkbox'
      input.checked = shown.has(part)
      input.addEventListener('change', () => {
        input.checked ? shown.add(part) : shown.delete(part)
        switched?.(STORM_PARTS.map((p) => p.part).filter((p) => shown.has(p)))
        update()
      })
      label.append(input, make('span', partName(part, simple)), make('b', status?.timeMs != null ? String(counts![part]) : ''))
      box.append(label)
    }
    return box
  }

  function take(next: MotionChoice): void {
    taking = next
    lost = null
    typed.error = ''
    movement(next)
    update()
  }

  /** On each storm that has a movement. Pressed again, it gives the choice back to the average. */
  function useButton(s: Storm): HTMLElement {
    const use = make('button', 'Use this storm\'s movement', 'storm-use')
    const on = taking.by === 'storm' && taking.id === s.id
    use.dataset['key'] = s.id
    use.setAttribute('aria-pressed', String(on))
    use.addEventListener('click', () => take(on ? AVERAGE : { by: 'storm', id: s.id }))
    return use
  }

  /** Whose movement storm-relative velocity takes out, the way back to the average, and in the full view a movement to type. */
  function taken(): HTMLElement {
    const box = make('section', '', 'movement')
    box.className = 'movement'
    const now = status ? scanMotion(status.storms.map((s) => s.movement), status.storms.map((s) => s.id)) : null
    box.append(make('p', describeChoice(taking, now, { name: infoOf('SRV')[simple ? 'plain' : 'name'], simple, past: looping }), 'movement-now'))
    if (lost) box.append(make('p', `${simple ? 'The storm you chose' : `Storm ${lost}`} is no longer tracked, so the average of all storms is taken out again.`, 'movement-lost'))
    if (taking.by !== 'average') {
      const back = make('button', 'Use the average of all storms', 'movement-average')
      back.addEventListener('click', () => take(AVERAGE))
      box.append(back)
    }
    if (!simple) box.append(typedBoxes())
    if (!simple && typed.error) {
      const error = make('p', typed.error, 'movement-error')
      error.setAttribute('role', 'alert')
      box.append(error)
    }
    return box
  }

  /** As the radar's storm table gives a movement: where it comes from, and its speed in knots. */
  function typedBoxes(): HTMLElement {
    const row = make('div')
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', 'Type a movement')
    const use = () => {
      const read = readTyped(typed.from, typed.knots)
      if (typeof read !== 'string') return take({ by: 'typed', motion: read })
      typed.error = read
      update()
    }
    const box = (part: 'from' | 'knots', name: string) => {
      const input = make('input', '', `movement-${part}`)
      input.type = 'text'
      input.inputMode = 'decimal'
      input.autocomplete = 'off'
      input.setAttribute('aria-label', name)
      input.value = typed[part]
      input.addEventListener('input', () => { typed[part] = input.value })
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') use() })
      return input
    }
    const go = make('button', 'Use', 'movement-use')
    go.addEventListener('click', use)
    row.append('Or type one: from ', box('from', 'Direction it comes from, in degrees'), '° at ', box('knots', 'Speed in knots'), ' kt ', go)
    return row
  }

  function notes(now: StormView): HTMLElement[] {
    const lines: string[] = []
    if (looping) lines.push('Storms are off the map while you look at past scans.')
    if (status?.problem) lines.push(status.problem)
    if (status?.timeMs != null) lines.push(`From the ${clockTime(status.timeMs, time?.now() ?? Date.now(), { utc })} scan of ${status.site}. Marks ahead of a storm are 15 minutes apart.`)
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
      const { title, movement, extra } = stormRow(s, status!, rotations, simple)
      item.dataset['key'] = s.id
      item.append(make('strong', title), make('span', movement))
      if (extra.length > 0) item.append(make('small', extra.join(', ')))
      item.addEventListener('click', () => { pick(s); goTo(s) })
      const row = make('li')
      row.append(item)
      if (relative && s.movement) {
        const use = useButton(s)
        use.style.setProperty('--kind', tvs ? 'var(--alarm)' : 'transparent')
        row.append(use)
      }
      items.append(row)
    }
    return items
  }

  /** List or table, in the full view. */
  function shapes(): HTMLElement {
    const box = make('div')
    box.className = 'shapes'
    box.setAttribute('role', 'group')
    box.setAttribute('aria-label', 'Show the storms as')
    for (const [name, on] of [['List', false], ['Table', true]] as const) {
      const choice = make('button', name, `storms-as-${name.toLowerCase()}`)
      choice.setAttribute('aria-pressed', String(asTable === on))
      choice.addEventListener('click', () => { asTable = on; update() })
      box.append(choice)
    }
    return box
  }

  /** One row a storm, with the radar's numbers side by side. A heading sorts, a row opens its storm. */
  function table(now: StormView): HTMLElement {
    const [wrap, grid, head, body] = [make('div'), make('table', '', 'storm-table'), make('thead'), make('tbody')]
    wrap.className = 'storm-table'
    const top = make('tr')
    for (const { key, name, help } of STORM_COLUMNS) {
      const th = make('th')
      th.scope = 'col'
      th.setAttribute('aria-sort', sort?.column !== key ? 'none' : sort.down ? 'descending' : 'ascending')
      const by = make('button', name, `sort-${key}`)
      by.dataset['key'] = key
      by.title = help
      by.addEventListener('click', () => { sort = nextSort(sort, key); update() })
      th.append(by)
      top.append(th)
    }
    head.append(top)
    for (const { storm: s, tvs, cells } of sortTable(stormTable(now, radar()), sort)) {
      const row = make('tr', '', 'storm-row')
      row.dataset['key'] = s.id
      row.style.setProperty('--kind', tvs ? 'var(--alarm)' : 'transparent')
      for (const { key } of STORM_COLUMNS) {
        const { text, value } = cells[key]
        const td = make('td')
        if (value === null) td.className = 'none'
        if (key === 'id') {
          // The way in for the keyboard. A click anywhere on the row does the same.
          const open = make('button', text, 'storm-open')
          open.dataset['key'] = s.id
          td.append(open)
        } else td.textContent = text
        row.append(td)
      }
      row.addEventListener('click', () => { pick(s); goTo(s) })
      body.append(row)
    }
    grid.append(make('caption', describeSort(sort)), head, body)
    wrap.append(grid)
    return wrap
  }

  function describe(s: Storm): HTMLElement {
    const all = status!.rotations
    const box = make('article', '', 'storm')
    const tvs = hasTvs(s, all)
    box.style.setProperty('--kind', tvs ? 'var(--alarm)' : 'var(--line)')
    box.append(make('h3', stormName(s, status!, simple)))
    if (tvs) box.append(make('p', tvsCaution(simple), 'storm-tvs'))
    const facts = make('ul')
    facts.append(...stormFacts(s, status!, simple).map((fact) => make('li', fact)))
    box.append(facts)
    if (relative && s.movement) box.append(useButton(s))
    box.append(make('small', 'Found by the radar\'s own software, which can miss things or be wrong.'))
    return box
  }

  function show(open: boolean): void {
    if (open) opened()
    else if (panel.contains(document.activeElement)) button.focus() // Else the keyboard loses its place.
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    if (!open) picked = lost = null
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
  // What is typed into a box is text. The same keys pick a product or step the loop elsewhere in the window.
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && (e.target as Element).matches?.('input[type="text"]')) e.stopPropagation()
  })
  setInterval(update, 5000)

  return {
    pick,
    close: () => { if (!panel.hidden) show(false) },
    /** What is on the map now. */
    drawn: (): Storm[] => (looping ? [] : view().storms),
    /** Another radar was chosen. Its storms are other storms, so a chosen one does not carry over. A typed movement does. */
    clear(): void {
      status = picked = gone = troubleSince = lost = null
      if (taking.by === 'storm') take(AVERAGE)
      else update()
    },
    receive(next: StormStatus): void {
      status = next
      time = new SteadyTime(next.nowMs)
      if (isStormOver(taking, next)) {
        const { id } = taking as { id: string }
        take(AVERAGE)
        lost = id
      }
      update()
    },
    /** Whether a map shows storm-relative velocity. */
    setRelative(on: boolean): void {
      if (on === relative) return
      relative = on
      update()
    },
    setLooping(on: boolean): void {
      if (on === looping) return
      looping = on
      update()
    },
    /** The list, the details and the names on the map follow the view. */
    setSimple(on: boolean): void {
      if (on === simple) return
      simple = on
      update()
    },
    /** The time of the scan in UTC, or in the zone of this computer. */
    setUtc(on: boolean): void {
      if (on === utc) return
      utc = on
      update()
    },
  }
}
