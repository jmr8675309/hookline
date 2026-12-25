import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALERT_KINDS, NOT_SHOWN, type Alert, type AlertKind, type Outline } from '../src/core/alerts'
import { createAlertPanel, reachIn, type AlertPanelDeps, type AlertPlace } from '../src/renderer/alert-panel'
import type { AlertStatus } from '../src/shared/api'

/** As much of a page as the panel uses. Node has none. */
class El {
  children: El[] = []
  parentElement: El | null = null
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  hidden = false
  title = ''
  className = ''
  type = ''
  checked = false
  scrollTop = 0
  private own = ''
  private listeners: { type: string; listener: (e: object) => void }[] = []
  private props: Record<string, string> = {}
  readonly style = {
    background: '',
    setProperty: (name: string, value: string) => { this.props[name] = value },
    removeProperty: (name: string) => { delete this.props[name] },
    getPropertyValue: (name: string) => this.props[name] ?? '',
  }

  constructor(readonly tagName: string) {}

  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join('') }
  set textContent(text: string) {
    this.replaceChildren()
    this.own = text
  }
  setAttribute(name: string, value: string) { this.attributes[name] = value }
  contains(other: El | null): boolean { return other !== null && (other === this || this.contains(other.parentElement)) }
  append(...nodes: (El | string)[]) {
    for (const given of nodes) {
      const node = typeof given === 'string' ? new El('#text') : given
      if (typeof given === 'string') node.textContent = given
      node.parentElement = this
      this.children.push(node)
    }
  }
  replaceChildren(...nodes: El[]) {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...nodes)
  }
  all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]) }
  querySelectorAll(selector: string): El[] {
    const testid = /^\[data-testid="([^"]+)"\]$/.exec(selector)?.[1]
    return this.all().filter((e) => (testid ? e.dataset['testid'] === testid : e.tagName === selector))
  }
  querySelector(selector: string): El | null { return this.querySelectorAll(selector)[0] ?? null }
  addEventListener(type: string, listener: (e: object) => void) { this.listeners.push({ type, listener }) }
  fire(type: string) { for (const l of [...this.listeners]) if (l.type === type) l.listener({ type, target: this }) }
  focus() { active = this }
}
let active: El | null = null

const box = (x: number, y: number, s = 0.5): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
/** The time of every test. A Saturday evening, so that "today" and "tomorrow" are known. */
const NOW = new Date(2026, 11, 26, 18, 0).getTime()
const MIN = 60_000
const alert = (kind: AlertKind, more: Partial<Alert> = {}): Alert => ({
  id: `id-${kind}`, event: `event-${kind}`, replaces: [], kind, title: `${kind} title`, area: 'Some County, OK', facts: [], text: 'Text.', instruction: '',
  sender: 'NWS Norman OK', sentMs: NOW - MIN, endsMs: NOW + 25 * MIN, rings: [box(-97, 35.5)], ...more,
})

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  active = null
  vi.stubGlobal('addEventListener', () => {})
  vi.stubGlobal('document', { createElement: (tag: string) => new El(tag), get activeElement() { return active }, querySelector: () => null })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The radar of most tests. The warnings that `alert` makes are some 30 km from it. */
const KTLX: AlertPlace = { id: 'KTLX', lat: 35.33305, lon: -97.27775 }
/** An outline in New York, far beyond the reach of that radar. */
const FAR = { area: 'Far County, NY', rings: [box(-75, 42)] }

/** The panel on a page of its own, closed, as at the start. `radar`: the one that is chosen, if any. */
function open(radar: AlertPlace | null = KTLX, more: Partial<AlertPanelDeps> = {}) {
  const [panel, button, notice] = [new El('aside'), new El('button'), new El('p')]
  panel.hidden = true
  button.append(new El('b'))
  const drawn: { alerts: Outline[]; selected: string | null }[] = []
  const made = createAlertPanel({
    panel: panel as unknown as HTMLElement, button: button as unknown as HTMLButtonElement, notice: notice as unknown as HTMLElement,
    changed: (alerts, selected) => void drawn.push({ alerts, selected }), goTo() {}, opened() {}, ...more,
  })
  made.setPlace(radar)
  const find = (testid: string) => panel.querySelector(`[data-testid="${testid}"]`)
  const get = (testid: string) => {
    const found = find(testid)
    if (!found) throw new Error(`Nothing in the panel is called ${testid}`)
    return found
  }
  const send = (alerts: Alert[], more: Partial<AlertStatus> = {}) => made.receive({ alerts, agoMs: 0, nowMs: Date.now(), atLeastMs: Date.now(), ...more })
  const tick = (testid: string, on: boolean) => {
    get(testid).checked = on
    get(testid).fire('change')
  }
  /** What the bar says: the number, and the small text beside it when it is in sight. */
  const count = () => {
    const small = button.querySelector('small')!
    return [button.querySelector('b')!.textContent, ...(small.hidden ? [] : [small.textContent])].join(' ')
  }
  return { panel, button, notice, made, drawn, find, get, send, tick, count, toggle: () => button.fire('click'), items: () => panel.querySelectorAll('[data-testid="alert-item"]') }
}

