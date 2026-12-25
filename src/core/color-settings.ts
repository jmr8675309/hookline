import { ALERT_KINDS, type AlertKind } from './alerts'
import { BUILT_IN, DEFAULT_ID } from './built-in-palettes'
import { parseColor, rgbaAt, type Palette, type Rgba, type Stop } from './colors'
import { SLOT_OF, isSlot, type Band, type Slot } from './palettes'
import type { Product } from './types'

/** A palette someone named and kept. */
export interface SavedPalette {
  id: string
  name: string
  slot: Slot
  palette: Palette
}

export interface SlotChoice {
  /** The id of a built-in palette, or of a saved one. */
  from: string
  /** What it was changed into since it was picked. */
  edited?: Palette
}

/** Every color someone can change. Colors never change the data or the cursor reading. */
export interface ColorSettings {
  /** Slots that are left out show their first built-in palette. */
  slots: Partial<Record<Slot, SlotChoice>>
  saved: SavedPalette[]
  /** How solid the radar picture is, from MIN_OPACITY to 1. */
  opacity: number
  /** Outline colors of warnings that differ from the usual ones. */
  warnings: Partial<Record<AlertKind, string>>
}

export const FIRST_COLORS: ColorSettings = { slots: {}, saved: [], opacity: 1, warnings: {} }
export const MIN_OPACITY = 0.2
export const MAX_STOPS = 256
export const MAX_SAVED = 60
export const MAX_NAME = 40

const defaultOf = (slot: Slot): Palette => BUILT_IN[slot][0]!.palette

/** The palette that a slot shows now. */
export function paletteOf(settings: ColorSettings, slot: Slot): Palette {
  const choice = settings.slots[slot]
  if (!choice) return defaultOf(slot)
  return choice.edited ?? settings.saved.find((s) => s.id === choice.from && s.slot === slot)?.palette ?? BUILT_IN[slot].find((b) => b.id === choice.from)?.palette ?? defaultOf(slot)
}
export const paletteFor = (settings: ColorSettings, product: Product): Palette => paletteOf(settings, SLOT_OF[product])

/** Which palette a slot was picked from, and whether it was changed since. */
export function chosenOf(settings: ColorSettings, slot: Slot): { from: string; name: string; edited: boolean; saved: boolean } {
  const choice = settings.slots[slot]
  const kept = choice && settings.saved.find((s) => s.id === choice.from && s.slot === slot)
  const builtIn = BUILT_IN[slot].find((b) => b.id === choice?.from) ?? BUILT_IN[slot][0]!
  return { from: kept?.id ?? builtIn.id, name: kept?.name ?? builtIn.name, edited: choice?.edited !== undefined, saved: kept !== undefined }
}

/** Whether a slot shows the colors that Hookline starts with, which the help texts describe in words. */
export function isUsual(settings: ColorSettings, slot: Slot): boolean {
  const choice = settings.slots[slot]
  return !choice || (choice.from === DEFAULT_ID && !choice.edited)
}

export const usualWarningColor = (kind: AlertKind): string => ALERT_KINDS.find((k) => k.kind === kind)!.color
export const warningColorOf = (settings: ColorSettings, kind: AlertKind): string => settings.warnings[kind] ?? usualWarningColor(kind)

// Changing what is shown. Each returns new settings and leaves the old ones as they were, so that undo can keep them.
// When nothing would change, each returns the very settings it was given, so that there is no empty step to undo.

const withoutSlot = (settings: ColorSettings, slot: Slot): ColorSettings => {
  const { [slot]: _gone, ...slots } = settings.slots
  return { ...settings, slots }
}
/** The slot shows this palette as it is. The first built-in one needs no entry, and gets none: it is what a slot without one shows. */
const picked = (settings: ColorSettings, slot: Slot, id: string): ColorSettings =>
  id === DEFAULT_ID ? withoutSlot(settings, slot) : { ...settings, slots: { ...settings.slots, [slot]: { from: id } } }

