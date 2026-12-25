import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { FIRST_COLORS, MAX_STOPS, edit, paletteOf, toHex, warningColorOf, withWarning, type ColorSettings } from '../src/core/color-settings'
import { PALETTES, rgbaAt, type Palette } from '../src/core/colors'
import { writePal } from '../src/core/pal-file'
import type { Slot } from '../src/core/palettes'
import { NOT_SAVED, createColorStore } from '../src/renderer/color-store'
import { createColorsPanel, type ColorsLook } from '../src/renderer/colors-panel'

/** Settings that differ from each other in nothing but how solid the radar picture is. */
const at = (percent: number): ColorSettings => ({ ...FIRST_COLORS, opacity: percent / 100 })

/** What a window has and Node has not: listeners on the window itself. `down`: called on the way down to the target. */
let onWindow: { type: string; listener: (e: never) => void; down: boolean }[]
const atWindow = (type: string, down: boolean, e?: unknown) => { for (const l of [...onWindow]) if (l.type === type && l.down === down) l.listener(e as never) }
const closeWindow = () => atWindow('pagehide', false)

beforeEach(() => {
  vi.useFakeTimers()
  onWindow = []
  vi.stubGlobal('addEventListener', (type: string, listener: (e: never) => void, down = false) => { onWindow.push({ type, listener, down }) })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** A store whose saves work until `disk.broken` is set. */
function open(first = at(100)) {
  const disk = { broken: false, written: [] as ColorSettings[], tries: 0, warnings: [] as unknown[] }
  const store = createColorStore(first, async (settings) => {
    disk.tries++
    if (disk.broken) throw new Error('EBUSY')
    disk.written.push(settings)
  }, (error) => disk.warnings.push(error))
  let told = 0
  store.watch(() => { told++ })
  return { store, disk, told: () => told }
}
const later = (ms: number) => vi.advanceTimersByTimeAsync(ms)

describe('undo', () => {
  it('takes a whole drag back in one step', () => {
    const { store } = open()
    for (let i = 1; i <= 20; i++) store.set(at(100 - i), 'opacity')
    expect(store.get().opacity).toBe(0.8)
    store.undo()
    expect(store.get().opacity).toBe(1)
    expect(store.canUndo()).toBe(false)
  })

  it('does not split a drag at a pause, however long', async () => {
    const { store } = open()
    for (let i = 1; i <= 10; i++) store.set(at(100 - i), 'opacity')
    await later(60_000)
    for (let i = 11; i <= 20; i++) store.set(at(100 - i), 'opacity')
    store.undo()
    expect(store.get().opacity).toBe(1)
    expect(store.canUndo()).toBe(false)
  })

  it('starts a new step when the picker closes, also for the same color again', () => {
    const { store } = open()
    store.set(at(90), 'opacity')
    store.set(at(80), 'opacity')
    store.endStep()
    store.set(at(70), 'opacity')
    store.set(at(60), 'opacity')
    store.undo()
    expect(store.get().opacity).toBe(0.8)
    store.undo()
    expect(store.get().opacity).toBe(1)
  })

  it('keeps changes with two names apart, and every change without a name', () => {
    const { store } = open()
    store.set(at(90), 'one')
    store.set(at(80), 'two')
    store.set(at(70), 'one')
    store.set(at(60))
    store.set(at(50))
    for (const percent of [60, 70, 80, 90, 100]) {
      store.undo()
      expect(store.get().opacity).toBe(percent / 100)
    }
    expect(store.canUndo()).toBe(false)
  })

  it('does nothing past the start', () => {
    const { store, told } = open()
    const before = told()
    store.undo()
    store.redo()
    expect(store.get().opacity).toBe(1)
    expect(told()).toBe(before)
  })

  it('takes the same settings again for no change at all', async () => {
    const { store, disk, told } = open()
    const before = told()
    store.set(store.get())
    store.set(store.get(), 'opacity')
    expect(store.canUndo()).toBe(false)
    expect(told()).toBe(before)
    await later(1000)
    expect(disk.tries).toBe(0)
  })

  it('does again what was undone, until something else is changed', () => {
    const { store } = open()
    store.set(at(90))
    store.set(at(80))
    expect(store.canRedo()).toBe(false)
    store.undo()
    store.undo()
    expect(store.canRedo()).toBe(true)
    store.redo()
    expect(store.get().opacity).toBe(0.9)
    store.redo()
    expect(store.get().opacity).toBe(0.8)
    expect(store.canRedo()).toBe(false)
    expect(store.canUndo()).toBe(true)
    store.undo()
    store.set(at(50))
    expect(store.canRedo()).toBe(false)
    store.redo()
    expect(store.get().opacity).toBe(0.5)
  })

  it('does not take a change after an undo for more of the drag before it', () => {
    const { store } = open()
    store.set(at(90), 'opacity')
    store.set(at(80))
    store.undo()
    store.set(at(70), 'opacity')
    store.undo()
    expect(store.get().opacity).toBe(0.9)
  })

  it('keeps the last hundred steps', () => {
    const { store } = open()
    for (let i = 1; i <= 130; i++) store.set(at(100 - i / 2))
    let steps = 0
    while (store.canUndo()) {
      store.undo()
      steps++
    }
    expect(steps).toBe(100)
    expect(store.get().opacity).toBe(0.85)
  })

  it('tells whoever watches at once and after every change', () => {
    const { store, told } = open()
    expect(told()).toBe(1)
    store.set(at(90))
    store.undo()
    store.redo()
    expect(told()).toBe(4)
  })
})

describe('saving', () => {
  it('writes once, a quarter of a second after a burst of changes', async () => {
    const { store, disk } = open()
    for (let i = 1; i <= 20; i++) {
      store.set(at(100 - i), 'opacity')
      await later(100)
    }
    expect(disk.tries).toBe(0)
    await later(149)
    expect(disk.tries).toBe(0)
    await later(1)
    expect(disk.written).toEqual([at(80)])
    await later(60_000)
    expect(disk.tries).toBe(1)
    expect(store.problem()).toBeNull()
  })

  it('writes what is waiting when the window closes, and only that', async () => {
    const { store, disk } = open()
    closeWindow()
    expect(disk.tries).toBe(0)
    store.set(at(90))
    closeWindow()
    expect(disk.written).toEqual([at(90)])
    await later(60_000)
    closeWindow()
    expect(disk.tries).toBe(1)
  })

  it('writes an undo as well', async () => {
    const { store, disk } = open()
    store.set(at(90))
    await later(250)
    store.undo()
    await later(250)
    expect(disk.written).toEqual([at(90), at(100)])
  })

  it('tries a failed save again after two seconds, three times, and says so meanwhile', async () => {
    const { store, disk, told } = open()
    disk.broken = true
    store.set(at(90))
    const before = told()
    await later(250)
    expect(disk.tries).toBe(1)
    expect(store.problem()).toBe(NOT_SAVED)
    expect(told()).toBe(before + 1)
    await later(1999)
    expect(disk.tries).toBe(1)
    await later(1)
    expect(disk.tries).toBe(2)
    await later(4000)
    expect(disk.tries).toBe(4)
    await later(60_000)
    expect(disk.tries).toBe(4)
    expect(disk.warnings).toHaveLength(4)
    expect(store.problem()).toBe(NOT_SAVED)
    expect(told()).toBe(before + 1)
  })

  it('stops saying so once a try works', async () => {
    const { store, disk, told } = open()
    disk.broken = true
    store.set(at(90))
    await later(250)
    expect(store.problem()).toBe(NOT_SAVED)
    disk.broken = false
    const before = told()
    await later(2000)
    expect(disk.written).toEqual([at(90)])
    expect(store.problem()).toBeNull()
    expect(told()).toBe(before + 1)
    await later(60_000)
    closeWindow()
    expect(disk.tries).toBe(2)
  })

  it('tries again at the next change after giving up, with three more tries', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set(at(90))
    await later(60_000)
    expect(disk.tries).toBe(4)
    store.set(at(80))
    expect(store.problem()).toBe(NOT_SAVED)
    await later(250)
    expect(disk.tries).toBe(5)
    await later(60_000)
    expect(disk.tries).toBe(8)
    disk.broken = false
    store.set(at(70))
    await later(250)
    expect(disk.written).toEqual([at(70)])
    expect(store.problem()).toBeNull()
  })

  it('tries once more when the window closes after giving up', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set(at(90))
    await later(60_000)
    disk.broken = false
    closeWindow()
    await later(0)
    expect(disk.written).toEqual([at(90)])
    expect(store.problem()).toBeNull()
  })

  it('goes by the newest save when an older one answers late', async () => {
    const answers: { ok(): void; fail(): void }[] = []
    const store = createColorStore(at(100), () => new Promise<void>((ok, fail) => { answers.push({ ok, fail: () => fail(new Error('late')) }) }), () => {})
    store.set(at(90))
    await later(250)
    store.set(at(80))
    await later(250)
    expect(answers).toHaveLength(2)
    answers[1]!.ok()
    await later(0)
    answers[0]!.fail()
    await later(0)
    expect(store.problem()).toBeNull()
    await later(60_000)
    expect(answers).toHaveLength(2)
  })

  it('takes a save that throws at once for a failed one', async () => {
    let tries = 0
    const store = createColorStore(at(100), () => { tries++; throw new Error('no bridge') }, () => {})
    store.set(at(90))
    await later(250)
    expect(store.problem()).toBe(NOT_SAVED)
    await later(60_000)
    expect(tries).toBe(4)
  })
})