describe('the kinds that were hidden the last time', () => {
  it('are hidden again, and no other kind is', () => {
    const t = open(KTLX, { hidden: ['severe', 'marine'] })
    t.send([alert('tornado'), alert('severe'), alert('marine'), alert('flood')])
    expect(t.drawn.at(-1)!.alerts.map((a) => a.kind)).toEqual(['tornado', 'flood'])
    expect(t.count()).toBe('2 +2 hidden')
    t.toggle()
    expect(ALERT_KINDS.filter(({ kind }) => !t.get(`kind-${kind}`).checked).map((k) => k.kind)).toEqual(['severe', 'marine'])
  })

  it('are only river and area floods when nothing was kept', () => {
    const t = open()
    t.toggle()
    expect(ALERT_KINDS.filter(({ kind }) => !t.get(`kind-${kind}`).checked).map((k) => k.kind)).toEqual(['flood'])
  })

  it('are told, all of them and in one order, each time a switch is changed', () => {
    const told: AlertKind[][] = []
    const t = open(KTLX, { hid: (kinds) => void told.push(kinds) })
    t.toggle()
    expect(told).toEqual([])
    t.tick('kind-tornado', false)
    t.tick('kind-flood', true)
    t.tick('kind-flood', false)
    expect(told).toEqual([['tornado', 'flood'], ['tornado'], ['tornado', 'flood']])
  })
})

describe('what the panel leaves out', () => {
  it('is said in one line under the kind switches, whatever is in the list', () => {
    const t = open()
    t.toggle()
    expect(t.get('alerts-not-shown').textContent).toBe(`Only these kinds are shown. ${NOT_SHOWN}`)
    t.send([alert('tornado')])
    expect(t.get('alerts-not-shown').textContent).toContain('does not show watches')
    expect(t.get('alerts-not-shown').parentElement!.className).toBe('kinds')
  })

  it('names the watches and the kinds of warning that are never asked for, and where to look instead', () => {
    for (const word of ['watches', 'winter', 'high wind', 'tropical', 'coastal', 'most marine', 'weather.gov']) expect(NOT_SHOWN).toContain(word)
    expect(NOT_SHOWN).not.toMatch(/https?:|www\./) // A place to look, not a link that opens.
  })

  it('is said in the About text too, with every kind that is shown', () => {
    const page = readFileSync(join(import.meta.dirname, '../src/renderer/index.html'), 'utf8')
    const about = /<p data-testid="about-warnings">(.*?)<\/p>/.exec(page)![1]!
    expect(about).toContain(NOT_SHOWN)
    for (const { name } of ALERT_KINDS) expect(about).toContain(name.toLowerCase())
    expect(about).not.toContain('<a')
  })

  it('calls the marine kind by what it is', () => {
    expect(ALERT_KINDS.find((k) => k.kind === 'marine')!.name).toBe('Special marine')
    const t = open()
    t.toggle()
    expect(t.get('kind-marine').parentElement!.textContent).toBe('Special marine')
  })
})

/** The short name of this computer's zone, which every time in the panel ends with. */
const zone = (ms: number) => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
const clock = (ms: number) => `${new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ${zone(ms)}`
const weekday = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short' })
/** A time with its day of the week and its date, in this computer's own order: "Sun, Jan 3, 6:00 PM CST" on one, "Sun 3 Jan, 18:00 GMT-6" on another. */
const dated = (ms: number) => `${new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(ms)}`
const HOUR = 60 * MIN