export function choose(settings: ColorSettings, slot: Slot, id: string): ColorSettings {
  const known = BUILT_IN[slot].some((b) => b.id === id) || settings.saved.some((s) => s.id === id && s.slot === slot)
  if (!known) return settings
  const now = chosenOf(settings, slot)
  if (now.from === id && !now.edited) return settings
  return picked(settings, slot, id)
}

const sameText = (a: string | undefined, b: string | undefined) => (typeof a === 'string' && typeof b === 'string' ? a.toLowerCase() === b.toLowerCase() : a === b)
/** Whether two palettes hold the same thing. Colors may differ in small and capital letters. */
function samePalette(a: Palette, b: Palette): boolean {
  return a.unit === b.unit && (a.kinds === true) === (b.kinds === true) && (a.stepped === true) === (b.stepped === true) && a.hideBelow === b.hideBelow &&
    sameText(a.folded, b.folded) && a.stops.length === b.stops.length && a.stops.every((s, i) => s[0] === b.stops[i]![0] && sameText(s[1], b.stops[i]![1]) && sameText(s[2], b.stops[i]![2]))
}

/**
 * Why a palette cannot be shown in a slot, in one sentence, or null when it can. A palette
 * can be shown when it comes back the same after a restart: the settings file is read with
 * `cleanPalette`, and what that would drop or change must never be on screen.
 */
export function whyNotKept(palette: Palette, slot: Slot): string | null {
  let kept: Palette | null = null
  try {
    kept = cleanPalette(JSON.parse(JSON.stringify(palette)), slot)
  } catch {
    // Not something that can be written to a file at all.
  }
  if (kept) return samePalette(kept, palette) ? null : 'Hookline cannot keep these colors.'
  const stops: readonly Stop[] = Array.isArray(palette?.stops) ? palette.stops : []
  if (stops.length > MAX_STOPS) return `A palette holds at most ${MAX_STOPS} points.`
  if (stops.length < 2 || stops[0]![0] === stops.at(-1)![0]) return 'The points need at least two different values.'
  return 'Hookline cannot keep these colors.'
}

/** The saved or built-in palette that a slot was picked from, without what was changed since. */
function pickedFrom(settings: ColorSettings, slot: Slot): Palette {
  const from = settings.slots[slot]?.from
  return settings.saved.find((s) => s.id === from && s.slot === slot)?.palette ?? BUILT_IN[slot].find((b) => b.id === from)?.palette ?? defaultOf(slot)
}

/**
 * Changes the palette that a slot shows. The settings come back as they were when the
 * change does nothing, and when its result could not be kept: see `whyNotKept`, which
 * gives the sentence to show. Changing a palette back into the one it was picked from
 * leaves it picked and not changed.
 */
export function edit(settings: ColorSettings, slot: Slot, change: (palette: Palette) => Palette): ColorSettings {
  const before = paletteOf(settings, slot)
  const after = change(before)
  if (after === before || whyNotKept(after, slot) !== null || samePalette(after, before)) return settings
  const { from } = chosenOf(settings, slot)
  if (samePalette(after, pickedFrom(settings, slot))) return picked(settings, slot, from)
  return { ...settings, slots: { ...settings.slots, [slot]: { from, edited: after } } }
}

export const resetSlot = (settings: ColorSettings, slot: Slot): ColorSettings => (settings.slots[slot] ? withoutSlot(settings, slot) : settings)

/** Back to the colors of a first start. Saved palettes are a collection, not what is shown, so they stay. */
export function resetAll(settings: ColorSettings): ColorSettings {
  const first = Object.keys(settings.slots).length === 0 && Object.keys(settings.warnings).length === 0 && settings.opacity === FIRST_COLORS.opacity
  return first ? settings : { ...FIRST_COLORS, saved: settings.saved }
}