describe('colors that could not be read at the start', () => {
  const WHY = 'The saved colors could not be read. Changes are not kept for now.'

  it('are not written over while the store is held', async () => {
    const { store, disk, told } = open()
    const before = told()
    store.hold(WHY)
    expect(store.problem()).toBe(WHY)
    expect(told()).toBe(before + 1)
    store.set(at(90))
    expect(store.get().opacity).toBe(0.9)
    await later(60_000)
    closeWindow()
    expect(disk.tries).toBe(0)
    expect(store.problem()).toBe(WHY)
  })

  it('are replaced by what was changed meanwhile only when the store is let go without them', async () => {
    const { store, disk, told } = open()
    store.hold(WHY)
    store.set(at(90))
    await later(1000)
    const before = told()
    store.hold(null)
    expect(store.problem()).toBeNull()
    expect(told()).toBe(before + 1)
    expect(disk.tries).toBe(0)
    await later(250)
    expect(disk.written).toEqual([at(90)])
  })

  it('come in without a step to undo and without being written', async () => {
    const { store, disk, told } = open()
    store.hold(WHY)
    store.set(at(90))
    store.set(at(80))
    store.undo()
    const before = told()
    store.hold(null)
    store.adopt(at(40))
    expect(told()).toBe(before + 2)
    expect(store.get().opacity).toBe(0.4)
    expect(store.canUndo()).toBe(false)
    expect(store.canRedo()).toBe(false)
    await later(60_000)
    closeWindow()
    expect(disk.tries).toBe(0)
    // From here on it is a store like any other.
    store.set(at(30), 'opacity')
    await later(250)
    expect(disk.written).toEqual([at(30)])
    store.undo()
    expect(store.get().opacity).toBe(0.4)
  })

  it('do not inherit the failure of a save that was under way', async () => {
    const { store, disk } = open()
    disk.broken = true
    store.set(at(90))
    await later(250)
    expect(store.problem()).toBe(NOT_SAVED)
    store.adopt(at(40))
    expect(store.problem()).toBeNull()
    await later(60_000)
    expect(disk.tries).toBe(1)
  })
})