describe('a warning that has not started yet', () => {
  const start = NOW + 19 * HOUR // Sunday afternoon.
  const later = () => alert('flash', { startsMs: start, endsMs: start + 6 * HOUR })

  it('says when it starts in place of until when it lasts, and is marked for a dashed outline', () => {
    const t = open()
    t.send([alert('severe'), later()])
    expect(t.drawn.at(-1)!.alerts).toMatchObject([{ kind: 'severe' }, { kind: 'flash', waiting: true }])
    expect(t.drawn.at(-1)!.alerts[0]).not.toHaveProperty('waiting')
    t.toggle()
    const [severe, flash] = t.items().map((i) => i.querySelector('small')!.textContent)
    expect(severe).toBe(`Until ${clock(NOW + 25 * MIN)}`)
    expect(flash).toBe(`Starts ${weekday(start)} ${clock(start)}`)
    expect(t.items().map((i) => 'waiting' in i.dataset)).toEqual([false, true]) // Its line beside it is dashed as well.
    expect(flash).toMatch(/^Starts \S+ \S+/)
    // In the zone of this computer, and said so: the text of a warning gives the time of the warned place.
    expect(zone(start)).not.toBe('')
    expect(severe!.endsWith(` ${zone(NOW)}`)).toBe(true)
  })

  it('needs no day when it starts today, and gets its date when it is a week away', () => {
    const t = open()
    t.toggle()
    t.send([alert('flash', { startsMs: NOW + 2 * HOUR, endsMs: NOW + 5 * HOUR })])
    expect(t.items()[0]!.querySelector('small')!.textContent).toBe(`Starts ${clock(NOW + 2 * HOUR)}`)
    t.send([alert('flash', { startsMs: NOW + 8 * 24 * HOUR, endsMs: NOW + 9 * 24 * HOUR })])
    expect(t.items()[0]!.querySelector('small')!.textContent).toBe(`Starts ${dated(NOW + 8 * 24 * HOUR)}`)
  })

  it('says in its full text when it starts and until when, not how long is left', () => {
    const t = open()
    t.send([later()])
    t.made.pick([later()])
    const line = t.get('alert').querySelector('p')!.textContent
    // The end is another day, so it has its date. Day, month and zone keep their capitals in the middle of the line.
    const end = start + 6 * HOUR
    expect(line).toBe(`Starts ${weekday(start)} ${clock(start)}, until ${dated(end)}`)
    expect(line).not.toContain('left')
  })

  it('counts as in effect from the moment it starts, without a new list', () => {
    const t = open()
    t.send([later()])
    t.toggle()
    vi.advanceTimersByTime(19 * HOUR + 5000)
    expect(t.drawn.at(-1)!.alerts[0]).not.toHaveProperty('waiting')
    expect(t.items()[0]!.querySelector('small')!.textContent).toMatch(/^Until /)
  })

  it('goes by the later clock, so that one that may have started is never held back', () => {
    const t = open()
    t.send([later()])
    vi.setSystemTime(start + MIN) // The PC's clock alone says that it has started.
    vi.advanceTimersByTime(5000)
    expect(t.drawn.at(-1)!.alerts[0]).not.toHaveProperty('waiting')
  })

  it('is not called "in effect now" over a past scan', () => {
    const t = open()
    t.send([alert('severe')])
    t.toggle()
    t.made.setPast(true)
    expect(t.get('alerts-past').textContent).toBe('These are the warnings in effect now, not at the time of the past scan on the map.')
    t.send([alert('severe'), later()])
    expect(t.get('alerts-past').textContent).toBe('These are the warnings in effect now or still to start, not at the time of the past scan on the map.')
  })

  it('is as before when the feed gives no start', () => {
    const t = open()
    t.send([alert('severe', { startsMs: null }), alert('flash')])
    expect(t.drawn.at(-1)!.alerts.some((a) => 'waiting' in a)).toBe(false)
  })
})

