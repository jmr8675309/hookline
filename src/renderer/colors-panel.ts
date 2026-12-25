import './colors-panel.css'
import { ALERT_KINDS } from '../core/alerts'
import { BUILT_IN } from '../core/built-in-palettes'
import {
  MAX_NAME, MAX_SAVED, MAX_STOPS, MIN_OPACITY, addStop, choose, chosenOf, cleanPalette, colorBand, copyName, edit, paletteFor, paletteOf, remove, rename, resetAll, resetSlot,
  saveAs, saveOver, toHex, usualWarningColor, warningColorOf, whyNotKept, withFolded, withHideBelow, withKind, withOpacity, withStepped, withStop, withWarning, withWarnings,
  withoutStop, type ColorSettings,
} from '../core/color-settings'
import { FOLDED, parseColor, rgbaAt, type Palette, type Stop } from '../core/colors'
import { clashes } from '../core/contrast'
import { canUsePal, readPal, writePal } from '../core/pal-file'
import { SLOTS, SLOT_OF, bandsOf, nativeTicks, productsOf, slotIn, slotInfo, tidy, valueAtShare, type Slot, type SlotInfo, type Unit } from '../core/palettes'
import { infoOf } from '../core/products/catalog'
import type { SatelliteBand } from '../core/satellite'
import { BANDS } from '../core/satellite-colors'
import type { Product } from '../core/types'
import { WARNING_SETS } from '../core/warning-sets'
import type { ColorStore } from './color-store'
import { make } from './dom'

export interface ColorsLook {
  product: Product
  simple: boolean
  satellite: SatelliteBand | null
  /** The products of the other maps on screen, when there are several. */
  others?: readonly Product[]
  /** The unit that speeds are given in on the map. Values of wind are typed and named in it, until another is picked here. Left out: miles per hour. */
  unit?: string
}

export interface ColorsPanelDeps {
  panel: HTMLElement
  button: HTMLButtonElement
  store: ColorStore
  /** What the active map shows now. */
  look(): ColorsLook
  /** A color table file the user picked: its name without the folder, and its text. Null when they picked none. Rejects with an Error whose message is a sentence for the user. */
  openFile(): Promise<{ name: string; text: string } | null>
  /** Offers to save a color table file. Resolves false when the user cancelled. */
  saveFile(name: string, text: string): Promise<boolean>
  /** The panel was opened, so that other panels can close. */
  opened(): void
}

type Tab = 'radar' | 'satellite' | 'warnings'
const TABS: readonly { tab: Tab; name: string }[] = [{ tab: 'radar', name: 'This map' }, { tab: 'satellite', name: 'Satellite' }, { tab: 'warnings', name: 'Warnings' }]
const SATELLITES: readonly SatelliteBand[] = ['IR', 'VAPOR', 'VISIBLE']

/** color-settings.ts does not keep a palette that has a value farther from zero than this, so none is let in. */
const FARTHEST = 1e6
const TOO_FAR = 'That value is too large to keep.'
const TOO_MANY = `A palette holds at most ${MAX_STOPS} points.`
const TAKEN = 'There is already a point at that value.'
const FULL = `The collection is full: it holds ${MAX_SAVED} palettes. Delete one to save another.`

/** The unit that values are typed in, by slot. Remembered while the app is open. */
const unitChoice = new Map<Slot, number>()

/** A piece of the panel, and how to bring it up to date without replacing a box or a well that someone is using. */
interface Part { node: HTMLElement; update(): void }

/** What the keyboard is on, when that is inside this piece. */
const holds = (piece: HTMLElement): HTMLElement | null => (piece.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null)

/**
 * As refill() in dom.ts, for one piece of the panel. When what the keyboard was on is gone,
 * the piece itself takes the focus and not the nearest button, which Enter would press.
 */
function fill(piece: HTMLElement, content: HTMLElement[], held = holds(piece)): void {
  const testid = held?.dataset['testid']
  piece.replaceChildren(...content)
  if (!held) return
  const same = held.isConnected ? held : testid ? piece.querySelector<HTMLElement>(`[data-testid="${testid}"]`) : null
  ;(same ?? piece).focus({ preventScroll: true })
}

/** A piece that is built again only when `key` gives another answer. */
function keyed(node: HTMLElement, key: () => string, build: () => { content: HTMLElement[]; sync?: () => void }): Part {
  let built: string | null = null
  let sync: (() => void) | undefined
  node.tabIndex = -1
  return {
    node,
    update() {
      const now = key()
      if (now !== built) {
        built = now
        const made = build()
        sync = made.sync
        fill(node, made.content)
      }
      sync?.()
    },
  }
}

/** Puts something in its place or takes it out, and touches nothing beside it. */
function hold(place: HTMLElement, piece: HTMLElement, on: boolean): void {
  if (on && piece.parentElement !== place) place.append(piece)
  else if (!on && piece.parentElement === place) piece.remove()
}

/** A line that is only there while it has something to say. */
function write(line: HTMLElement, text: string): void {
  if (line.textContent !== text) line.textContent = text
  line.hidden = text === ''
}

/**
 * Paints the colors of the values that `valueAt` gives, from the left edge (0) to the right
 * (1). Values that the map does not draw are left empty here too.
 */
