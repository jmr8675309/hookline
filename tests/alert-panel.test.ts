import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALERT_KINDS, NOT_SHOWN, type Alert, type AlertKind } from '../src/core/alerts'
import { createAlertPanel } from '../src/renderer/alert-panel'
import type { AlertStatus } from '../src/shared/api'

/** As much of a page as the panel uses. Node has none. */
class El {
  children: El[] = []
  parentElement: El | null = null
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  hidden = false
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

/** The panel on a page of its own, closed, as at the start. */
function open() {
  const [panel, button, notice] = [new El('aside'), new El('button'), new El('p')]
  panel.hidden = true
  button.append(new El('b'))
  const drawn: { alerts: Alert[]; selected: string | null }[] = []
  const made = createAlertPanel({
    panel: panel as unknown as HTMLElement, button: button as unknown as HTMLButtonElement, notice: notice as unknown as HTMLElement,
    changed: (alerts, selected) => void drawn.push({ alerts, selected }), goTo() {}, opened() {},
  })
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

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const weekday = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: 'short' })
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
    expect(flash).toMatch(/^Starts \S+ \S+/)
  })

  it('needs no day when it starts today, and gets its date when it is a week away', () => {
    const t = open()
    t.toggle()
    t.send([alert('flash', { startsMs: NOW + 2 * HOUR, endsMs: NOW + 5 * HOUR })])
    expect(t.items()[0]!.querySelector('small')!.textContent).toBe(`Starts ${clock(NOW + 2 * HOUR)}`)
    t.send([alert('flash', { startsMs: NOW + 8 * 24 * HOUR, endsMs: NOW + 9 * 24 * HOUR })])
    expect(t.items()[0]!.querySelector('small')!.textContent).toMatch(/^Starts \S+, \S+ \d+, /)
  })

  it('says in its full text when it starts and until when, not how long is left', () => {
    const t = open()
    t.send([later()])
    t.made.pick([later()])
    const line = t.get('alert').querySelector('p')!.textContent
    expect(line).toMatch(new RegExp(`^Starts ${weekday(start)} \\S+ \\S+, until `))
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

describe('how old the list is', () => {
  const at = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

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
    expect(t.get('alerts-updated').textContent).toMatch(/^Updated \S+, \S+ \d+, /)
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