describe('warnings of a kind that is switched off', () => {
  const floods = (n: number) => Array.from({ length: n }, (_, i) => alert('flood', { id: `flood-${i}`, event: `flood-${i}` }))

  it('are counted beside the number on the bar, which is only about what is shown', () => {
    const t = open()
    expect(t.count()).toBe('')
    t.send([alert('severe'), alert('flash'), ...floods(141)])
    expect(t.count()).toBe('2 +141 hidden')
    expect(t.button.textContent).toBe('2 +141 hidden') // With a space, also for a screen reader.
  })

  it('are named at the top of the list, with the way to show them', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe'), ...floods(3)])
    expect(t.get('alerts-hidden').textContent).toBe('3 more are hidden: river and area flood. Tick a kind above to show them.')
    const order = t.panel.children.map((c) => c.dataset['testid'] ?? c.tagName)
    expect(order.indexOf('alerts-hidden')).toBe(order.indexOf('ul') - 1)
    t.tick('kind-severe', false)
    expect(t.get('alerts-hidden').textContent).toBe('4 more are hidden: severe thunderstorm, river and area flood. Tick a kind above to show them.')
    expect(t.get('alerts-none').textContent).toBe('None of the kinds you chose right now.')
    expect(t.count()).toBe('0 +4 hidden')
  })

  it('are no longer counted as hidden once their kind is switched on', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe'), ...floods(1)])
    expect(t.get('alerts-hidden').textContent).toBe('1 more is hidden: river and area flood. Tick a kind above to show it.')
    t.tick('kind-flood', true)
    expect(t.count()).toBe('2')
    expect(t.find('alerts-hidden')).toBeNull()
  })

  it('are not made up while the list has not loaded', () => {
    const t = open()
    t.toggle()
    t.send(floods(2), { agoMs: null })
    expect(t.count()).toBe('')
    expect(t.find('alerts-hidden')).toBeNull()
  })

  it('stop counting when their time is up', () => {
    const t = open()
    t.send([alert('severe'), ...floods(2)])
    vi.advanceTimersByTime(26 * MIN)
    expect(t.count()).toBe('0')
  })
})

describe('times in UTC', () => {
  const two = (n: number) => String(n).padStart(2, '0')
  const utc = (ms: number) => `${two(new Date(ms).getUTCHours())}:${two(new Date(ms).getUTCMinutes())} UTC`
  /** The date before a UTC time, wherever that is not today's date both in UTC and here. */
  const day = (ms: number, options: Intl.DateTimeFormatOptions) => {
    const [then, now] = [new Date(ms), new Date(NOW)]
    const same = then.toISOString().slice(0, 10) === now.toISOString().slice(0, 10) && now.getUTCDate() === now.getDate()
    return same ? '' : `${then.toLocaleDateString([], { ...options, timeZone: 'UTC' })}${options.month ? ', ' : ' '}`
  }
  const DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const

  it('are what every line of the panel says once it is asked for, and no longer after', () => {
    const t = open()
    const start = NOW + 2 * HOUR
    t.send([alert('severe', { sentMs: NOW - 7 * MIN }), alert('flash', { startsMs: start, endsMs: start + HOUR })], { agoMs: 7 * MIN })
    t.toggle()
    const lines = () => [t.get('alerts-updated').textContent, ...t.items().map((i) => i.querySelector('small')!.textContent)]
    const local = lines()
    expect(local).toEqual([`Updated ${clock(NOW - 7 * MIN)}`, `Until ${clock(NOW + 25 * MIN)}`, `Starts ${clock(start)}`])
    t.made.setUtc(true)
    expect(lines()).toEqual([
      `Updated ${day(NOW - 7 * MIN, DATE)}${utc(NOW - 7 * MIN)}`, `Until ${day(NOW + 25 * MIN, DATE)}${utc(NOW + 25 * MIN)}`, `Starts ${day(start, { weekday: 'short' })}${utc(start)}`,
    ])
    for (const line of lines()) expect(line).toMatch(/\d\d:\d\d UTC$/)
    t.made.pick([alert('severe', { sentMs: NOW - 7 * MIN })])
    expect(t.get('alert').querySelector('small')!.textContent).toBe(`NWS Norman OK, sent ${day(NOW - 7 * MIN, DATE)}${utc(NOW - 7 * MIN)}`)
    t.made.setUtc(false)
    expect(t.get('alert').querySelector('small')!.textContent).toBe(`NWS Norman OK, sent ${clock(NOW - 7 * MIN)}`)
    t.made.pick([])
    t.toggle()
    t.toggle()
    expect(lines()).toEqual(local)
  })

  it('are what the lines about an update say as well', () => {
    const t = open()
    const sent = NOW - 3 * MIN
    const first = [alert('severe', { sentMs: NOW - 9 * MIN }), alert('flash', { sentMs: NOW - 9 * MIN })]
    /** The line in the header, and the line of each warning that was updated. */
    const said = () => [t.get('alert-updated').textContent, ...t.panel.querySelectorAll('[data-testid="alert"]').flatMap((box) => box.querySelectorAll('p').map((p) => p.textContent).filter((text) => text.startsWith('Updated at ')))]
    const date = { month: 'short', day: 'numeric' } as const
    t.send(first)
    t.made.pick(first)
    expect(t.find('alert-updated')).toBeNull()
    // A newer message takes the place of the first one, while both are open.
    t.send([alert('severe', { id: 'severe-2', replaces: ['id-severe'], sentMs: sent }), first[1]!])
    expect(said()).toEqual([`severe title (Some County, OK) was updated at ${clock(sent)}, while you had it open.`, `Updated at ${clock(sent)}`])
    t.made.setUtc(true)
    expect(said()).toEqual([`severe title (Some County, OK) was updated at ${day(sent, date)}${utc(sent)}, while you had it open.`, `Updated at ${day(sent, date)}${utc(sent)}`])
    // Then of the other one too, a minute later. The header gives the later of the two times.
    t.send([alert('severe', { id: 'severe-2', replaces: ['id-severe'], sentMs: sent }), alert('flash', { id: 'flash-2', replaces: ['id-flash'], sentMs: sent + MIN })])
    expect(said()).toEqual([
      `2 of these were updated while you had them open, the latest at ${day(sent + MIN, date)}${utc(sent + MIN)}.`, `Updated at ${day(sent, date)}${utc(sent)}`, `Updated at ${day(sent + MIN, date)}${utc(sent + MIN)}`,
    ])
    for (const line of said()) expect(line).toMatch(/\d\d:\d\d UTC\b/)
    t.made.setUtc(false)
    expect(said()).toEqual([`2 of these were updated while you had them open, the latest at ${clock(sent + MIN)}.`, `Updated at ${clock(sent)}`, `Updated at ${clock(sent + MIN)}`])
  })
})

