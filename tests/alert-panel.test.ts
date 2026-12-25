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
  append(...nodes: El[]) {
    for (const node of nodes) {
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
  return { panel, button, notice, made, drawn, find, get, send, tick, toggle: () => button.fire('click'), items: () => panel.querySelectorAll('[data-testid="alert-item"]') }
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