/** The first letters of a text, as many as given, without a space at the end. Counted in whole characters, so that none is cut in half. */
const clip = (text: string, length: number) => Array.from(text).slice(0, Math.max(0, length)).join('').trim()
const cleanName = (name: string, fallback: string) => clip(name.replace(/\s+/g, ' ').trim(), MAX_NAME) || fallback
const nextId = (saved: readonly SavedPalette[]) => `saved-${1 + Math.max(0, ...saved.map((s) => Number(s.id.slice(6)) || 0))}`

/**
 * A name that no other palette of the slot has, built-in ones included, so that two rows of
 * the list never read alike: the name itself, or else with the next free number after it,
 * shortened first when the number would not fit. `but`: the saved palette that is being named.
 */
function freeName(settings: ColorSettings, slot: Slot, name: string, but?: string): string {
  const taken = new Set([...BUILT_IN[slot].map((b) => b.name), ...settings.saved.filter((s) => s.slot === slot && s.id !== but).map((s) => s.name)].map((n) => n.toLowerCase()))
  let free = name
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${clip(name, MAX_NAME - ` ${n}`.length)} ${n}`.trim()
  return free
}

const COPY = ' copy'
/**
 * The name for a copy: the name with " copy" after it, shortened first so that " copy"
 * always fits. The copy of a copy is not called "copy copy": `saveAs` gives it the next
 * free number instead, as in "Storm days copy 2".
 */
export function copyName(name: string): string {
  const base = cleanName(name, 'My colors').replace(/ copy( \d+)?$/i, '')
  return `${clip(base, MAX_NAME - COPY.length)}${COPY}`.trim()
}

/**
 * Keeps what a slot shows now under a name, and picks it. When another palette of the slot
 * has the name already, the next free number is put after it. Returns the settings
 * unchanged when the collection is full.
 */
export function saveAs(settings: ColorSettings, slot: Slot, name: string): ColorSettings {
  const palette = paletteOf(settings, slot)
  if (settings.saved.length >= MAX_SAVED || whyNotKept(palette, slot) !== null) return settings
  const entry: SavedPalette = { id: nextId(settings.saved), name: freeName(settings, slot, cleanName(name, 'My colors')), slot, palette }
  return { ...settings, saved: [...settings.saved, entry], slots: { ...settings.slots, [slot]: { from: entry.id } } }
}

/** Writes what a slot shows now over the saved palette it was picked from. */
export function saveOver(settings: ColorSettings, slot: Slot): ColorSettings {
  const choice = settings.slots[slot]
  if (!choice?.edited || !settings.saved.some((s) => s.id === choice.from && s.slot === slot) || whyNotKept(choice.edited, slot) !== null) return settings
  return {
    ...settings,
    saved: settings.saved.map((s) => (s.id === choice.from ? { ...s, palette: choice.edited! } : s)),
    slots: { ...settings.slots, [slot]: { from: choice.from } },
  }
}

/** A name that another palette of the slot has already gets the next free number, as in `saveAs`. */
export function rename(settings: ColorSettings, id: string, name: string): ColorSettings {
  const old = settings.saved.find((s) => s.id === id)
  if (!old) return settings
  const cleaned = cleanName(name, old.name)
  if (cleaned === old.name) return settings
  const next = freeName(settings, old.slot, cleaned, id)
  if (next === old.name) return settings
  return { ...settings, saved: settings.saved.map((s) => (s.id === id ? { ...s, name: next } : s)) }
}

/** Slots that showed it go back to their first palette. */
export function remove(settings: ColorSettings, id: string): ColorSettings {
  if (!settings.saved.some((s) => s.id === id)) return settings
  const slots = Object.fromEntries(Object.entries(settings.slots).filter(([, choice]) => choice.from !== id))
  return { ...settings, saved: settings.saved.filter((s) => s.id !== id), slots }
}

export function withOpacity(settings: ColorSettings, opacity: number): ColorSettings {
  const next = Math.min(1, Math.max(MIN_OPACITY, Number.isFinite(opacity) ? opacity : 1))
  return next === settings.opacity ? settings : { ...settings, opacity: next }
}

/** `color` left out: the usual one again. A color that is not written as #rrggbb changes nothing. */
export function withWarning(settings: ColorSettings, kind: AlertKind, color?: string): ColorSettings {
  const next = color ? cleanHex(color, true) : usualWarningColor(kind)
  if (!next || next === warningColorOf(settings, kind)) return settings
  const { [kind]: _gone, ...warnings } = settings.warnings
  return { ...settings, warnings: next === usualWarningColor(kind) ? warnings : { ...warnings, [kind]: next } }
}
/** Every outline at once. Kinds that are left out get their usual color again. */
export const withWarnings = (settings: ColorSettings, colors: Partial<Record<AlertKind, string>>): ColorSettings =>
  ALERT_KINDS.reduce((all, { kind }) => withWarning(all, kind, colors[kind]), settings)

// Changing one palette.

export function toHex([r, g, b, a]: Rgba): string {
  const two = (v: number) => Math.round(v).toString(16).padStart(2, '0')
  return `#${two(r)}${two(g)}${two(b)}${a < 255 ? two(a) : ''}`
}