describe('how old the list is', () => {
  const at = clock

  it('is always in the panel: the time the list came, in the list and in a full text', () => {
    const t = open()
    t.toggle()
    expect(t.get('alerts-updated').textContent).toBe('Not loaded yet')
    t.send([alert('severe')], { agoMs: 7 * MIN })
    expect(t.get('alerts-updated').textContent).toBe(`Updated ${at(NOW - 7 * MIN)}`)
    expect(t.get('alerts-updated').parentElement!.tagName).toBe('header')
    t.made.pick([alert('severe')])
    expect(t.get('alerts-updated').textContent).toBe(`Updated ${at(NOW - 7 * MIN)}`)
  })

  it('moves on with each new list without the panel being built again', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe')])
    const [line, item] = [t.get('alerts-updated'), t.items()[0]]
    vi.advanceTimersByTime(3 * MIN)
    expect(line.textContent).toBe(`Updated ${at(NOW)}`) // Still the time it came, not the time of the last try.
    t.send([alert('severe')])
    expect(t.get('alerts-updated')).toBe(line)
    expect(t.items()[0]).toBe(item)
    expect(line.textContent).toBe(`Updated ${at(NOW + 3 * MIN)}`)
  })

  it('has its date when the list came on another day', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe', { endsMs: null })], { agoMs: 20 * HOUR })
    expect(t.get('alerts-updated').textContent).toBe(`Updated ${dated(NOW - 20 * HOUR)}`)
  })

  it('is called out on the map after two checks in a row have failed', () => {
    const t = open()
    t.send([alert('severe')])
    expect(t.notice.hidden).toBe(true)
    vi.advanceTimersByTime(30_000)
    t.send([alert('severe')], { agoMs: 30_000, missed: 1 })
    expect(t.notice.hidden).toBe(true)
    vi.advanceTimersByTime(30_000)
    t.send([alert('severe')], { agoMs: 60_000, missed: 2 })
    expect(t.notice.hidden).toBe(false)
    expect(t.notice.textContent).toBe('Warnings were last updated 1 min ago. Newer ones may be missing.')
    t.toggle()
    expect(t.get('alerts-updated').dataset['level']).toBe('late')
    t.send([alert('severe')])
    expect(t.notice.hidden).toBe(true)
    expect(t.get('alerts-updated').dataset['level']).toBe('fresh')
  })

  it('is called out too when nothing more is heard about the checks, well before three minutes', () => {
    const t = open()
    t.send([alert('severe')])
    vi.advanceTimersByTime(100_000)
    expect(t.notice.hidden).toBe(true)
    vi.advanceTimersByTime(10_000)
    expect(t.notice.textContent).toBe('Warnings were last updated 1 min ago. Newer ones may be missing.')
  })
})