// The panel that works on the store. Vitest has no page here, so the panel runs on a small
// stand-in for one: elements with children, focus, and events that go down and up as in a
// browser. It knows only what the panel uses, and throws for anything else.

interface Happening {
  type: string
  target: El
  key: string
  /** How many presses of the mouse a click is made of. None when it comes from the keyboard. */
  detail: number
  isComposing: boolean
  defaultPrevented: boolean
  stopped: boolean
  preventDefault(): void
  stopPropagation(): void
}

const page: { active: El | null } = { active: null }

class El {
  children: El[] = []
  parentElement: El | null = null
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  style: Record<string, string> = {}
  validity = { badInput: false }
  className = ''
  hidden = false
  id = ''
  value = ''
  checked = false
  root = false
  private own = ''
  private listeners: { type: string; listener: (e: Happening) => void; down: boolean }[] = []
  readonly classList = {
    toggle: (name: string, on: boolean) => {
      const names = new Set(this.className.split(' ').filter(Boolean))
      if (on) names.add(name)
      else names.delete(name)
      this.className = [...names].join(' ')
    },
  }

  constructor(readonly tagName: string) {}

  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join('') }
  set textContent(text: string) {
    this.replaceChildren()
    this.own = text
  }
  get valueAsNumber(): number { return this.value.trim() === '' ? NaN : Number(this.value) }
  get isConnected(): boolean { return this.root || this.parentElement?.isConnected === true }
  setAttribute(name: string, value: string) { this.attributes[name] = value }
  getAttribute(name: string): string | null { return this.attributes[name] ?? null }
  removeAttribute(name: string) { delete this.attributes[name] }
  contains(other: El | null): boolean { return other !== null && (other === this || this.contains(other.parentElement)) }
  append(...nodes: El[]) {
    for (const node of nodes) {
      node.remove()
      node.parentElement = this
      this.children.push(node)
    }
  }
  replaceChildren(...nodes: El[]) {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...nodes)
    if (page.active && !page.active.isConnected) page.active = null
  }
  remove() {
    const parent = this.parentElement
    if (!parent) return
    parent.children = parent.children.filter((c) => c !== this)
    this.parentElement = null
    if (page.active && !page.active.isConnected) page.active = null
  }
  all(): El[] { return this.children.flatMap((c) => [c, ...c.all()]) }
  querySelector(selector: string): El | null {
    const testid = /^\[data-testid="([^"]+)"\]$/.exec(selector)?.[1]
    if (!testid) throw new Error(`The stand-in does not know the selector ${selector}`)
    return this.all().find((e) => e.dataset['testid'] === testid) ?? null
  }
  addEventListener(type: string, listener: (e: Happening) => void, down = false) { this.listeners.push({ type, listener, down }) }
  /** Down from the top to the target, then up again, as a browser does it. */
  fire(type: string, more: Partial<Happening> = {}): Happening {
    const e: Happening = {
      type, target: this, key: '', detail: 0, isComposing: false, defaultPrevented: false, stopped: false,
      preventDefault() { this.defaultPrevented = true }, stopPropagation() { this.stopped = true }, ...more,
    }
    const path: El[] = []
    for (let at: El | null = this; at; at = at.parentElement) path.unshift(at)
    atWindow(type, true, e)
    for (const down of [true, false]) {
      for (const at of down ? path : [...path].reverse()) {
        if (e.stopped) return e
        for (const l of [...at.listeners]) if (l.type === type && l.down === down) l.listener(e)
      }
    }
    if (!e.stopped) atWindow(type, false, e)
    return e
  }
  focus() {
    if (!this.isConnected || page.active === this) return
    page.active = this
    this.fire('focusin')
  }
  scrollIntoView() {}
  getContext() { return { clearRect() {}, fillRect() {}, fillStyle: '' } }
}