function paint(canvas: HTMLCanvasElement, palette: Palette, valueAt: (share: number) => number): void {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  for (let x = 0; x < canvas.width; x++) {
    const value = valueAt((x + 0.5) / canvas.width)
    if (palette.hideBelow !== undefined && value < palette.hideBelow) continue
    const [r, g, b, a] = rgbaAt(palette, value)
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${a / 255})`
    ctx.fillRect(x, 0, 1, canvas.height)
  }
}

function stripCanvas(width: number): HTMLCanvasElement {
  const canvas = make('canvas')
  Object.assign(canvas, { width, height: 1 })
  canvas.setAttribute('aria-hidden', 'true')
  return canvas
}

/** A small picture of a palette: its colors along the slot's legend, or one swatch for each kind. */
function preview(info: SlotInfo, palette: Palette): HTMLElement {
  const ticks = nativeTicks(info)
  if (palette.kinds || ticks.length < 2) {
    const row = make('span')
    row.className = 'colors-swatches'
    row.setAttribute('aria-hidden', 'true')
    for (const [, color] of palette.stops) row.append(swatch(color))
    return row
  }
  const canvas = stripCanvas(96)
  paint(canvas, palette, (share) => valueAtShare(ticks, share))
  return canvas
}

function swatch(color: string): HTMLElement {
  const box = make('i')
  box.style.backgroundColor = color
  return box
}

/** A well shows a color without how solid it is. */
function showColor(well: HTMLInputElement, hex: string): void {
  const solid = hex.slice(0, 7).toLowerCase()
  if (well.value !== solid) well.value = solid
}

/** The number in a box. Null when the box is empty or holds something else. */
const numberIn = (box: HTMLInputElement): number | null => (box.value.trim() !== '' && Number.isFinite(box.valueAsNumber) ? box.valueAsNumber : null)

/**
 * How many decimals a value gets in a unit: as fine as four decimals of the unit that
 * palettes hold. "Per second" is a thousandth of what is held, so it gets three more.
 * A choice of how to show numbers, not of science.
 */
function decimalsOf(unit: Unit): number {
  const perHeld = Math.abs(unit.fromNative(1) - unit.fromNative(0))
  return perHeld > 0 && perHeld < 1 ? Math.min(9, 4 + Math.ceil(-Math.log10(perHeld))) : 4
}
/** A held value as the text of a box, in the unit that is typed in. */
const shownIn = (unit: Unit, native: number): string => tidy(unit.fromNative(native), decimalsOf(unit))
/**
 * Whether two held values are one and the same to whoever types them. What a box shows is
 * rounded, so a value that reads the same as a point is that point: typed back, it must
 * land on the point and not a hair beside it.
 */
const sameValue = (unit: Unit, a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 || shownIn(unit, a) === shownIn(unit, b)
/** The value of the point that a typed value means, or the typed value itself when it means none. */
const onPoint = (palette: Palette, unit: Unit, value: number): number => palette.stops.find(([v]) => sameValue(unit, v, value))?.[0] ?? value

const inReach = (native: number): boolean => Number.isFinite(native) && Math.abs(native) <= FARTHEST
const isFlat = (stop: Stop): boolean => stop[2] !== undefined && stop[2].toLowerCase() === stop[1].toLowerCase()
/** How solid a color is, in percent. */
const solidOf = (hex: string): number => Math.round((parseColor(hex)[3] / 255) * 100)
/** The same color, as solid as the percentage says. */
function withSolid(hex: string, percent: number): string {
  const [r, g, b] = parseColor(hex)
  return toHex([r, g, b, Math.round((Math.min(100, Math.max(0, percent)) / 100) * 255)])
}

/** A stop's own color. One that holds flat until the next point stays flat. */
function recolor(palette: Palette, index: number, color: string): Palette {
  const old = palette.stops[index]
  if (!old) return palette
  return withStop(palette, index, isFlat(old) ? { color, end: color } : { color })
}

const listOf = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

/** Says in plain words where an outline of this color is hard to see over a palette. Empty when it is clear everywhere. */
function clashLine(outline: string, palette: Palette, info: SlotInfo): string {
  const found = clashes(outline, palette)
  if (found.length === 0) return ''
  if (palette.kinds) return `Hard to see over ${listOf(found.map(({ from }) => info.kinds?.[from] ?? 'Unknown'))} on this map.`
  const unit = info.units[info.shown] ?? info.units[0]!
  const top = palette.stops.at(-1)![0]
  const width = Math.abs(unit.fromNative(top) - unit.fromNative(palette.stops[0]![0]))
  // Digits enough to tell the two ends of a stretch apart: steps of about a fiftieth of the palette. A choice of wording, not of science.
  const digits = width > 0 ? Math.min(3, Math.max(0, Math.ceil(-Math.log10(width / 50)))) : 3
  const stretches = found.map(({ from, to }) => {
    const [low, high] = [tidy(unit.fromNative(from), digits), tidy(unit.fromNative(to), digits)]
    return low === high ? low : `${low} to ${high}`
  })
  const said = stretches.filter((s, i) => stretches.indexOf(s) === i)
  // When only values from the last point up are drawn, they all have its one color.
  const up = found.length === 1 && found[0]!.from === found[0]!.to && found[0]!.from >= top ? ' and up' : ''
  return `Hard to see over ${`${listOf(said)} ${unit.name}`.trim()}${up} on this map.`
}

/**
 * One line of advice for whoever changes the colors of a slot: the warning outlines that
 * are hard to see over them. Empty when all are clear. Satellite pictures lie under the
 * radar picture, so nothing is said about them.
 */
function clashAdvice(settings: ColorSettings, slot: Slot): string {
  if (slot.startsWith('sat-')) return ''
  const palette = paletteOf(settings, slot)
  const hard = ALERT_KINDS.filter(({ kind }) => clashes(warningColorOf(settings, kind), palette).length > 0).map((k) => k.name)
  if (hard.length === 0) return ''
  return `${listOf(hard)} outlines are hard to see over these colors. See the Warnings tab.`
}

/** What differs between two sets of colors, in a few words: for saying what Undo did, which may be out of sight. */
function changedIn(a: ColorSettings, b: ColorSettings, simple: boolean): string {
  const same = (x: unknown, y: unknown) => x === y || JSON.stringify(x) === JSON.stringify(y)
  const parts = SLOTS.filter(({ slot }) => !same(a.slots[slot], b.slots[slot])).map((info) => `${simple ? info.plain : info.name} colors`)
  if (!same(a.warnings, b.warnings)) parts.push('warning colors')
  if (a.opacity !== b.opacity) parts.push('how solid the radar picture is')
  if (!same(a.saved, b.saved)) parts.push('saved palettes')
  return listOf(parts)
}

/** A file name from a palette's name: letters, digits, spaces, dashes and underscores only. */
/** The main process cleans the name (colorFileName in core/color-file.ts), so that the rule is in one place. */
const fileName = (name: string): string => `${name}.pal`
/** A text as the name box takes it: no longer than a name may be, counted in whole characters. */
const asName = (text: string): string => Array.from(text.replace(/\s+/g, ' ').trim()).slice(0, MAX_NAME).join('').trim()
/** A name for a palette from the name of its file: the name without its ending. */
const nameOfFile = (file: string): string => asName(file.replace(/\.[^.]*$/, ''))
/** Only a sentence that was written for the user is shown. What the bridge to the main process says when a call fails is not one. */
const sentenceOf = (error: unknown, otherwise: string): string =>
  (error instanceof Error && error.message && !error.message.startsWith('Error invoking remote method') ? error.message : otherwise)

/** The Colors panel: palettes to pick, colors to change, and the colors of the warning outlines. */
export function createColorsPanel(deps: ColorsPanelDeps): { refresh(): void; close(): void; isOpen(): boolean } {
  const { panel, button, store } = deps
  let tab: Tab = 'radar'
  let band: SatelliteBand = 'IR'
  /** The satellite picture that the band was last taken from. */
  let followed: SatelliteBand | null = null
  let frame: { key: string; parts: Part[] } | null = null
  /** The slot that the name in the box was typed for. */
  let nameFor: Slot | null = null
  /** Number boxes that someone is typing in. What they hold is theirs until they are done. */
  const typing = new WeakSet<HTMLInputElement>()

  /**
   * A press of the pointer or of Tab is being handled right now. Either takes the keyboard
   * out of the box it is in, which commits what was typed there before the press or the
   * Tab arrives where it is going.
   */
  let leaving = false
  const leaves = () => {
    leaving = true
    setTimeout(() => { leaving = false }, 0)
  }
  addEventListener('pointerdown', leaves, true)
  addEventListener('keydown', (e) => { if (e.key === 'Tab') leaves() }, true)

  const message = make('p', '', 'colors-message')
  message.setAttribute('role', 'status')
  const say = (text: string) => { if (message.textContent !== text) message.textContent = text }
  const unsaved = make('p', '', 'colors-unsaved')
  unsaved.setAttribute('role', 'status')
  unsaved.hidden = true

  /**
   * Does what a click or an entry asks for. The message of the one before goes away, and
   * when nothing changed the boxes go back to what is kept.
   */
  function act(what: () => void): void {
    say('')
    const before = store.get()
    what()
    if (store.get() === before) render()
  }

  /**
   * Changes the palette of a slot. Every change of a palette goes through here, so that
   * nothing is shown that would be gone after a restart: then it says why and changes
   * nothing. Returns whether the colors changed.
   */
  function alter(slot: Slot, change: (palette: Palette) => Palette, step?: string): boolean {
    const settings = store.get()
    const before = paletteOf(settings, slot)
    const after = change(before)
    if (after === before) return false
    const why = whyNotKept(after, slot)
    if (why !== null) {
      say(why)
      return false
    }
    store.set(edit(settings, slot, () => after), step)
    return store.get() !== settings
  }

  function actButton(text: string, testid: string, what: () => void, off = false): HTMLButtonElement {
    const b = make('button', text, testid)
    b.className = 'colors-act'
    if (off) b.setAttribute('aria-disabled', 'true')
    b.addEventListener('click', () => act(what))
    return b
  }

  /**
   * `picked` runs for every color while someone drags in the picker, so that the map follows.
   * All of one visit to the picker is one step for undo: it ends when the picker closes.
   */
  function colorWell(testid: string, label: string, picked: (hex: string) => void): HTMLInputElement {
    const well = make('input', '', testid)
    well.type = 'color'
    well.setAttribute('aria-label', label)
    well.addEventListener('input', () => act(() => picked(well.value.toLowerCase())))
    well.addEventListener('change', () => store.endStep())
    return well
  }

  function numberBox(testid: string, label: string): HTMLInputElement {
    const box = make('input', '', testid)
    box.type = 'number'
    box.step = 'any'
    box.setAttribute('aria-label', label)
    box.addEventListener('input', () => typing.add(box))
    box.addEventListener('change', () => typing.delete(box))
    box.addEventListener('blur', () => typing.delete(box))
    return box
  }
  function showNumber(box: HTMLInputElement, text: string): void {
    if (!typing.has(box) && box.value !== text) box.value = text
  }

  /** A box for how solid a color is, from 0 to 100 percent. */
  function solidBox(testid: string, label: string, set: (percent: number) => void): HTMLInputElement {
    const box = numberBox(testid, label)
    Object.assign(box, { min: '0', max: '100', step: '1' })
    box.title = '100 is solid, 0 cannot be seen'
    box.addEventListener('change', () => act(() => {
      const percent = numberIn(box)
      if (percent !== null) set(percent)
    }))
    return box
  }

  function field(...content: (HTMLElement | string)[]): HTMLElement {
    const row = make('div')
    row.className = 'colors-field'
    row.append(...content.map((c) => (typeof c === 'string' ? make('span', c) : c)))
    return row
  }

  /** Keeps what a slot shows under a name. `saveAs` puts a number after a name that is taken. */
  function keep(slot: Slot, as: string): void {
    const before = store.get()
    if (before.saved.length >= MAX_SAVED) return say(FULL)
    const after = saveAs(before, slot, as)
    if (after === before) return say(whyNotKept(paletteOf(before, slot), slot) ?? 'These colors could not be kept.')
    store.set(after)
    name.value = ''
    say(`Saved as ${chosenOf(after, slot).name}.`)
  }

  // What is always there.

  const head = make('header')
  const close = make('button', 'Close', 'colors-close')
  close.addEventListener('click', () => show(false))
  const tabs = make('div')
  tabs.className = 'colors-tabs'
  const tabButtons = TABS.map(({ tab: which, name }) => {
    const b = make('button', name, `colors-tab-${which}`)
    b.addEventListener('click', () => act(() => {
      if (tab !== which) panel.scrollTop = 0
      tab = which
    }))
    tabs.append(b)
    return { which, button: b }
  })
  // The messages are in the header, which stays in sight for someone who has scrolled.
  head.append(make('h2', 'Colors'), close, unsaved, tabs, message)

  const body = make('div')
  body.className = 'colors-body'
  body.tabIndex = -1

  /** Undo and Redo reach every color, also those of another map or tab, so they say what they changed. */
  function stepButton(text: string, testid: string, did: string, can: () => boolean, go: () => void): HTMLButtonElement {
    const b = make('button', text, testid)
    b.addEventListener('click', () => act(() => {
      if (!can()) return
      const before = store.get()
      go()
      const what = changedIn(before, store.get(), deps.look().simple)
      if (what) say(`${did}: ${what}.`)
    }))
    return b
  }
  const undo = stepButton('Undo', 'colors-undo', 'Undid', () => store.canUndo(), () => store.undo())
  const redo = stepButton('Redo', 'colors-redo', 'Redid', () => store.canRedo(), () => store.redo())
  const steps = make('span')
  steps.append(undo, redo)
  const resetEverything = make('button', 'Reset everything', 'colors-reset-all')
  // Nothing to reset is no step to undo: resetAll() then gives the same settings back.
  resetEverything.addEventListener('click', () => act(() => store.set(resetAll(store.get()))))
  const foot = make('footer')
  foot.className = 'colors-foot'
  foot.append(steps, resetEverything, make('small', 'Saved palettes are kept.'))

  const name = make('input', '', 'colors-name')
  name.type = 'text'
  name.maxLength = MAX_NAME
  name.placeholder = 'Name'
  name.title = 'Enter saves these colors under this name'
  name.autocomplete = 'off'
  name.spellcheck = false
  name.setAttribute('aria-label', 'Name for these colors. Enter saves them as a new palette.')
  name.addEventListener('keydown', (e) => {
    // While a name is being put together from several keys, Enter belongs to that.
    if (e.key !== 'Enter' || e.isComposing || !nameFor) return
    const slot = nameFor
    act(() => keep(slot, name.value))
  })

  panel.replaceChildren(head, body, foot)

  // One slot: its palettes, its colors, keeping them and color table files.

  function palettesPart(slot: Slot): Part {
    const info = slotInfo(slot)
    const kept = () => store.get().saved.filter((s) => s.slot === slot)
    const list = make('div')
    list.className = 'colors-palettes'
    const rows = keyed(list, () => JSON.stringify([kept(), chosenOf(store.get(), slot)]), () => {
      const chosen = chosenOf(store.get(), slot)
      return {
        content: [...BUILT_IN[slot], ...kept().map((s) => ({ ...s, note: '' }))].map((p) => {
          const b = make('button', '', `palette-${p.id}`)
          b.setAttribute('aria-pressed', String(p.id === chosen.from))
          if (p.note) b.title = p.note
          b.append(preview(info, p.palette), make('span', p.name))
          if (p.id === chosen.from && chosen.edited) b.append(make('em', 'changed', 'colors-changed'))
          // The palette that is shown already, as it is, is no step to undo: choose() then gives the same settings back.
          b.addEventListener('click', () => act(() => store.set(choose(store.get(), slot, p.id))))
          return b
        }),
      }
    })
    // What the chosen palette is for, also for whoever has no mouse to hover with.
    const note = make('p', '', 'colors-note')
    const clash = make('p', '', 'colors-clash')
    clash.className = 'colors-advice'
    const node = make('section')
    node.append(make('h4', 'Palettes'), list, note, clash)
    return {
      node,
      update() {
        rows.update()
        const settings = store.get()
        const { from } = chosenOf(settings, slot)
        write(note, BUILT_IN[slot].find((b) => b.id === from)?.note ?? '')
        // Advice only. The choice is theirs.
        write(clash, clashAdvice(settings, slot))
      },
    }
  }

  function resetButton(slot: Slot, called: string): HTMLButtonElement {
    return actButton(`Reset ${called}`, 'colors-reset-slot', () => store.set(resetSlot(store.get(), slot)))
  }

  /**
   * Plain names, each with its color: all that the simple view offers, and all there is for
   * kinds. `reset`: nothing comes after this piece, so the button to reset the slot is here.
   * The rows are made again when `key` gives another answer.
   */
  function namesPart(slot: Slot, called: string, key: () => string, rows: () => { row: HTMLElement; sync(palette: Palette): void }[], kinds: boolean, reset: boolean): Part {
    const node = make('section')
    const list = make('div')
    list.className = kinds ? 'colors-names colors-kinds' : 'colors-names'
    const listed = keyed(list, key, () => {
      const made = rows()
      return {
        content: made.map((r) => r.row),
        sync() {
          const palette = paletteOf(store.get(), slot)
          for (const r of made) r.sync(palette)
        },
      }
    })
    node.append(make('h4', 'Colors by name'), make('p', 'Click a color to change it.'), list)
    if (reset) node.append(field(resetButton(slot, called)))
    return { node, update: () => listed.update() }
  }

  /**
   * The simple view names its rows in miles per hour, as everything else there. The full view
   * names those of wind in the unit that speeds are given in on the map, like the color bar
   * there, and makes them again when that unit changes. In the simple view nothing comes
   * after this piece, so it has the button to reset the slot.
   */
  function stepsPart(slot: Slot, called: string, simple: boolean): Part {
    const shown = () => (simple ? slotInfo(slot) : slotIn(slotInfo(slot), deps.look().unit ?? ''))
    const unitName = () => {
      const info = shown()
      return info.units[info.shown]!.name
    }
    return namesPart(slot, called, unitName, () => stepRows(slot, shown()), false, simple)
  }

  function stepRows(slot: Slot, info: SlotInfo): { row: HTMLElement; sync(palette: Palette): void }[] {
    return bandsOf(info).map((stretch, i) => {
      const canvas = stripCanvas(48)
      const well = colorWell(`step-color-${i}`, `Color of ${stretch.name}`, (hex) => {
        const before = paletteOf(store.get(), slot)
        const after = colorBand(before, stretch, hex)
        // The only way that a name cannot be given a color: the points it needs do not fit.
        if (after === before) return say(TOO_MANY)
        alter(slot, () => after, `band-${slot}-${i}`)
      })
      const row = make('label', '', `step-${i}`)
      row.append(make('span', stretch.name), canvas, well)
      const sync = (palette: Palette) => {
        paint(canvas, palette, (share) => stretch.from + (stretch.to - stretch.from) * share)
        showColor(well, toHex(rgbaAt(palette, (stretch.from + stretch.to) / 2)))
      }
      return { row, sync }
    })
  }

  function kindsPart(slot: Slot, called: string, names: Readonly<Record<number, string>>): Part {
    const rows = () => Object.keys(names).map(Number).sort((a, b) => a - b).map((kind) => {
      const well = colorWell(`kind-color-${kind}`, `Color of ${names[kind]}`, (hex) => {
        alter(slot, (p) => withKind(p, kind, hex), `kind-${slot}-${kind}`)
      })
      const row = make('label', '', `kind-${kind}`)
      row.append(make('span', names[kind]), well)
      return { row, sync: (palette: Palette) => showColor(well, toHex(rgbaAt(palette, kind))) }
    })
    return namesPart(slot, called, () => '', rows, true, true)
  }

  /** The full view: every color point by its exact value. */
  function pointsPart(slot: Slot, called: string): Part {
    const info = slotInfo(slot)
    const ticks = nativeTicks(info)
    const now = () => paletteOf(store.get(), slot)
    const unit = (): Unit => info.units[unitChoice.get(slot) ?? slotIn(info, deps.look().unit ?? '').shown] ?? info.units[0]!
    const change = (how: (p: Palette) => Palette, step?: string) => alter(slot, how, step)

    const units = info.units.length > 1 ? make('select', '', 'colors-unit') : null
    if (units) {
      units.setAttribute('aria-label', 'Unit of the values')
      info.units.forEach((u, i) => {
        const option = make('option', u.name || 'plain number')
        option.value = String(i)
        units.append(option)
      })
      units.addEventListener('change', () => act(() => { unitChoice.set(slot, Number(units.value)) }))
    }
    const strip = stripCanvas(280)
    strip.className = 'colors-strip'
    const list = make('div')
    list.className = 'colors-points'
    /** One control of one row, by the first part of its test id: 'stop-color' of row 3. */
    const control = (kind: string, row: number) => list.querySelector<HTMLElement>(`[data-testid="${kind}-${row}"]`)
    const placeOf = (node: Element | null): { kind: string; row: number } | null => {
      const id = /^(stop-[a-z-]+)-(\d+)$/.exec((node as HTMLElement | null)?.dataset?.['testid'] ?? '')
      return id ? { kind: id[1]!, row: Number(id[2]) } : null
    }

    // Rows are numbered, and a typed value can carry a point to another row. Whoever
    // committed the value by going on to a control of the same row meant the point, not
    // the row: the keyboard follows the point, and a click that is already under way is
    // not carried out on the point that took its place.
    /** Where a point just went, for as long as the key or the press that committed its value is being handled. */
    let carried: { from: number; to: number } | null = null
    /** What the pointer went down on, for as long as that press is being handled. */
    let pressed: Node | null = null
    /** The row that the click of that press now belongs to. */
    let stray: number | null = null
    list.addEventListener('pointerdown', (e) => {
      stray = null
      pressed = e.target as Node
      setTimeout(() => { pressed = null }, 0)
    }, true)
    list.addEventListener('focusin', (e) => {
      const moved = carried
      carried = null
      const place = placeOf(e.target as Element)
      if (moved && place?.row === moved.from) control(place.kind, moved.to)?.focus()
    })
    list.addEventListener('click', (e) => {
      // A click made with the keyboard has no press before it, and is never a stray one.
      if (stray === null || e.detail === 0) return
      const to = stray
      stray = null
      e.preventDefault()
      e.stopPropagation()
      const place = placeOf(e.target as Element)
      if (place) control(place.kind, to)?.focus()
    }, true)

    /** Moves a point to the value in its box. */
    function move(index: number, box: HTMLInputElement, row: HTMLElement): void {
      const typed = numberIn(box)
      const before = now()
      const old = before.stops[index]
      if (typed === null || !old) return
      const u = unit()
      const native = u.toNative(typed)
      if (!inReach(native)) return say(TOO_FAR)
      // What reads the same as the point's own value is no move at all.
      if (sameValue(u, native, old[0])) return
      const after = withStop(before, index, { value: onPoint(before, u, native) })
      if (!change(() => after)) return
      // It may have passed its neighbours. Every other point is the very one it was, so the new one is the point that moved.
      const at = after.stops.findIndex((s) => !before.stops.includes(s))
      if (at < 0 || at === index) return
      say(`That point is now number ${at + 1} of ${after.stops.length}.`)
      // Whoever pressed Enter, or an arrow key, is still in the box and stays with the point they moved.
      if (!leaving && document.activeElement === box) return void control('stop-value', at)?.focus()
      carried = { from: index, to: at }
      setTimeout(() => { carried = null }, 0)
      if (pressed && pressed !== box && row.contains(pressed)) stray = at
    }

    function pointRow(i: number, count: number): { row: HTMLElement; sync(palette: Palette, u: Unit): void } {
      const row = make('div')
      row.className = 'colors-point'
      const value = numberBox(`stop-value-${i}`, `Value of point ${i + 1}`)
      value.addEventListener('change', () => act(() => move(i, value, row)))
      const color = colorWell(`stop-color-${i}`, `Color of point ${i + 1}`, (hex) => {
        // The well changes the color and leaves how solid it is.
        change((p) => recolor(p, i, hex + (p.stops[i]?.[1].slice(7) ?? '')), `stop-color-${slot}-${i}`)
      })
      const solid = solidBox(`stop-alpha-${i}`, `How solid the color of point ${i + 1} is, in percent`, (percent) => change((p) => {
        const old = p.stops[i]
        return old ? recolor(p, i, withSolid(old[1], percent)) : p
      }))
      const flat = make('input', '', `stop-flat-${i}`)
      flat.type = 'checkbox'
      flat.title = 'This color holds until the next point'
      flat.setAttribute('aria-label', `Flat: the color of point ${i + 1} holds until the next point`)
      flat.addEventListener('change', () => act(() => change((p) => {
        const old = p.stops[i]
        return old ? withStop(p, i, { end: flat.checked ? old[1] : null }) : p
      })))
      const end = colorWell(`stop-end-${i}`, `Second color of point ${i + 1}, reached just below the next point`, (hex) => {
        change((p) => {
          const old = p.stops[i]
          return old?.[2] ? withStop(p, i, { end: hex + old[2].slice(7) }) : p
        }, `stop-end-${slot}-${i}`)
      })
      end.title = 'The color reached just below the next point'
      const endSolid = solidBox(`stop-end-alpha-${i}`, `How solid the second color of point ${i + 1} is, in percent`, (percent) => change((p) => {
        const old = p.stops[i]
        return old?.[2] ? withStop(p, i, { end: withSolid(old[2], percent) }) : p
      }))
      const gone = make('button', 'Delete', `stop-delete-${i}`)
      gone.setAttribute('aria-label', `Delete point ${i + 1}`)
      if (count <= 2) gone.setAttribute('aria-disabled', 'true')
      gone.addEventListener('click', () => act(() => {
        const before = now()
        if (before.stops.length <= 2) return say('A palette needs at least two points.')
        const after = withoutStop(before, i)
        // The only way that a point of three or more cannot go: the rest would all be at one value.
        if (after === before) return say('The points need at least two different values.')
        change(() => after)
      }))
      // What only matters while colors blend from point to point. Each has its place, so that nothing moves when it comes and goes.
      const [flatPlace, endPlace, endSolidPlace] = [make('span'), make('span'), make('span')]
      for (const place of [flatPlace, endPlace, endSolidPlace]) place.className = 'colors-blend'
      row.append(value, color, solid, flatPlace, endPlace, endSolidPlace, gone)
      return {
        row,
        sync(palette, u) {
          const stop = palette.stops[i]
          if (!stop) return
          showNumber(value, shownIn(u, stop[0]))
          showColor(color, stop[1])
          showNumber(solid, String(solidOf(stop[1])))
          // With stepped colors each color holds until the next point whatever is set here, so there is nothing to set.
          const second = palette.stepped ? undefined : stop[2]
          flat.checked = isFlat(stop)
          hold(flatPlace, flat, !palette.stepped)
          if (second !== undefined) {
            showColor(end, second)
            showNumber(endSolid, String(solidOf(second)))
          }
          hold(endPlace, end, second !== undefined)
          hold(endSolidPlace, endSolid, second !== undefined)
        },
      }
    }

    const points = keyed(list, () => String(now().stops.length), () => {
      const palette = now()
      const valueHead = make('span')
      const headRow = make('div')
      headRow.className = 'colors-point colors-point-head'
      headRow.setAttribute('aria-hidden', 'true')
      const [flatHead, secondHead] = [make('span', 'Flat'), make('span', 'Second')]
      flatHead.className = 'colors-blend'
      secondHead.className = 'colors-blend colors-two'
      headRow.append(valueHead, make('span', 'Color'), make('span', 'Solid %'), flatHead, secondHead, make('span'))
      const rows = palette.stops.map((_, i) => pointRow(i, palette.stops.length))
      const sync = () => {
        const [p, u] = [now(), unit()]
        // A long unit would run into the next column. Then it is in "Values in" above.
        valueHead.textContent = u.name && u.name.length <= 5 ? `Value, ${u.name}` : 'Value'
        list.classList.toggle('stepped', p.stepped === true)
        for (const r of rows) r.sync(p, u)
      }
      return { content: [headRow, ...rows.map((r) => r.row)], sync }
    })
    const blendNote = make('p', 'Flat: the color holds until the next point. Second: the color it turns into on the way to the next point.')

    const addBox = numberBox('stop-add-value', 'Value of the new point. Leave it empty for the middle of the widest gap.')
    addBox.placeholder = 'Value'
    const addUnit = make('span')
    /**
     * The value that waits in the box for a new point, as it was typed and with the unit it was
     * typed in. The unit can change before the point is added, from the product menu or from
     * "Values in". The box then shows the same value in the new unit (`shown`), so that what
     * was typed keeps its meaning, and back in its own unit it is again what was typed.
     */
    let draft: { text: string; typed: number; unit: Unit; shown: Unit } | null = null
    addBox.addEventListener('input', () => {
      const [typed, u] = [numberIn(addBox), unit()]
      draft = typed === null ? null : { text: addBox.value, typed, unit: u, shown: u }
    })
    const add = actButton('Add a point', 'stop-add', () => {
      const [before, u] = [now(), unit()]
      if (addBox.validity.badInput) return say('That is not a number.')
      if (before.stops.length >= MAX_STOPS) return say(TOO_MANY)
      const typed = numberIn(addBox)
      // From what was typed, not from what the box shows after a change of unit, which is rounded.
      const value = typed === null ? undefined : draft ? draft.unit.toNative(draft.typed) : u.toNative(typed)
      if (value !== undefined && !inReach(value)) return say(TOO_FAR)
      if (value !== undefined && before.stops.some(([v]) => sameValue(u, v, value))) return say(TAKEN)
      const after = addStop(before, value)
      if (after === before) return say(value === undefined ? 'No point could be added.' : TAKEN)
      if (!change(() => after)) return
      typing.delete(addBox)
      addBox.value = ''
      draft = null
      // The new point is the one at a value that no point had. With many points it may be out of sight.
      const box = control('stop-value', after.stops.findIndex(([v]) => !before.stops.some(([b]) => b === v)))
      box?.focus()
      box?.scrollIntoView({ block: 'nearest' })
    })
    add.title = 'Without a value, the point goes in the middle of the widest gap.'
    addBox.addEventListener('keydown', (e) => { if (e.key === 'Enter') add.click() })

    const stepped = make('input', '', 'colors-stepped')
    stepped.type = 'checkbox'
    stepped.setAttribute('aria-label', 'Stepped colors, no blending')
    stepped.addEventListener('change', () => act(() => change((p) => withStepped(p, stepped.checked))))
    const steppedLabel = make('label')
    steppedLabel.className = 'colors-check'
    steppedLabel.append(stepped, make('span', 'Stepped colors, no blending'))
    const steppedNote = make('p', 'Each color holds until the next point.', 'colors-stepped-note')

    const lowest = numberBox('colors-lowest', 'Lowest value shown. Leave it empty to draw every value.')
    lowest.placeholder = 'All'
    const lowestUnit = make('span')
    lowest.addEventListener('change', () => act(() => {
      if (lowest.validity.badInput) return
      const typed = numberIn(lowest)
      if (typed === null) return void change((p) => (p.hideBelow === undefined ? p : withHideBelow(p)))
      const [u, palette] = [unit(), now()]
      const value = u.toNative(typed)
      if (!inReach(value)) return say(TOO_FAR)
      if (palette.hideBelow !== undefined && sameValue(u, value, palette.hideBelow)) return
      change((p) => withHideBelow(p, onPoint(p, u, value)))
    }))
    const lowestLabel = make('label')
    lowestLabel.append(make('span', 'Lowest value shown'), lowest)

    const folded = info.folds
      ? colorWell('colors-folded', 'Range folded color', (hex) => { change((p) => withFolded(p, hex), `folded-${slot}`) })
      : null
    const foldedLabel = make('label')
    if (folded) foldedLabel.append(make('span', 'Range folded color'), folded)
    const usual = actButton('Usual', 'colors-folded-usual', () => { change((p) => (p.folded === undefined ? p : withFolded(p))) })
    usual.setAttribute('aria-label', 'The usual range folded color')

    const node = make('section')
    node.append(make('h4', 'Color points'))
    if (units) node.append(field('Values in', units))
    node.append(strip, list, blendNote, field(addBox, addUnit, add), steppedLabel, steppedNote, field(lowestLabel, lowestUnit), make('p', 'Values below this are not drawn. The cursor still reads them.'))
    if (folded) node.append(field(foldedLabel, usual))
    node.append(field(resetButton(slot, called)))

    return {
      node,
      update() {
        const [palette, u] = [now(), unit()]
        if (units) units.value = String(info.units.indexOf(u))
        paint(strip, palette, (share) => valueAtShare(ticks, share))
        points.update()
        addUnit.textContent = lowestUnit.textContent = u.name
        if (draft && draft.shown !== u) {
          addBox.value = u === draft.unit ? draft.text : shownIn(u, draft.unit.toNative(draft.typed))
          draft.shown = u
        }
        stepped.checked = palette.stepped === true
        steppedNote.hidden = !palette.stepped
        blendNote.hidden = palette.stepped === true
        showNumber(lowest, palette.hideBelow === undefined ? '' : shownIn(u, palette.hideBelow))
        if (folded) showColor(folded, palette.folded ?? FOLDED)
      },
    }
  }

  function keepPart(slot: Slot): Part {
    return keyed(make('section'), () => JSON.stringify([chosenOf(store.get(), slot), store.get().saved.length >= MAX_SAVED]), () => {
      const chosen = chosenOf(store.get(), slot)
      const full = store.get().saved.length >= MAX_SAVED
      const row = make('div')
      row.className = 'colors-row'
      row.append(actButton('Save as new', 'colors-save', () => keep(slot, name.value), full), actButton('Copy', 'colors-copy', () => keep(slot, copyName(chosen.name)), full))
      const content = [make('h4', 'Keep these colors'), name, row]
      if (chosen.saved) {
        const own = make('div')
        own.className = 'colors-row'
        own.append(make('span', `${chosen.name}:`))
        if (chosen.edited) own.append(actButton('Save changes', 'colors-save-over', () => store.set(saveOver(store.get(), slot))))
        own.append(
          actButton('Rename', 'colors-rename', () => {
            if (!name.value.trim()) return say('Type the new name in the box first.')
            const after = rename(store.get(), chosen.from, name.value)
            const called = chosenOf(after, slot).name
            name.value = ''
            // The name it has already is no step to undo.
            if (after === store.get() || called === chosen.name) return say(`It is called ${chosen.name} already.`)
            store.set(after)
            say(`Now called ${called}.`)
          }),
          actButton('Delete', 'colors-delete', () => {
            store.set(remove(store.get(), chosen.from))
            say(`Deleted ${chosen.name}. Undo brings it back.`)
          }),
        )
        content.push(own)
      }
      if (full) content.push(make('p', FULL, 'colors-full'))
      return { content }
    })
  }

  function filesPart(slot: Slot): Part {
    async function load(): Promise<void> {
      try {
        const file = await deps.openFile()
        if (!file) return
        const read = readPal(file.text, slot)
        if ('error' in read) return say(read.error)
        // What would not come back after a restart is not taken on either.
        const palette = cleanPalette(read.palette, slot)
        const why = palette ? whyNotKept(palette, slot) : (whyNotKept(read.palette, slot) ?? 'Hookline cannot keep these colors.')
        if (!palette || why !== null) return say(`${file.name} was not loaded. ${why}`)
        store.set(edit(store.get(), slot, () => palette))
        // "Save as new" then keeps the colors under the name that their owner knows them by.
        if (nameFor === slot) name.value = read.name ? asName(read.name) : nameOfFile(file.name)
        say([`Loaded ${file.name}.`, ...read.notes].join(' '))
      } catch (error) {
        say(sentenceOf(error, 'The file could not be opened.'))
      }
    }
    async function save(): Promise<void> {
      try {
        const settings = store.get()
        const chosen = chosenOf(settings, slot)
        if (await deps.saveFile(fileName(chosen.name), writePal(paletteOf(settings, slot), slot, chosen.name))) say('Saved.')
      } catch (error) {
        say(sentenceOf(error, 'The file could not be saved.'))
      }
    }
    const node = make('section')
    node.append(make('h4', 'Color table files'))
    if (canUsePal(slot)) {
      const row = make('div')
      row.className = 'colors-row'
      row.append(actButton('Import a .pal file', 'colors-import', () => { void load() }), actButton('Export a .pal file', 'colors-export', () => { void save() }))
      node.append(row)
    } else node.append(make('p', 'Color table files do not exist for this kind of picture.', 'colors-no-files'))
    return { node, update() {} }
  }

  function slotParts(slot: Slot, simple: boolean): Part[] {
    const info = slotInfo(slot)
    const called = simple ? info.plain : info.name
    // The full view has the names too, and then every point. One button after them resets the slot.
    const colors = info.kinds ? [kindsPart(slot, called, info.kinds)] : simple ? [stepsPart(slot, called, true)] : [stepsPart(slot, called, false), pointsPart(slot, called)]
    return [palettesPart(slot), ...colors, keepPart(slot), filesPart(slot)]
  }

  // The three tabs.

  function mapParts({ product, simple }: ColorsLook): Part[] {
    const slot = SLOT_OF[product]
    const info = slotInfo(slot)
    const top = make('section')
    top.append(make('strong', simple ? info.plain : info.name, 'colors-slot'))
    const others = productsOf(slot).filter((p) => p !== product).map((p) => (simple ? infoOf(p).plain : infoOf(p).name))
    if (others.length > 0) top.append(make('p', `Also colors: ${others.join(', ')}`, 'colors-also'))

    const range = make('input', '', 'colors-opacity')
    range.type = 'range'
    Object.assign(range, { min: String(Math.round(MIN_OPACITY * 100)), max: '100', step: '5' })
    range.setAttribute('aria-label', 'How solid the radar picture is, in percent')
    range.addEventListener('input', () => act(() => store.set(withOpacity(store.get(), Number(range.value) / 100), 'opacity')))
    // One drag of the slider is one step for undo: it ends when the thumb is let go.
    range.addEventListener('change', () => store.endStep())
    const figure = make('span')
    figure.className = 'colors-figure'
    const picture = make('section')
    picture.append(make('h4', 'Radar picture'), make('p', 'How solid the radar picture is'), field(range, figure))
    const solid: Part = {
      node: picture,
      update() {
        const percent = Math.round(store.get().opacity * 100)
        if (Number(range.value) !== percent) range.value = String(percent)
        figure.textContent = `${percent}%`
      },
    }
    return [{ node: top, update() {} }, ...slotParts(slot, simple), solid]
  }

  function satelliteParts({ simple, satellite }: ColorsLook): Part[] {
    const top = make('section')
    if (!satellite) top.append(make('p', 'Satellite pictures are off. Turn one on under Layers to see these colors.', 'colors-satellite-off'))
    const choice = make('div')
    choice.className = 'colors-bands'
    for (const b of SATELLITES) {
      const pick = make('button', BANDS[b][simple ? 'plain' : 'name'], `colors-band-${b}`)
      pick.setAttribute('aria-pressed', String(b === band))
      pick.addEventListener('click', () => act(() => { band = b }))
      choice.append(pick)
    }
    top.append(choice)
    return [{ node: top, update() {} }, ...slotParts(`sat-${band}`, simple)]
  }

  function warningParts(): Part[] {
    const node = make('section')
    const sets = WARNING_SETS.map((set) => {
      // The set that is shown already is no step to undo: withWarnings() then gives the same settings back.
      const pick = actButton(set.name, `warnings-set-${set.id}`, () => store.set(withWarnings(store.get(), set.colors)))
      pick.title = set.note
      return { set, pick }
    })
    const rows = ALERT_KINDS.map(({ kind, name: called }) => {
      const well = colorWell(`warning-color-${kind}`, `Outline color: ${called}`, (hex) => store.set(withWarning(store.get(), kind, hex), `warning-${kind}`))
      const usual = make('button', 'Usual', `warning-usual-${kind}`)
      usual.setAttribute('aria-label', `The usual outline color: ${called}`)
      usual.addEventListener('click', () => {
        // The button goes away, so the keyboard moves to the color beside it.
        if (document.activeElement === usual) well.focus()
        act(() => store.set(withWarning(store.get(), kind)))
      })
      const label = make('label')
      label.append(make('span', called), well)
      const usualPlace = make('span')
      const clash = make('p', '', `warning-clash-${kind}`)
      clash.className = 'colors-advice'
      clash.id = `colors-clash-${kind}`
      const row = make('div')
      row.className = 'colors-warning'
      row.append(label, usualPlace)
      return { kind, row, well, usual, usualPlace, clash }
    })
    node.append(make('p', 'These are the colors of the warning outlines on the map and in the list.'), field('All at once', ...sets.map((s) => s.pick)), ...rows.map((r) => r.row))
    return [{
      node,
      update() {
        const settings = store.get()
        const { product, simple, others = [], unit = '' } = deps.look()
        const [palette, info] = [paletteFor(settings, product), slotIn(slotInfo(SLOT_OF[product]), unit)]
        // The other maps on screen, each kind of colors once, and not the ones already spoken of.
        const beside = others.filter((p, i) => SLOT_OF[p] !== SLOT_OF[product] && others.findIndex((q) => SLOT_OF[q] === SLOT_OF[p]) === i)
        for (const { set, pick } of sets) pick.setAttribute('aria-pressed', String(ALERT_KINDS.every(({ kind }) => warningColorOf(settings, kind) === set.colors[kind])))
        for (const r of rows) {
          const color = warningColorOf(settings, r.kind)
          showColor(r.well, color)
          hold(r.usualPlace, r.usual, color !== usualWarningColor(r.kind))
          // Advice only. The choice is theirs.
          const elsewhere = beside.filter((p) => clashes(color, paletteFor(settings, p)).length > 0).map((p) => infoOf(p)[simple ? 'plain' : 'name'])
          const here = clashLine(color, palette, info)
          const there = elsewhere.length > 0 ? `Hard to see on the map of ${listOf(elsewhere)}${here ? ' too' : ''}.` : ''
          const advice = [here, there].filter(Boolean).join(' ')
          if (r.clash.textContent !== advice) r.clash.textContent = advice
          hold(r.row, r.clash, advice !== '')
          // Whoever cannot see the line hears it with the color it is about.
          if (advice) r.well.setAttribute('aria-describedby', r.clash.id)
          else r.well.removeAttribute('aria-describedby')
        }
      },
    }]
  }

  function render(): void {
    if (panel.hidden) return
    const look = deps.look()
    // Whoever turns on another satellite picture wants to see its colors.
    if (look.satellite !== followed) {
      followed = look.satellite
      if (look.satellite) band = look.satellite
    }
    for (const { which, button: b } of tabButtons) b.setAttribute('aria-pressed', String(which === tab))
    undo.setAttribute('aria-disabled', String(!store.canUndo()))
    redo.setAttribute('aria-disabled', String(!store.canRedo()))
    // Colors that are not safely on disk would be gone after a restart, which nobody could guess from the map.
    write(unsaved, store.problem() ?? '')
    const slot: Slot | null = tab === 'radar' ? SLOT_OF[look.product] : tab === 'satellite' ? `sat-${band}` : null
    const key = JSON.stringify([tab, slot, look.simple, tab === 'radar' ? look.product : look.satellite === null])
    if (key === frame?.key) {
      for (const part of frame.parts) part.update()
      return
    }
    if (slot && slot !== nameFor) {
      name.value = ''
      nameFor = slot
    }
    // Before the new pieces take the name box out of the old ones.
    const held = holds(body)
    const parts = tab === 'radar' ? mapParts(look) : tab === 'satellite' ? satelliteParts(look) : warningParts()
    frame = { key, parts }
    // Filled before they go in, so that the keyboard finds its place again.
    for (const part of parts) part.update()
    fill(body, parts.map((p) => p.node), held)
  }

  /** `byKey`: closed with Escape, so the keyboard goes back to the button wherever it was. */
  function show(open: boolean, byKey = false): void {
    if (open) deps.opened()
    else if (byKey || panel.contains(document.activeElement)) button.focus() // Else the keyboard loses its place.
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
    say('')
    render()
    panel.scrollTop = 0 // Has no effect while it is hidden.
  }

  button.addEventListener('click', () => show(panel.hidden === true))
  addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden && !document.querySelector('dialog[open], :popover-open')) show(false, true)
  })
  // What is typed into a box is text. The same keys pick a product or step the loop elsewhere in the window.
  panel.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' && (e.target as Element).matches?.('input[type="number"], input[type="text"], select')) e.stopPropagation()
  })
  store.watch(render)

  return {
    refresh: render,
    close: () => { if (!panel.hidden) show(false) },
    isOpen: () => !panel.hidden,
  }
}