describe('outlines of now over a past scan', () => {
  const NOTE = 'Warning outlines are those of now, not of the past scan on the map.'

  it('are called that on the map, with the panel closed, for as long as the past is shown', () => {
    const t = open()
    t.send([alert('severe')])
    expect(t.notice.hidden).toBe(true)
    t.made.setPast(true)
    expect(t.panel.hidden).toBe(true)
    expect(t.notice.hidden).toBe(false)
    expect(t.notice.textContent).toBe(NOTE)
    expect(t.notice.dataset['level']).toBe('note') // A fact, not trouble.
    t.made.setPast(false)
    expect(t.notice.hidden).toBe(true)
  })

  it('are not spoken of when none is drawn', () => {
    const t = open()
    t.made.setPast(true)
    t.send([])
    expect(t.notice.hidden).toBe(true)
    t.send([alert('flood')]) // Switched off.
    expect(t.notice.hidden).toBe(true)
    t.send([alert('tornado', { rings: [] })]) // In the list, but with nothing on the map.
    expect(t.notice.hidden).toBe(true)
    t.send([alert('tornado')])
    expect(t.notice.textContent).toBe(NOTE)
    vi.advanceTimersByTime(26 * MIN) // Its time is up. By now the list is late, and only that is said.
    expect(t.notice.textContent).toBe('Warnings were last updated 26 min ago. Newer ones may be missing.')
  })

  it('follow the news that the list is late, which keeps its color', () => {
    const t = open()
    t.send([alert('severe', { endsMs: null })], { agoMs: 5 * MIN })
    expect(t.notice.dataset['level']).toBe('alarm')
    t.made.setPast(true)
    expect(t.notice.textContent).toBe(`Warnings were last updated 5 min ago. Newer ones may be missing. ${NOTE}`)
    expect(t.notice.dataset['level']).toBe('alarm')
  })
})