describe('the Colors panel', () => {
  let body: El
  beforeEach(() => {
    body = new El('body')
    body.root = true
    page.active = null
    vi.stubGlobal('document', { createElement: (tag: string) => new El(tag), get activeElement() { return page.active ?? body }, querySelector: () => null })
  })

  /** The panel, opened, on a store that saves nowhere. */
  function panelOn(looks: Partial<ColorsLook> = {}, first: ColorSettings = FIRST_COLORS, files: { opens?: { name: string; text: string } | null; fails?: string } = {}) {
    const [panel, button] = [new El('aside'), new El('button')]
    panel.hidden = true
    body.append(panel, button)
    const store = createColorStore(first, async () => {}, () => {})
    const look: ColorsLook = { product: 'REF', simple: false, satellite: null, ...looks }
    const made = createColorsPanel({
      panel: panel as unknown as HTMLElement, button: button as unknown as HTMLButtonElement, store, look: () => look,
      openFile: async () => {
        if (files.fails) throw new Error(files.fails)
        return files.opens ?? null
      },
      saveFile: async () => true, opened() {},
    })
    button.fire('click')
    const find = (testid: string) => panel.querySelector(`[data-testid="${testid}"]`)
    const get = (testid: string) => {
      const found = find(testid)
      if (!found) throw new Error(`Nothing in the panel is called ${testid}`)
      return found
    }
    const count = (start: string) => panel.all().filter((e) => e.dataset['testid']?.startsWith(start)).length
    const says = () => get('colors-message').textContent
    const palette = (slot: Slot = 'reflectivity') => paletteOf(store.get(), slot)
    return { panel, store, look, made, find, get, count, says, palette }
  }

  /** What the keyboard is on, by its test id. */
  const focused = () => page.active?.dataset['testid']
  /** A press of the mouse on something, down to the click that ends it. */
  function click(on: El): Happening {
    on.fire('pointerdown')
    vi.advanceTimersByTime(0)
    on.focus()
    return on.fire('click', { detail: 1 })
  }
  /** One color from the picker, which stays open. */
  const drag = (well: El, hex: string) => {
    well.value = hex
    well.fire('input')
  }
  /** A color from the picker, which then closes. */
  const pick = (well: El, hex: string) => {
    drag(well, hex)
    well.fire('change')
  }
  /** Types into a box without leaving it. */
  const type = (box: El, text: string) => {
    box.focus()
    box.value = text
    box.fire('input')
  }
  /** Types into a box and presses Enter. */
  const enter = (box: El, text: string) => {
    type(box, text)
    box.fire('keydown', { key: 'Enter' })
    box.fire('change')
  }
  /**
   * The keyboard leaves a box that holds what was typed, which commits it. In Chromium
   * nothing has the keyboard at that moment. `still`: as it would be in a browser where the
   * box has it until the end.
   */
  const leave = (box: El, still: boolean) => {
    if (!still) page.active = null
    box.fire('change')
    box.fire('blur')
  }
  /** A press of the mouse on something while a box holds what was typed: the press arrives only after the box has committed it. */
  function clickFrom(box: El, on: El, still = false): Happening {
    on.fire('pointerdown')
    leave(box, still)
    on.focus()
    vi.advanceTimersByTime(0)
    return on.fire('click', { detail: 1 })
  }
  /** Tab from a box that holds what was typed to what comes next. */
  function tabFrom(box: El, to: El, still = false): void {
    box.fire('keydown', { key: 'Tab' })
    leave(box, still)
    to.focus()
    vi.advanceTimersByTime(0)
  }
  const tick = (box: El, on: boolean) => {
    box.checked = on
    box.fire('change')
  }
  const colorAt = (palette: Palette, value: number) => toHex(rgbaAt(palette, value))

  describe('undo and redo', () => {
    it('takes one visit to a color picker back in one step, and the next visit in another', () => {
      const { store, get } = panelOn()
      const well = get('stop-color-5')
      for (const hex of ['#100000', '#200000', '#300000']) drag(well, hex)
      well.fire('change')
      for (const hex of ['#400000', '#500000']) drag(well, hex)
      well.fire('change')
      expect(store.get()).not.toBe(FIRST_COLORS)
      click(get('colors-undo'))
      expect(colorAt(paletteOf(store.get(), 'reflectivity'), 50)).toBe('#300000')
      click(get('colors-undo'))
      expect(store.get()).toBe(FIRST_COLORS)
    })

    it('takes one drag of the slider back in one step', () => {
      const { store, get } = panelOn()
      const slider = get('colors-opacity')
      for (const percent of ['90', '80', '70']) {
        slider.value = percent
        slider.fire('input')
      }
      slider.fire('change')
      slider.value = '60'
      slider.fire('input')
      slider.fire('change')
      click(get('colors-undo'))
      expect(store.get().opacity).toBe(0.7)
      click(get('colors-undo'))
      expect(store.get().opacity).toBe(1)
    })

    it('has Redo beside Undo, off while there is nothing to do again', () => {
      const { store, get, says } = panelOn()
      expect(get('colors-undo').getAttribute('aria-disabled')).toBe('true')
      expect(get('colors-redo').getAttribute('aria-disabled')).toBe('true')
      click(get('colors-redo'))
      expect(says()).toBe('')
      pick(get('stop-color-5'), '#ff00ff')
      expect(get('colors-undo').getAttribute('aria-disabled')).toBe('false')
      click(get('colors-undo'))
      expect(store.get()).toBe(FIRST_COLORS)
      expect(get('colors-redo').getAttribute('aria-disabled')).toBe('false')
      expect(says()).toBe('Undid: Reflectivity colors.')
      click(get('colors-redo'))
      expect(colorAt(paletteOf(store.get(), 'reflectivity'), 50)).toBe('#ff00ff')
      expect(get('colors-redo').getAttribute('aria-disabled')).toBe('true')
      expect(says()).toBe('Redid: Reflectivity colors.')
    })

    it('says what Undo changed when that is on another tab, in the words of the view', () => {
      const { get, says } = panelOn({ simple: true })
      const slider = get('colors-opacity')
      slider.value = '50'
      slider.fire('input')
      slider.fire('change')
      click(get('colors-tab-warnings'))
      pick(get('warning-color-severe'), '#123456')
      click(get('colors-tab-radar'))
      click(get('colors-undo'))
      expect(says()).toBe('Undid: warning colors.')
      click(get('colors-undo'))
      expect(says()).toBe('Undid: how solid the radar picture is.')
      pick(get('step-color-3'), '#ff00ff')
      click(get('colors-undo'))
      expect(says()).toBe('Undid: Rain and snow colors.')
    })

    it('adds no step for a click that changes nothing', () => {
      const { store, get } = panelOn()
      click(get('palette-hookline'))
      click(get('colors-reset-slot'))
      click(get('colors-reset-all'))
      expect(store.canUndo()).toBe(false)
      get('colors-name').value = 'Mine'
      click(get('colors-save'))
      const kept = store.get()
      click(get('palette-saved-1'))
      get('colors-name').value = '  Mine '
      click(get('colors-rename'))
      expect(store.get()).toBe(kept)
      click(get('colors-undo'))
      expect(store.get()).toBe(FIRST_COLORS)
    })
  })

  describe('colors that are not safely on disk', () => {
    it('are named in a line at the top for as long as that lasts', () => {
      const { store, get } = panelOn()
      expect(get('colors-unsaved').hidden).toBe(true)
      expect(get('colors-unsaved').getAttribute('role')).toBe('status')
      store.hold('The saved colors could not be read.')
      expect(get('colors-unsaved').hidden).toBe(false)
      expect(get('colors-unsaved').textContent).toBe('The saved colors could not be read.')
      store.hold(null)
      expect(get('colors-unsaved').hidden).toBe(true)
      expect(get('colors-unsaved').textContent).toBe('')
    })

    it('are named when a save fails, until one works', async () => {
      const [panel, button] = [new El('aside'), new El('button')]
      panel.hidden = true
      body.append(panel, button)
      let broken = true
      const store = createColorStore(FIRST_COLORS, async () => { if (broken) throw new Error('EBUSY') }, () => {})
      createColorsPanel({
        panel: panel as unknown as HTMLElement, button: button as unknown as HTMLButtonElement, store,
        look: () => ({ product: 'REF', simple: true, satellite: null }), openFile: async () => null, saveFile: async () => true, opened() {},
      })
      button.fire('click')
      const line = panel.querySelector('[data-testid="colors-unsaved"]')!
      pick(panel.querySelector('[data-testid="step-color-3"]')!, '#ff00ff')
      await later(250)
      expect(line.textContent).toBe(NOT_SAVED)
      expect(line.hidden).toBe(false)
      broken = false
      await later(2000)
      expect(line.hidden).toBe(true)
    })
  })

  describe('what would be gone after a restart', () => {
    /** Reflectivity with as many points as a palette can hold, none of them inside "Heavy rain or snow". */
    const crowded = edit(FIRST_COLORS, 'reflectivity', (p) => ({ ...p, stops: [...Array.from({ length: MAX_STOPS - 1 }, (_, i): [number, string] => [-30 + i / 10, '#101010']), [80, '#ffffff']] }))

    it('is not made by a named color on a palette that is full', () => {
      const { store, get, says } = panelOn({ simple: true }, crowded)
      expect(paletteOf(store.get(), 'reflectivity').stops).toHaveLength(MAX_STOPS)
      pick(get('step-color-3'), '#ff00ff')
      expect(store.get()).toBe(crowded)
      expect(says()).toBe(`A palette holds at most ${MAX_STOPS} points.`)
      expect(get('step-color-3').value).not.toBe('#ff00ff')
    })

    it('is not made by deleting points until all are at one value', () => {
      const { store, get, says, palette } = panelOn()
      const last = palette().stops.length - 1
      enter(get(`stop-value-${last - 1}`), '80')
      for (let i = last - 2; i > 0; i--) click(get(`stop-delete-${i}`))
      // Three points are left: two at 80 and the one before them, which Delete would take.
      expect(palette().stops.map((s) => s[0])).toEqual([5, 80, 80])
      const before = store.get()
      click(get('stop-delete-0'))
      expect(store.get()).toBe(before)
      expect(says()).toBe('The points need at least two different values.')
    })

    it('is not made by moving the last different point onto the others', () => {
      const two = edit(FIRST_COLORS, 'reflectivity', (p) => ({ ...p, stops: [[10, '#000000'], [80, '#ffffff']] }))
      const { store, get, says } = panelOn({}, two)
      enter(get('stop-value-0'), '80')
      expect(store.get()).toBe(two)
      expect(says()).toBe('The points need at least two different values.')
      expect(get('stop-value-0').value).toBe('10')
    })
  })

  describe('the full view', () => {
    it('has the colors by name too, then the points, and one button to reset them', () => {
      const { get, count, palette } = panelOn()
      expect(count('step-color-')).toBe(6)
      expect(count('stop-value-')).toBe(PALETTES.REF.stops.length)
      expect(count('colors-reset-slot')).toBe(1)
      expect(get('step-3').textContent).toContain('Heavy rain or snow')
      pick(get('step-color-3'), '#ff00ff')
      expect(colorAt(palette(), 50)).toBe('#ff00ff')
      expect(colorAt(palette(), 30)).toBe(colorAt(PALETTES.REF, 30))
      // Both show the one palette: the points follow the name.
      expect(count('stop-value-')).toBe(palette().stops.length)
      expect(get('step-color-3').value).toBe('#ff00ff')
    })

    it('leaves the simple view with the names alone', () => {
      const { count } = panelOn({ simple: true })
      expect(count('step-color-')).toBe(6)
      expect(count('stop-')).toBe(0)
      expect(count('colors-reset-slot')).toBe(1)
    })

    it('says where a point went when its new value carries it past a neighbour', () => {
      const { get, says, palette } = panelOn()
      expect(get('stop-value-5').value).toBe('50')
      enter(get('stop-value-5'), '60')
      expect(palette().stops[6]![0]).toBe(60)
      expect(says()).toBe('That point is now number 7 of 10.')
      // Enter leaves the keyboard with the point.
      expect(focused()).toBe('stop-value-6')
      enter(get('stop-value-6'), '61')
      expect(says()).toBe('')
    })

    it('does not delete the neighbour when the value was committed by pressing Delete in its row', () => {
      const { get, says, palette, count } = panelOn()
      const moved = palette().stops[5]![1]
      type(get('stop-value-5'), '60')
      const stray = clickFrom(get('stop-value-5'), get('stop-delete-5'))
      expect(stray.defaultPrevented).toBe(true)
      expect(count('stop-value-')).toBe(10)
      expect(says()).toBe('That point is now number 7 of 10.')
      expect(focused()).toBe('stop-delete-6')
      // The next click is a click like any other, on the point that was meant.
      click(get('stop-delete-6'))
      expect(count('stop-value-')).toBe(9)
      expect(palette().stops.some((s) => s[1] === moved)).toBe(false)
    })

    it('keeps the keyboard with the point when Tab committed the value', () => {
      const { get } = panelOn()
      type(get('stop-value-5'), '60')
      tabFrom(get('stop-value-5'), get('stop-color-5'))
      expect(focused()).toBe('stop-color-6')
      // That was the one time. From now on the rows are what they show.
      get('stop-color-5').focus()
      expect(focused()).toBe('stop-color-5')
    })

    it('does both in a browser that leaves the keyboard on the box until the value is committed', () => {
      const { get, count } = panelOn()
      type(get('stop-value-5'), '60')
      expect(clickFrom(get('stop-value-5'), get('stop-delete-5'), true).defaultPrevented).toBe(true)
      expect(count('stop-value-')).toBe(10)
      expect(focused()).toBe('stop-delete-6')
      // The point at 25 goes past all the others.
      type(get('stop-value-2'), '90')
      tabFrom(get('stop-value-2'), get('stop-color-2'), true)
      expect(focused()).toBe('stop-color-9')
    })

    it('carries out a click as usual when the value was committed from another row, or by the keyboard', () => {
      const { get, count } = panelOn()
      type(get('stop-value-5'), '60')
      expect(clickFrom(get('stop-value-5'), get('stop-delete-0')).defaultPrevented).toBe(false)
      expect(count('stop-value-')).toBe(9)
      // Space or Enter on a button is a click with no press before it.
      expect(get('stop-delete-3').fire('click').defaultPrevented).toBe(false)
      expect(count('stop-value-')).toBe(8)
    })

    it('offers how solid a color is for every point, and for a second color on its own', () => {
      const { get, count, palette } = panelOn()
      expect(count('stop-alpha-')).toBe(10)
      expect(count('stop-end-alpha-')).toBe(0)
      expect(get('stop-alpha-5').value).toBe('100')
      enter(get('stop-alpha-5'), '50')
      expect(palette().stops[5]![1]).toBe(`${PALETTES.REF.stops[5]![1]}80`)
      expect(count('stop-alpha-')).toBe(10)
      // A second color, and how solid that one is.
      tick(get('stop-flat-4'), true)
      expect(get('stop-end-alpha-4').value).toBe('100')
      pick(get('stop-end-4'), '#00ff00')
      enter(get('stop-end-alpha-4'), '25')
      expect(palette().stops[4]).toEqual([PALETTES.REF.stops[4]![0], PALETTES.REF.stops[4]![1], '#00ff0040'])
      expect(get('stop-alpha-4').value).toBe('100')
      expect(get('stop-end-alpha-4').value).toBe('25')
      expect(get('stop-flat-4').checked).toBe(false)
      enter(get('stop-alpha-5'), '100')
      expect(palette().stops[5]![1]).toBe(PALETTES.REF.stops[5]![1])
    })

    it('takes flat boxes and second colors away while the colors are stepped, and says why once', () => {
      const { get, find, count } = panelOn()
      tick(get('stop-flat-4'), true)
      expect(count('stop-flat-')).toBe(10)
      expect(count('stop-end-')).toBe(2)
      expect(get('colors-stepped-note').hidden).toBe(true)
      tick(get('colors-stepped'), true)
      expect(count('stop-flat-')).toBe(0)
      expect(count('stop-end-')).toBe(0)
      expect(get('colors-stepped-note').hidden).toBe(false)
      expect(get('colors-stepped-note').textContent).toBe('Each color holds until the next point.')
      expect(count('colors-stepped-note')).toBe(1)
      tick(get('colors-stepped'), false)
      expect(count('stop-flat-')).toBe(10)
      expect(find('stop-end-4')).not.toBeNull()
      expect(get('colors-stepped-note').hidden).toBe(true)
    })

    it('puts the keyboard on the new point after Add', () => {
      const { get, count } = panelOn()
      get('stop-add-value').value = '52'
      click(get('stop-add'))
      expect(count('stop-value-')).toBe(11)
      expect(get('stop-value-6').value).toBe('52')
      expect(focused()).toBe('stop-value-6')
      expect(get('stop-add-value').value).toBe('')
      // Without a value it goes into the widest gap, wherever that is.
      click(get('stop-add'))
      expect(focused()).toMatch(/^stop-value-\d+$/)
      expect(count('stop-value-')).toBe(12)
    })

    it('shows a value so that typing it back means the same point, in every unit', () => {
      const spin = edit(FIRST_COLORS, 'shear', (p) => ({ ...p, stops: [[-20, '#000000'], [28.75, '#808080'], [40, '#ffffff']] }))
      const shear = panelOn({ product: 'SHEAR' }, spin)
      expect(shear.get('stop-value-1').value).toBe('0.02875')
      shear.get('stop-add-value').value = '0.02875'
      click(shear.get('stop-add'))
      expect(shear.says()).toBe('There is already a point at that value.')
      expect(shear.store.get()).toBe(spin)

      // Wind is held in meters per second and shown in miles per hour, rounded.
      const wind = panelOn({ product: 'VEL' }, edit(FIRST_COLORS, 'velocity', (p) => ({ ...p, stops: [[-60, '#000000'], [0, '#808080'], [60, '#ffffff']] })))
      const before = wind.store.get()
      const shown = wind.get('stop-value-0').value
      expect(shown).toBe('-134.2162')
      wind.get('stop-add-value').value = shown
      click(wind.get('stop-add'))
      expect(wind.says()).toBe('There is already a point at that value.')
      // Typed over itself, the point stays where it is to the last digit. Typed into its neighbour, it is that very value.
      enter(wind.get('stop-value-0'), shown)
      expect(wind.store.get()).toBe(before)
      enter(wind.get('stop-value-1'), shown)
      expect(wind.palette('velocity').stops.map((s) => s[0])).toEqual([-60, -60, 60])
    })
  })

  describe('palettes and names', () => {
    it('says what the chosen palette is for in a line under the list', () => {
      const { get } = panelOn({ product: 'VEL' })
      const greenRed = BUILT_IN.velocity.find((b) => b.id === 'greenred')!
      expect(get('colors-note').textContent).toBe(BUILT_IN.velocity[0]!.note)
      click(get('palette-greenred'))
      expect(get('colors-note').textContent).toBe(greenRed.note)
      expect(get('colors-note').hidden).toBe(false)
      get('colors-name').value = 'Mine'
      click(get('colors-save'))
      expect(get('colors-note').hidden).toBe(true)
    })

    it('names a copy after the palette, with a number when that name is taken', () => {
      const { store, get, says } = panelOn()
      get('colors-name').value = 'Storm days'
      click(get('colors-save'))
      click(get('colors-copy'))
      expect(says()).toBe('Saved as Storm days copy.')
      click(get('colors-copy'))
      expect(store.get().saved.map((s) => s.name)).toEqual(['Storm days', 'Storm days copy', 'Storm days copy 2'])
    })

    it('saves as new when Enter is pressed in the name box', () => {
      const { store, get, says } = panelOn()
      const name = get('colors-name')
      type(name, 'Storm days')
      name.fire('keydown', { key: 'Enter', isComposing: true })
      expect(store.get().saved).toHaveLength(0)
      name.fire('keydown', { key: 'Enter' })
      expect(store.get().saved.map((s) => s.name)).toEqual(['Storm days'])
      expect(says()).toBe('Saved as Storm days.')
      expect(get('colors-name').value).toBe('')
    })

    it('puts the name of an imported palette into the name box', async () => {
      const files: { opens: { name: string; text: string } | null } = { opens: { name: 'Storm days.pal', text: writePal(PALETTES.REF, 'reflectivity', 'Tuesday') } }
      const { get, says } = panelOn({}, FIRST_COLORS, files)
      click(get('colors-import'))
      await later(0)
      expect(says()).toContain('Loaded Storm days.pal.')
      expect(get('colors-name').value).toBe('Tuesday')
      // A file from another program has no name inside. Then it is the name of the file.
      files.opens = { name: 'My  radar table.final.pal', text: 'Product: BR\nUnits: DBZ\nColor: 10 0 0 0\nColor: 70 255 255 255\n' }
      click(get('colors-import'))
      await later(0)
      expect(get('colors-name').value).toBe('My radar table.final')
    })

    it('shows only sentences that were written for the user when a file cannot be opened', async () => {
      const files = { fails: 'That file could not be read.' }
      const { get, says } = panelOn({}, FIRST_COLORS, files)
      click(get('colors-import'))
      await later(0)
      expect(says()).toBe('That file could not be read.')
      files.fails = "Error invoking remote method 'colors:open': Error: EACCES"
      click(get('colors-import'))
      await later(0)
      expect(says()).toBe('The file could not be opened.')
    })

    it('says that there are no color table files where there are none', () => {
      const { get, find } = panelOn({ product: 'SHEAR' })
      expect(get('colors-no-files').textContent).toBe('Color table files do not exist for this kind of picture.')
      expect(find('colors-import')).toBeNull()
      expect(find('colors-export')).toBeNull()
      const rain = panelOn({ product: 'REF' })
      expect(rain.find('colors-no-files')).toBeNull()
      expect(rain.find('colors-import')).not.toBeNull()
    })
  })

  describe('a warning outline that is hard to see over the colors being changed', () => {
    it('is named under the palettes, and nothing is held back', () => {
      const { store, get, palette } = panelOn({ simple: true })
      expect(get('colors-clash').hidden).toBe(true)
      // "Heavy rain or snow" in the very color of two outlines.
      const severe = warningColorOf(store.get(), 'severe')
      store.set(withWarning(store.get(), 'marine', severe))
      pick(get('step-color-3'), severe)
      expect(colorAt(palette(), 50)).toBe(severe)
      expect(get('colors-clash').hidden).toBe(false)
      expect(get('colors-clash').textContent).toBe('Severe thunderstorm and Special marine outlines are hard to see over these colors. See the Warnings tab.')
      click(get('colors-reset-slot'))
      expect(get('colors-clash').hidden).toBe(true)
      expect(get('colors-clash').textContent).toBe('')
    })

    it('is tied to its color on the Warnings tab, for whoever cannot see the line', () => {
      const { get, find } = panelOn()
      click(get('colors-tab-warnings'))
      expect(get('warning-color-severe').getAttribute('aria-describedby')).toBeNull()
      pick(get('warning-color-severe'), colorAt(PALETTES.REF, 50))
      expect(get('warning-clash-severe').textContent).toContain('dBZ on this map.')
      expect(get('warning-clash-severe').id).not.toBe('')
      expect(get('warning-color-severe').getAttribute('aria-describedby')).toBe(get('warning-clash-severe').id)
      click(get('warning-usual-severe'))
      expect(find('warning-clash-severe')).toBeNull()
      expect(get('warning-color-severe').getAttribute('aria-describedby')).toBeNull()
    })

    it('reads "and up" when only the values above the last point are drawn', () => {
      const top = PALETTES.REF.stops.at(-1)!
      const { get } = panelOn({}, edit(FIRST_COLORS, 'reflectivity', (p) => ({ ...p, hideBelow: top[0] + 10 })))
      click(get('colors-tab-warnings'))
      pick(get('warning-color-severe'), top[1])
      expect(get('warning-clash-severe').textContent).toBe(`Hard to see over ${top[0] + 10} dBZ and up on this map.`)
    })

    it('is not looked for under the radar, on the satellite tab', () => {
      const { store, get, palette } = panelOn({ simple: true, satellite: 'IR' })
      click(get('colors-tab-satellite'))
      pick(get('step-color-0'), warningColorOf(store.get(), 'severe'))
      expect(palette('sat-IR')).not.toBe(BUILT_IN['sat-IR'][0]!.palette)
      expect(get('colors-clash').hidden).toBe(true)
    })
  })
})