/** The color a value has when it is reached from below, which at a stop can differ from the stop's own color. */
function colorBelow(palette: Palette, value: number): string {
  const at = palette.stops.findIndex(([v]) => v === value)
  if (at <= 0) return toHex(rgbaAt(palette, value))
  const before = palette.stops[at - 1]!
  return palette.stepped ? before[1] : (before[2] ?? palette.stops[at]![1])
}

/** The stops that draw every value below `from` as before, whatever comes after them. */
function lower(palette: Palette, from: number): Stop[] {
  const below: Stop[] = palette.stops.filter(([v]) => v < from)
  // No stop below: the lowest color so far, ending in a jump at `from`.
  if (below.length === 0) return [[from, palette.stops[0]![1]]]
  if (!palette.stepped) {
    const [v, color] = below.at(-1)!
    below[below.length - 1] = [v, color, colorBelow(palette, from)]
  }
  return below
}

/** The stops that draw every value from `to` up as before, whatever comes before them. */
function upper(palette: Palette, to: number): Stop[] {
  const { stops } = palette
  const at = stops.findLastIndex(([v]) => v <= to)
  const holder = stops[at]
  const above = stops.slice(at + 1)
  if (holder && holder[0] === to) return [holder, ...above]
  const color = toHex(rgbaAt(palette, to))
  return [holder?.[2] !== undefined && above.length > 0 ? [to, color, holder[2]] : [to, color], ...above]
}

function flat(palette: Palette, from: number, to: number, hex: string, open?: 'below' | 'above'): Palette {
  if (palette.kinds || !Number.isFinite(from) || !Number.isFinite(to) || !(to > from)) return palette
  // Adding nothing turns -0 into 0, which is what a settings file would bring back.
  const [low, high] = [from + 0, to + 0]
  const stops: Stop[] = [...(open === 'below' ? [] : lower(palette, low)), [low, hex, hex], ...(open === 'above' ? [[high, hex] as Stop] : upper(palette, high))]
  return stops.length > MAX_STOPS ? palette : { ...palette, stops }
}

/**
 * Gives the values from `from` up to `to` one flat color and leaves every other value as it
 * was, also below the first stop and above the last. Where no stop lies below `from`, two
 * stops at that value make the jump. Returns the palette unchanged when the result would
 * hold more than MAX_STOPS stops.
 */
export const withBand = (palette: Palette, from: number, to: number, hex: string): Palette => flat(palette, from, to, hex)

/**
 * Gives one row of the simple view its color: this is what happens when someone picks a
 * color for "Heavy rain or snow". For the lowest and the highest named step, every value
 * beyond that end gets the color too, so that every value the cursor reading calls by that
 * name has it. Every other value stays as it was.
 */