describe('warnings near the chosen radar and elsewhere', () => {
  const far = (kind: AlertKind, more: Partial<Alert> = {}) => alert(kind, { id: `far-${kind}`, event: `far-${kind}`, ...FAR, ...more })
  const texts = (els: El[]) => els.map((e) => e.textContent)
  /** The headings of the list with their counts, and the warnings under each. */
  const parts = (t: ReturnType<typeof open>) => {
    const found: Record<string, string[]> = {}
    let under = ''
    for (const child of t.panel.children) {
      if (child.className === 'reach') found[(under = child.textContent)] = []
      else if (child.tagName === 'ul') found[under]!.push(...child.querySelectorAll('[data-testid="alert-item"]').map((i) => i.querySelector('span')!.textContent))
    }
    return found
  }

  it('counts on the bar only what is within reach of the radar', () => {
    const t = open()
    t.send([alert('severe'), far('severe'), far('flash')])
    expect(t.count()).toBe('1')
    expect(t.button.title).toBe('1 within 286 miles of KTLX, 2 elsewhere')
    t.send([far('severe'), far('flash')])
    expect(t.count()).toBe('0')
  })

  it('gives that reach in the unit of distances that was chosen, and counts the same warnings', () => {
    // 460 km, which is 248 nautical miles: the reach of the radar's picture of rain. NIST SP 811 appendix B.8 for the units.
    expect([reachIn('mi'), reachIn('km'), reachIn('nmi')]).toEqual(['within 286 miles of', 'within 460 kilometers of', 'within 248 nautical miles of'])
    const t = open()
    t.send([alert('severe'), far('severe'), far('flash')])
    t.toggle()
    t.made.setDistanceUnit('km')
    expect(t.button.title).toBe('1 within 460 kilometers of KTLX, 2 elsewhere')
    expect(parts(t)).toEqual({ 'Within 460 kilometers of KTLX 1': ['Some County, OK'], 'Elsewhere 2': ['Far County, NY', 'Far County, NY'] })
    t.made.setDistanceUnit('nmi')
    expect(t.button.title).toBe('1 within 248 nautical miles of KTLX, 2 elsewhere')
    expect(Object.keys(parts(t))).toEqual(['Within 248 nautical miles of KTLX 1', 'Elsewhere 2'])
    expect(t.count()).toBe('1')
    t.made.setDistanceUnit('mi')
    expect(t.button.title).toBe('1 within 286 miles of KTLX, 2 elsewhere')
    expect(Object.keys(parts(t))).toEqual(['Within 286 miles of KTLX 1', 'Elsewhere 2'])
  })

  it('colors the number for a tornado warning within reach, not for one several states away', () => {
    const t = open()
    const tint = () => t.button.style.getPropertyValue('--kind')
    t.send([far('tornado'), alert('severe')])
    expect(t.count()).toBe('1')
    expect(tint()).toBe('')
    t.send([alert('tornado'), far('tornado')])
    expect(tint()).toBe('#ff2a1f')
    t.toggle()
    t.tick('kind-tornado', false)
    expect(tint()).toBe('')
  })

  it('lists what is within reach first, then the rest under "Elsewhere", each with its own count', () => {
    const t = open()
    t.toggle()
    // As the feed sorts them: most urgent first, wherever they are.
    t.send([far('tornado'), alert('severe', { area: 'Near County, OK' }), far('flash'), alert('flash', { area: 'Other County, OK' })])
    expect(parts(t)).toEqual({ 'Within 286 miles of KTLX 2': ['Near County, OK', 'Other County, OK'], 'Elsewhere 2': ['Far County, NY', 'Far County, NY'] })
    expect(t.get('alerts-near').querySelector('b')!.textContent).toBe('2')
    expect(texts(t.items())[0]).toContain('severe title')
  })

  it('says so when nothing is within reach, and still lists the rest', () => {
    const t = open()
    t.toggle()
    t.tick('kind-flood', true)
    t.send([far('severe')])
    expect(parts(t)).toEqual({ 'Within 286 miles of KTLX 0': [], 'Elsewhere 1': ['Far County, NY'] })
    expect(texts(t.panel.querySelectorAll('[data-testid="alerts-none"]'))).toEqual(['None right now.'])
    t.send([])
    expect(texts(t.panel.querySelectorAll('[data-testid="alerts-none"]'))).toEqual(['None right now.', 'None right now.'])
  })

  it('goes by the radar that is chosen, and measures again when another one is', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe'), far('flash')])
    expect(t.count()).toBe('1')
    t.made.setPlace({ id: 'KENX', lat: 42.5864, lon: -74.064 }) // Albany, New York.
    expect(t.count()).toBe('1')
    expect(parts(t)).toEqual({ 'Within 286 miles of KENX 1': ['Far County, NY'], 'Elsewhere 1': ['Some County, OK'] })
  })

  it('calls everything "Elsewhere" while no radar is chosen, with no number that could pass for "near"', () => {
    const t = open(null)
    t.toggle()
    t.send([alert('tornado'), far('severe'), alert('flood')])
    expect(t.button.querySelector('b')!.textContent).toBe('')
    expect(t.count()).toBe(' 2 elsewhere +1 hidden')
    expect(t.button.title).toBe('No radar is chosen, so no warning is counted as near')
    expect(t.button.style.getPropertyValue('--kind')).toBe('')
    expect(t.get('alerts-no-radar').textContent).toBe('Choose a radar to see which warnings are near it.')
    expect(parts(t)).toEqual({ 'Elsewhere 2': ['Some County, OK', 'Far County, NY'] })
    expect(t.find('alerts-near')).toBeNull()
    t.made.setPlace(KTLX)
    expect(t.count()).toBe('1 +1 hidden')
  })

  it('counts hidden warnings on the bar only when they are within reach, and names them under their own heading', () => {
    const t = open()
    t.toggle()
    t.send([alert('severe'), alert('flood'), far('flood', { id: 'f1', event: 'f1' }), far('flood', { id: 'f2', event: 'f2' })])
    expect(t.count()).toBe('1 +1 hidden')
    expect(texts(t.panel.querySelectorAll('[data-testid="alerts-hidden"]'))).toEqual([
      '1 more is hidden: river and area flood. Tick a kind above to show it.',
      '2 more are hidden: river and area flood. Tick a kind above to show them.',
    ])
    expect(t.get('kind-flood').parentElement!.querySelector('b')!.textContent).toBe('3') // The switches are for the whole country.
  })

  it('never calls a warning near that has no outline to measure to, and says why', () => {
    const t = open()
    t.toggle()
    t.send([alert('tornado', { rings: [] })])
    expect(t.count()).toBe('0')
    expect(parts(t)).toEqual({ 'Within 286 miles of KTLX 0': [], 'Elsewhere 1': ['Some County, OK'] })
    expect(t.items()[0]!.textContent).toContain('cannot be placed. It may be near.')
  })

  it('still draws every shown outline, near or far', () => {
    const t = open()
    t.send([alert('severe'), far('flash')])
    expect(t.drawn.at(-1)!.alerts).toHaveLength(2)
    expect(t.made.shown()).toHaveLength(2)
  })
})

describe('a warning that may have ended', () => {
  /** The PC's clock alone says that its time is up. The steady clock, which decides, does not. */
  const doubt = (t: ReturnType<typeof open>) => {
    vi.setSystemTime(Date.now() + HOUR)
    vi.advanceTimersByTime(5000)
    return t
  }

  it('stays on the map, drawn dimly', () => {
    const t = open()
    t.send([alert('tornado'), alert('severe', { endsMs: NOW + 3 * HOUR })])
    expect(t.drawn.at(-1)!.alerts.some((a) => a.faint)).toBe(false)
    doubt(t)
    expect(t.drawn.at(-1)!.alerts).toMatchObject([{ kind: 'tornado', faint: true }, { kind: 'severe' }])
    expect(t.drawn.at(-1)!.alerts[1]).not.toHaveProperty('faint')
    expect(t.made.shown()).toHaveLength(2) // A click on it still opens it.
  })

  it('is kept out of the number on the bar, and no longer colors it', () => {
    const t = open()
    t.send([alert('tornado'), alert('severe', { endsMs: NOW + 3 * HOUR })])
    expect(t.count()).toBe('2')
    expect(t.button.style.getPropertyValue('--kind')).toBe('#ff2a1f')
    doubt(t)
    expect(t.count()).toBe('1')
    expect(t.button.style.getPropertyValue('--kind')).toBe('')
    expect(t.button.title).toBe('1 within 286 miles of KTLX, 0 elsewhere')
  })

  it('is still in the list, said to be in doubt, and in none of the counts', () => {
    const t = open()
    t.toggle()
    t.send([alert('tornado'), alert('flood')])
    expect(t.count()).toBe('1 +1 hidden')
    doubt(t)
    expect(t.items()).toHaveLength(1)
    expect(t.items()[0]!.querySelector('small')!.textContent).toMatch(/^Until .*, may have ended$/)
    expect(t.items()[0]!.dataset['over']).toBe('maybe')
    expect(t.get('alerts-near').querySelector('b')!.textContent).toBe('0')
    expect(t.get('kind-tornado').parentElement!.querySelector('b')!.textContent).toBe('0')
    expect(t.count()).toBe('0')
    expect(t.find('alerts-hidden')).toBeNull()
  })

  it('counts again, whole, as soon as a new list settles it', () => {
    const t = open()
    t.send([alert('tornado')])
    doubt(t)
    expect(t.count()).toBe('0')
    t.send([alert('tornado', { endsMs: Date.now() + 10 * MIN })])
    expect(t.count()).toBe('1')
    expect(t.drawn.at(-1)!.alerts[0]).not.toHaveProperty('faint')
  })

  it('goes for good once the clock that decides has reached its end, as after a sleep that was counted', () => {
    const t = open()
    t.send([alert('tornado')])
    // What the main process tells when the PC wakes up without a connection: three hours have surely passed.
    t.send([alert('tornado')], { agoMs: 3 * HOUR, missed: 1, nowMs: NOW + 3 * HOUR, atLeastMs: NOW + 3 * HOUR - 1000 })
    expect(t.drawn.at(-1)!.alerts).toEqual([])
    expect(t.count()).toBe('0')
    expect(t.notice.textContent).toBe('Warnings were last updated 180 min ago. Newer ones may be missing.')
  })
})