export const colorBand = (palette: Palette, band: Band, hex: string): Palette => flat(palette, band.from, band.to, hex, band.open)

/** The color of one kind, for palettes of kinds. */
export function withKind(palette: Palette, kind: number, hex: string): Palette {
  if (!palette.kinds) return palette
  return { ...palette, stops: palette.stops.map((s) => (s[0] === kind ? [kind, hex] : s)) }
}

/** Changes one stop. A new value moves it, and it keeps its place in the order of values. `end: null` takes the second color away. */
export function withStop(palette: Palette, index: number, change: { value?: number; color?: string; end?: string | null }): Palette {
  const old = palette.stops[index]
  if (!old) return palette
  const value = change.value !== undefined && Number.isFinite(change.value) && !palette.kinds ? change.value + 0 : old[0] // Never -0.
  const end = change.end === null ? undefined : (change.end ?? old[2])
  const next: Stop = end === undefined ? [value, change.color ?? old[1]] : [value, change.color ?? old[1], end]
  const stops = palette.stops.map((s, i) => (i === index ? next : s))
  if (value !== old[0]) stops.sort((a, b) => a[0] - b[0])
  return { ...palette, stops }
}

/**
 * A new stop with the color that its value already has, so that not one color changes until
 * it is given another. Without a value, in the middle of the widest gap.
 */
export function addStop(palette: Palette, value?: number): Palette {
  const { stops } = palette
  if (palette.kinds || stops.length >= MAX_STOPS) return palette
  let at = value
  if (at === undefined) {
    let widest = 0
    for (let i = 1; i < stops.length; i++) if (stops[i]![0] - stops[i - 1]![0] > stops[widest + 1]![0] - stops[widest]![0]) widest = i - 1
    at = (stops[widest]![0] + stops[widest + 1]![0]) / 2
  }
  at += 0 // Never -0.
  if (!Number.isFinite(at) || stops.some(([v]) => v === at)) return palette
  const color = toHex(rgbaAt(palette, at))
  const before = stops.findLastIndex(([v]) => v < at)
  const holder = stops[before]
  // A stop with a second color blends toward it until the next stop. The new stop cuts
  // that stretch in two: the first half now ends in the color here, and the second half
  // goes on to the old second color.
  const split = holder?.[2] !== undefined && !palette.stepped
  const added: Stop[] = split ? [[holder[0], holder[1], color], [at, color, holder[2]!]] : [...(holder ? [holder] : []), [at, color]]
  return { ...palette, stops: [...stops.slice(0, Math.max(before, 0)), ...added, ...stops.slice(before + 1)] }
}

/** A palette needs two stops at two different values, and a palette of kinds needs every kind. */
export function withoutStop(palette: Palette, index: number): Palette {
  if (palette.kinds || palette.stops.length <= 2 || !palette.stops[index]) return palette
  const stops = palette.stops.filter((_, i) => i !== index)
  return stops[0]![0] === stops.at(-1)![0] ? palette : { ...palette, stops }
}

export function withStepped(palette: Palette, stepped: boolean): Palette {
  const { stepped: _was, ...rest } = palette
  return palette.kinds ? palette : stepped ? { ...rest, stepped: true } : rest
}

/** `value` left out: every value is drawn. */
export function withHideBelow(palette: Palette, value?: number): Palette {
  const { hideBelow: _was, ...rest } = palette
  return value !== undefined && Number.isFinite(value) ? { ...rest, hideBelow: value + 0 } : rest // Never -0.
}

/** `hex` left out: the usual color again. */
export function withFolded(palette: Palette, hex?: string): Palette {
  const { folded: _was, ...rest } = palette
  return hex ? { ...rest, folded: hex } : rest
}

// Reading what was saved. Everything in the file is treated as untrusted.

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/
const SOLID = /^#[0-9a-f]{6}$/
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
/** In the one spelling that is kept: small letters. Null when it is not a color. */
export function cleanHex(v: unknown, solid = false): string | null {
  const hex = typeof v === 'string' ? v.toLowerCase() : ''
  return (solid ? SOLID : HEX).test(hex) ? hex : null
}

/** The palette in `raw` if it is one that this slot can show, or null. */
export function cleanPalette(raw: unknown, slot: Slot): Palette | null {
  const usual = defaultOf(slot)
  if (!isObject(raw) || !Array.isArray(raw['stops']) || raw['stops'].length > MAX_STOPS) return null
  const stops: Stop[] = []
  for (const s of Array.from(raw['stops'] as unknown[])) {
    if (!Array.isArray(s) || s.length < 2 || s.length > 3) return null
    const [value, color, end] = [s[0], cleanHex(s[1]), s[2] === undefined || s[2] === null ? undefined : cleanHex(s[2])]
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e6 || !color || end === null) return null
    if (stops.length > 0 && value < stops.at(-1)![0]) return null
    stops.push(end === undefined ? [value, color] : [value, color, end])
  }
  if (usual.kinds) {
    // Every kind has to have a color, and there are no others.
    const colors = new Map(stops.map(([v, c]) => [v, c]))
    return { unit: usual.unit, kinds: true, stops: usual.stops.map(([v, c]) => [v, parseColor(colors.get(v) ?? c)[3] === 255 ? (colors.get(v) ?? c) : c]) }
  }
  if (stops.length < 2 || stops[0]![0] === stops.at(-1)![0]) return null
  const palette: Palette = { unit: usual.unit, stops }
  const hide = raw['hideBelow']
  if (typeof hide === 'number' && Number.isFinite(hide) && Math.abs(hide) <= 1e6) palette.hideBelow = hide
  if (raw['stepped'] === true) palette.stepped = true
  const folded = cleanHex(raw['folded'], true)
  if (folded) palette.folded = folded
  return palette
}

/** What was saved, with anything missing or damaged left out. Never throws. */
export function cleanColors(raw: unknown): ColorSettings {
  if (!isObject(raw)) return FIRST_COLORS
  const saved: SavedPalette[] = []
  for (const entry of Array.isArray(raw['saved']) ? Array.from(raw['saved'] as unknown[]).slice(0, MAX_SAVED) : []) {
    if (!isObject(entry) || typeof entry['id'] !== 'string' || !/^saved-[1-9]\d{0,8}$/.test(entry['id']) || typeof entry['name'] !== 'string' || !isSlot(entry['slot'])) continue
    const palette = cleanPalette(entry['palette'], entry['slot'])
    if (!palette || saved.some((s) => s.id === entry['id'])) continue
    saved.push({ id: entry['id'], name: cleanName(entry['name'], 'My colors'), slot: entry['slot'], palette })
  }
  const slots: ColorSettings['slots'] = {}
  for (const [slot, choice] of Object.entries(isObject(raw['slots']) ? raw['slots'] : {})) {
    if (!isSlot(slot) || !isObject(choice)) continue
    const known = BUILT_IN[slot].some((b) => b.id === choice['from']) || saved.some((s) => s.id === choice['from'] && s.slot === slot)
    const edited = choice['edited'] === undefined ? null : cleanPalette(choice['edited'], slot)
    const from = known ? (choice['from'] as string) : DEFAULT_ID
    if (from !== DEFAULT_ID || edited) slots[slot] = edited ? { from, edited } : { from }
  }
  const warnings: ColorSettings['warnings'] = {}
  for (const { kind } of ALERT_KINDS) {
    const color = cleanHex((isObject(raw['warnings']) ? raw['warnings'] : {})[kind], true)
    if (color && color !== usualWarningColor(kind)) warnings[kind] = color
  }
  const opacity = raw['opacity']
  return { slots, saved, warnings, opacity: typeof opacity === 'number' && opacity >= MIN_OPACITY && opacity <= 1 ? opacity : 1 }
}
