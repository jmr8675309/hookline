import { BUILT_IN } from './built-in-palettes'
import { MAX_NAME, MAX_STOPS, cleanPalette, toHex } from './color-settings'
import { FOLDED, parseColor, type Palette, type Rgba, type Stop } from './colors'
import { SLOTS, nativeTicks, slotInfo, tidy, type Slot, type SlotInfo, type Unit } from './palettes'

/**
 * Color table files (.pal): the plain text format of the Gibson Ridge programs, which
 * RadarScope reads too. Each rule below names the document it comes from. Where the
 * documents say nothing, the rule is Hookline's own choice and is marked as such.
 *
 * [GR]  Gibson Ridge, "Color Table File Specification",
 *       https://www.grlevelx.com/manuals/color_tables/files_color_table.htm
 * [GR3] Gibson Ridge, guide to version 3 color tables,
 *       https://www.grlevelx.com/downloads/ColorTables_300.pdf
 * [RS]  RadarScope, "Color Palette Reference - Technical Guide",
 *       https://radarscope.zendesk.com/hc/en-us/articles/11683929347602-Color-Palette-Reference-Technical-Guide
 *
 * A file is one statement per line: a keyword, a colon, then its arguments. A semicolon
 * starts a comment that runs to the end of the line. Statements come in any order, and the
 * colors are sorted by value [GR].
 */

/** Hookline's own limit. A color table is a few thousand characters. */
export const MAX_PAL_BYTES = 200_000

/** Whether a slot's colors can be read from and written to a file. Palettes of kinds cannot: a color table blends amounts. */
export const canUsePal = (slot: Slot): boolean => slotInfo(slot).pal.length > 0 && !slotInfo(slot).kinds

export interface PalRead {
  palette: Palette
  /** Short sentences for the user about what was assumed. */
  notes: string[]
  /** The name that Hookline wrote into the file, when the file is one of its own. Never a guess. */
  name?: string
}

/** Why a file was not read, in words for the user. */
class Refusal extends Error {}
function refuse(message: string): never {
  throw new Refusal(message)
}

// Hookline's own rule: [GR] says "number" and no more. Only plain decimals are read, so
// that a slip of the keyboard is never taken for a value. ".5" and "5." are plain enough,
// and files written by hand have them. The pattern has one way to match any text, so that
// a long run of digits takes no longer to refuse than to read.
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/
/** Hookline's own limit. No value of any product needs more characters, and nothing longer is looked at. */
const LONGEST_ENTRY = 40
// Colors are whole numbers from 0 to 255, and so is alpha, from clear to solid [GR].
const WHOLE = /^\d{1,3}$/
/** The largest value that a palette may hold, see cleanPalette. */
const LARGEST = 1e6
/** Enough decimals for any product, and few enough to take away the dust that converting units leaves. */
const DECIMALS = 9

/** A piece of the file inside a sentence, cut short so that the sentence stays one. */
const quoted = (text: string) => `"${text.length > LONGEST_ENTRY ? `${text.slice(0, LONGEST_ENTRY)}...` : text}"`

function numberOn(line: number, text: string): number {
  if (text.length > LONGEST_ENTRY) refuse(`Line ${line}: ${quoted(text)} is too long to be a number.`)
  if (!NUMBER.test(text)) refuse(`Line ${line}: ${quoted(text)} is not a number.`)
  return Number(text)
}

function channelOn(line: number, text: string): number {
  if (text.length > LONGEST_ENTRY || !WHOLE.test(text) || Number(text) > 255) refuse(`Line ${line}: ${quoted(text)} is not a color number. Colors are whole numbers from 0 to 255.`)
  return Number(text)
}

/** Three or four numbers as a color. It gets its alpha only when that is below 255. */
function colorOn(line: number, parts: readonly string[]): string {
  const [r, g, b, a] = parts.map((p) => channelOn(line, p))
  return toHex([r!, g!, b!, a ?? 255])
}

/**
 * The color statements of [GR], spelled as they are there. A second group of colors is
 * what the blend reaches at the next entry's value, where that entry starts anew with its
 * own color. A solid color is flat up to the next entry, "equivalent to" the same color
 * twice. The forms that end in 4 carry alpha.
 */
interface Form { name: string; group: 3 | 4; solid: boolean; second: boolean }
const FORMS: Record<string, Form> = {
  COLOR: { name: 'Color', group: 3, solid: false, second: true },
  COLOR4: { name: 'Color4', group: 4, solid: false, second: true },
  SOLIDCOLOR: { name: 'SolidColor', group: 3, solid: true, second: false },
  // [GR] lists a second group here too, and says that the band is flat all the same.
  SOLIDCOLOR4: { name: 'SolidColor4', group: 4, solid: true, second: true },
}
const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']

/** Statements with one meaning for the whole file. Hookline's own rule: a second one is refused, since it cannot be told which of the two was meant. */
const ONCE: Record<string, { name: string; needs: string; count: number }> = {
  PRODUCT: { name: 'Product', needs: 'one product code, such as BR', count: 1 },
  SCALE: { name: 'Scale', needs: 'one number', count: 1 },
  OFFSET: { name: 'Offset', needs: 'one number', count: 1 },
  STEP: { name: 'Step', needs: 'one number', count: 1 },
  RF: { name: 'RF', needs: 'three color numbers', count: 3 },
}
/** Seen in files, though [GR] does not list them. They change only how a legend is written. */
const IGNORED = ['ND', 'DECIMALS', 'LABEL']
/** [RS]: a color line may end in one of these, for a palette that tells kinds of precipitation apart. Hookline has no such palettes. */
const MASKS = ['RAIN', 'MIX', 'SNOW', 'TOPPED']
/** [RS]: this unit marks an "indexed" palette, numbered by raw picture values from 0 to 255. */
const INDEXED = '???'
/** [GR3]: version 3 files hold "ColorTable { ... }" blocks with "Category = ..." and "Color[...] = ..." lines. */
const VERSION_3 = /^[ \t]*(colortable\b(?![ \t]*:)|category[ \t]*=|color[ \t]*\[)/im
/** Written by writePal, so that a file of Hookline's own comes back as it was. The value is in the unit that palettes hold. */
const LOWEST = /^; hookline lowest=(none|[+-]?\d+(?:\.\d+)?)$/
/** The second line of every file that writePal writes. The line above it holds the palette's name. */
const WRITTEN = '; Color table written by Hookline.'
/** Line ends of Windows, of the Mac before OS X, and of everything else. */
const LINE_END = /\r\n|\r|\n/
/** A name on one line: no control characters, and single spaces. */
const onOneLine = (name: string) => name.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()

interface Entry { line: number; written: string; value: number; color: string; end?: string; solid: boolean }
interface Given<T> { line: number; value: T }
interface Statements {
  product?: Given<string>
  units?: Given<string>
  scale?: Given<number>
  offset?: Given<number>
  folded?: Given<string>
  /** From Hookline's own comment: a value, or null for "none". */
  lowest?: number | null
  /** The palette's name, from the first line of a file that Hookline wrote. */
  name?: string
  entries: Entry[]
  notes: string[]
}

const count = (line: number, name: string, needs: string, has: number): never =>
  refuse(`Line ${line}: ${name} needs ${needs}. This line has ${has === 0 ? 'nothing' : `${has} ${has === 1 ? 'entry' : 'entries'}`} after the colon.`)

function entryOn(line: number, form: Form, args: readonly string[], notes: string[]): Entry {
  const mask = args.at(-1)?.toUpperCase()
  if (mask !== undefined && MASKS.includes(mask)) {
    refuse(`Line ${line}: this line ends in the word ${quoted(args.at(-1)!)}, which marks a color table that tells kinds of precipitation apart. Hookline cannot use that kind.`)
  }
  const { group } = form
  if (args.length !== 1 + group && !(form.second && args.length === 1 + 2 * group)) {
    count(line, form.name, `a value and ${WORDS[group]}${form.second ? ` or ${WORDS[2 * group]}` : ''} color numbers`, args.length)
  }
  const value = numberOn(line, args[0]!)
  const color = colorOn(line, args.slice(1, 1 + group))
  const second = args.length > 1 + group ? colorOn(line, args.slice(1 + group)) : undefined
  // Said for the first such line only, so that a long file does not make a long list.
  if (form.solid && second !== undefined && second !== color && notes.length === 0) notes.push(`Line ${line}: the second color was not used, because ${form.name} is one flat color.`)
  return { line, written: args[0]!, value, color, solid: form.solid, ...(form.solid || second === undefined ? {} : { end: second }) }
}

/** Every statement of a file, checked one by one. What they mean together is settled later. */
function statementsOf(text: string): Statements {
  const found: Statements = { entries: [], notes: [] }
  const seen = new Map<string, number>()
  const once = (name: string, line: number) => {
    const before = seen.get(name)
    if (before !== undefined) refuse(`Line ${line}: ${name} is already on line ${before}. It can be there only once.`)
    seen.set(name, line)
  }
  const lines = text.split(LINE_END)
  // Only a file of Hookline's own says what its palette is called. A first comment in any other file can be anything.
  if (lines[1]?.trimEnd() === WRITTEN && lines[0]!.startsWith('; ')) {
    const name = onOneLine(lines[0]!.slice(2)).slice(0, MAX_NAME).trim()
    if (name) found.name = name
  }
  lines.forEach((raw, i) => {
    const line = i + 1
    const own = LOWEST.exec(raw.trimEnd())
    // The last one counts: writePal puts a name, which can be any text, in a comment above its own.
    if (own && (own[1] === 'none' || Math.abs(Number(own[1])) <= LARGEST)) found.lowest = own[1] === 'none' ? null : Number(own[1])
    const statement = raw.split(';')[0]!.trim()
    if (!statement) return
    const colon = statement.indexOf(':')
    if (colon < 1) refuse(`Line ${line}: Hookline cannot read ${quoted(statement)}. A line needs a name, a colon and then its numbers, such as "Color: 20 60 120 200".`)
    const written = statement.slice(0, colon).trim()
    // Hookline's own rule: [GR] does not say whether capitals matter in keywords, so they do not.
    const keyword = written.toUpperCase()
    const args = statement.slice(colon + 1).split(/\s+/).filter(Boolean)
    const form = FORMS[keyword]
    const single = ONCE[keyword]
    if (form) found.entries.push(entryOn(line, form, args, found.notes))
    else if (keyword === 'UNITS') {
      // Only a label in the Gibson Ridge programs [GR], so an empty one is no mistake.
      once('Units', line)
      if (args.join(' ').toUpperCase() === INDEXED) {
        refuse(`Line ${line}: this color table is numbered by raw picture values from 0 to 255 ("Units: ${INDEXED}"), not by measured values. Hookline cannot use that kind.`)
      }
      if (args.length > 0) found.units = { line, value: args.join(' ') }
    } else if (single) {
      once(single.name, line)
      if (args.length !== single.count) count(line, single.name, single.needs, args.length)
      if (keyword === 'PRODUCT') found.product = { line, value: args[0]! }
      else if (keyword === 'RF') found.folded = { line, value: colorOn(line, args) }
      else {
        const value = numberOn(line, args[0]!)
        if (keyword === 'SCALE') found.scale = { line, value }
        if (keyword === 'OFFSET') found.offset = { line, value }
      }
    } else if (!IGNORED.includes(keyword)) {
      // Hookline's own rule: an unknown keyword is refused, so that a misspelled "Color" is never left out without a word.
      refuse(`Line ${line}: Hookline does not know ${quoted(written)}. Check the spelling, or take the line out.`)
    }
  })
  return found
}

/** A name in the middle of a sentence. */
const inSentence = (name: string) => (/^[A-Z][a-z]/.test(name) ? name[0]!.toLowerCase() + name.slice(1) : name)
/** A unit in a sentence, as a word: its short sign can pass for one ("in"). Correlation has none. */
const called = (unit: Unit) => (unit.name ? unit.word : 'plain numbers with no unit')
/**
 * A sentence about numbers in a unit. The unit goes in front, as in "In inches, ...". Right
 * after a number its word would have to change with the number: "1 inch", "70 thousand
 * feet". Without a unit the sentence stands alone.
 */
const inUnit = (unit: Unit, sentence: string) => (unit.name ? `In ${unit.word}, ${sentence}` : sentence[0]!.toUpperCase() + sentence.slice(1))
/** "a", "a or b", "a, b or c". */
const oneOf = (all: readonly string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`)
/** How a file names each of some units, as lines to put into it. */
const unitLines = (units: readonly Unit[]) => oneOf(units.map((u) => `"Units: ${u.pal[0]}"`))

/** Refuses a file that says it is for another kind of picture. */
function checkProduct(found: Statements, info: SlotInfo, notes: string[]): void {
  const mine = inSentence(info.name)
  if (!found.product) {
    notes.push(`The file does not say which kind of picture it is for. It was read as ${mine}.`)
    return
  }
  // [GR]: the product code of the file, such as BR or BV. Hookline's own rule: capitals do not matter.
  const code = found.product.value.toUpperCase()
  if (info.pal.includes(code)) return
  const other = SLOTS.find((s) => s.pal.includes(code))
  if (other) refuse(`This file is for ${inSentence(other.name)} (${code}). It cannot color ${mine}.`)
  notes.push(`Hookline does not know the product ${quoted(found.product.value)}. The file was read as ${mine}.`)
}

/** How the values of a file were taken. */
interface Reading {
  toNative(value: number): number
  /** The unit that the numbers were taken to be in. Left out when Scale and Offset decided. */
  unit?: Unit
  /** "Scale line" and the like, when those decided. */
  lines?: string
}

/**
 * How a value of the file becomes one in the unit that palettes hold.
 *
 * Scale and Offset turn the unit that the Gibson Ridge programs hold a product in into the
 * unit of the file: file value = Scale × internal value + Offset. The formula is printed in
 * [GR3]. [GR] gives the direction, and the example Scale 1.9426 for a velocity table in
 * knots, velocity being held in metres per second. So internal = (file value - Offset) / Scale,
 * with the numbers of the file as they are, even where a more exact one is known.
 *
 * "Units" is only a label in the Gibson Ridge programs [GR], while RadarScope checks it
 * against a list [RS]. Hookline's own order: Scale and Offset count first, where it is known
 * what they convert from. Without them a unit that Hookline knows is believed, and without
 * that the values are taken to be in the internal unit.
 */
function conversionOf(found: Statements, info: SlotInfo, notes: string[]): Reading {
  const { scale, offset, units } = found
  if (scale?.value === 0) refuse(`Line ${scale.line}: Scale cannot be 0.`)
  // Hookline's own rule: a color holds from its value up to the next higher one in the file,
  // and a negative Scale would turn that around. No table that anyone uses has one.
  if (scale && scale.value < 0) refuse(`Line ${scale.line}: Scale cannot be negative.`)
  // Null: the documents do not say what the programs hold this product in, see SlotInfo.palUnit.
  const inside = info.palUnit === null ? undefined : info.units[info.palUnit ?? 0]!
  const lines = scale && offset ? 'Scale and Offset lines' : scale ? 'Scale line' : 'Offset line'
  if ((scale || offset) && inside) {
    const native = info.units[0]!
    notes.push(`The values were converted${native.name ? ` to ${native.word}` : ''} with the ${lines} of the file.`)
    return { toNative: (value) => inside.toNative((value - (offset?.value ?? 0)) / (scale?.value ?? 1)), lines }
  }
  const named = units && info.units.find((u) => u.pal.includes(units.value.toUpperCase()))
  if (named) {
    const unused = scale || offset ? ` Its ${lines} could not be used, because the documents do not say what they convert from.` : ''
    notes.push(`The values were read as ${called(named)}, as the Units line of the file says.${unused}`)
    return { toNative: named.toNative, unit: named }
  }
  if (!inside) {
    const known = unitLines(info.units.filter((u) => u.pal.length > 0))
    // A second Units line would be refused, so the advice is to change the one that is there.
    if (units) refuse(`Line ${units.line}: Hookline does not know the unit ${quoted(units.value)}. For ${inSentence(info.name)}, change that line to ${known}.`)
    refuse(`This file does not say which unit its values are in. For ${inSentence(info.name)}, add a line that says ${known}.`)
  }
  notes.push(`${units ? `Hookline does not know the unit ${quoted(units.value)}` : 'The file names no unit'}, so the values were read as ${called(inside)}.`)
  return { toNative: inside.toNative, unit: inside }
}

/**
 * Hookline's own limit: how many times as wide as the legend the values of a file may run.
 * A table of real values runs a little past the ends of the legend at most, while one in
 * another unit is off by a hundred (percent) or a thousand (feet for thousands of feet).
 */
const WIDEST = 30

/** A number in a sentence about a whole range: large ones need no decimals. */
const roughly = (value: number) => tidy(value, Math.abs(value) >= 100 ? 0 : Math.abs(value) >= 10 ? 1 : 3)

/**
 * Refuses a file whose values lie nowhere near what the product can measure. That is almost
 * always a file in another unit than the one it was read in, and taking it on would leave
 * the whole picture in one color. Hookline's own rule: none of the documents has it.
 */
function checkRange(found: Statements, info: SlotInfo, reading: Reading, low: number, high: number): void {
  const ticks = nativeTicks(info)
  if (ticks.length < 2) return
  const [from, to] = [ticks[0]!, ticks.at(-1)!]
  if (high >= from && low <= to && high - low <= WIDEST * (to - from)) return
  const legend = info.units[info.shown]!
  const range = (a: number, b: number) => `${roughly(legend.fromNative(a))} to ${roughly(legend.fromNative(b))}`
  // The numbers of the sentence are those of the file only when it was read in the legend's unit. Otherwise it says first how they came about.
  const how = reading.lines ? `The values were converted with the ${reading.lines} of the file. ` : reading.unit && reading.unit !== legend ? `The values were read as ${called(reading.unit)}. ` : ''
  const others = info.units.filter((u) => u !== reading.unit && u.pal.length > 0)
  const cause = reading.lines
    ? ` Check the ${reading.lines}.`
    : others.length === 0
      ? ''
      : ` If the file is in ${others.length === 1 ? called(others[0]!) : 'another unit'}, ${found.units ? 'change its Units line to' : 'add the line'} ${unitLines(others)}.`
  const runs = inUnit(legend, `${how ? 'they' : 'these values'} run from ${range(low, high)}, but the legend for ${inSentence(info.name)} runs from ${range(from, to)}.`)
  refuse(`${how}${runs}${cause}`)
}

const rounded = (value: number) => Number(value.toFixed(DECIMALS)) + 0 // Never -0.

const samePalette = (a: Palette, b: Palette) =>
  a.unit === b.unit && a.hideBelow === b.hideBelow && a.stepped === b.stepped && a.folded === b.folded && a.kinds === b.kinds &&
  a.stops.length === b.stops.length && a.stops.every((s, i) => s[0] === b.stops[i]![0] && s[1] === b.stops[i]![1] && s[2] === b.stops[i]![2])

function read(given: string, slot: Slot): PalRead {
  const info = slotInfo(slot)
  if (!canUsePal(slot)) refuse(`There are no color table files for ${inSentence(info.name)}.`)
  if (given.length > MAX_PAL_BYTES) refuse('This file is too large to be a color table.')
  if (given.includes('\0')) refuse('This is not a text file, so it cannot be a color table.')
  // Some programs put a byte-order mark before the first letter.
  const text = given.replace(/^\uFEFF/, '')
  if (VERSION_3.test(text)) refuse('This is a version 3 color table (.pal3), which is written in another way. Hookline reads only the older .pal files.')

  const found = statementsOf(text)
  const { entries } = found
  if (entries.length === 0) refuse('This file has no colors in it.')
  if (entries.length === 1) refuse('This file has only one color. A color table needs at least two.')
  if (entries.length > MAX_STOPS) refuse(`This file has ${entries.length} colors. Hookline can use up to ${MAX_STOPS}.`)

  const notes: string[] = []
  checkProduct(found, info, notes)
  const reading = conversionOf(found, info, notes)
  const { toNative } = reading
  notes.push(...found.notes)

  const placed = entries.map((e) => ({ ...e, native: rounded(toNative(e.value)) })).sort((a, b) => a.native - b.native || a.line - b.line)
  placed.forEach((e, i) => {
    if (!(Math.abs(e.native) <= LARGEST)) refuse(`Line ${e.line}: the value ${quoted(e.written)} is too large for Hookline.`)
    const twin = placed[i + 1]
    // Hookline's own rule: [GR] has the second group of colors for a sharp break, so two entries at one value are a mistake.
    if (twin && twin.native === e.native) refuse(`Lines ${e.line} and ${twin.line} both give a color for ${quoted(e.written)}. Each value can have only one line.`)
  })

  const usual = BUILT_IN[slot][0]!.palette
  // Hookline's own reading: a file of nothing but solid colors is a stepped palette.
  const stepped = placed.every((e) => e.solid)
  const stops = placed.map((e): Stop => (stepped ? [e.native, e.color] : e.solid ? [e.native, e.color, e.color] : e.end === undefined ? [e.native, e.color] : [e.native, e.color, e.end]))
  const [low, high] = [stops[0]![0], stops.at(-1)![0]]
  // A file with Hookline's own comment has its unit from Hookline, so there is nothing to mistake, and every palette that was written has to come back.
  if (found.lowest === undefined) checkRange(found, info, reading, low, high)

  // What is drawn past the two ends of a color table is in none of the documents. Hookline's
  // own rule: the top color goes on upward. Downward, a product that hides its lowest values
  // in Hookline's own colors hides everything below the file's lowest value, and any other
  // keeps the lowest color, so that velocity never vanishes.
  const hideBelow = found.lowest === undefined ? (usual.hideBelow === undefined ? undefined : low) : (found.lowest ?? undefined)
  const palette: Palette = { unit: usual.unit, stops }
  if (hideBelow !== undefined) palette.hideBelow = hideBelow
  if (stepped) palette.stepped = true
  // [GR]: RF is the color of range-folded gates, and is ignored where there are none.
  if (found.folded && info.folds && found.folded.value !== FOLDED) palette.folded = found.folded.value
  if (found.folded && !info.folds) notes.push(`The color for range-folded data (RF) was not used: ${inSentence(info.name)} has none.`)

  const legend = info.units[info.shown]!
  const shown = (value: number) => tidy(legend.fromNative(value))
  const below = hideBelow === undefined ? `the lowest color continues below ${shown(low)}` : `nothing is drawn below ${shown(hideBelow)}`
  notes.push(inUnit(legend, `${below}, and the top color continues above ${shown(high)}.`))

  const clean = cleanPalette(palette, slot)
  if (!clean || !samePalette(clean, palette)) refuse('Hookline could not use the colors in this file.')
  return found.name === undefined ? { palette, notes } : { palette, notes, name: found.name }
}

/**
 * The palette in a color table file, for one slot. Never throws for anything a file can
 * hold: what cannot be read comes back as one sentence for the user.
 */
export function readPal(text: string, slot: Slot): PalRead | { error: string } {
  try {
    return read(text, slot)
  } catch (e) {
    if (e instanceof Refusal) return { error: e.message }
    throw e
  }
}

/** A number as short as it can be, and never with an exponent, which readPal would refuse. */
function plain(value: number, digits = DECIMALS): string {
  const text = tidy(value, digits)
  return text.includes('e') ? value.toFixed(digits).replace(/\.?0+$/, '') : text
}
/** Every digit of a number, so that nothing is lost in converting back. */
const exact = (value: number) => (String(value).includes('e') ? value.toFixed(30).replace(/\.?0+$/, '') : String(value))

/**
 * Two stops at one value are a sharp break, and of the two the later one counts (see
 * rgbaAt). A file says the same with a second color on the line before, see FORMS.
 *
 * At the lowest value there is no line before, and the first of the two is the color of
 * everything below (see rgbaAt). Hookline's own way to keep it: a flat line of that color a
 * hair below the value. The hair is a millionth of the palette's whole range, or the
 * smallest step that still reads back as another value, whichever is larger.
 */
function withoutTwins(stops: readonly Stop[]): Stop[] {
  const hair = Math.max((stops.at(-1)![0] - stops[0]![0]) * 1e-6, 10 ** (1 - DECIMALS))
  const kept: Stop[] = []
  for (const stop of stops) {
    const last = kept.at(-1)
    if (!last || plain(last[0]) !== plain(stop[0])) {
      kept.push(stop)
      continue
    }
    const before = kept.at(-2)
    if (!before) kept.unshift([last[0] - hair, last[1], last[1]])
    else if (before[2] === undefined) kept[kept.length - 2] = [before[0], before[1], last[1]]
    kept[kept.length - 1] = stop
  }
  return kept
}

/**
 * A round distance between the labels of a legend: the smallest of 1, 2 or 5 times a power
 * of ten that puts no more than ten of them on a range, which is never fewer than four.
 * Hookline's own choice. Zero for a range that has no width.
 */
function roundStep(range: number): number {
  if (!(range > 0)) return 0
  const power = 10 ** Math.floor(Math.log10(range / 10))
  return [1, 2, 5, 10].map((times) => times * power).find((step) => range / step <= 10) ?? 10 * power
}

function colorLine([value, hex, end]: Stop, stepped: boolean): string {
  const first = parseColor(hex)
  const flat = stepped || end?.toLowerCase() === hex.toLowerCase()
  const second = flat || end === undefined ? undefined : parseColor(end)
  // The forms with alpha only where a color lets the map show through, since not every program reads them.
  const four = first[3] < 255 || (second !== undefined && second[3] < 255)
  const group = (color: Rgba) => (four ? color : color.slice(0, 3)).join(' ')
  return `${flat ? 'SolidColor' : 'Color'}${four ? '4' : ''}: ${plain(value)} ${group(first)}${second ? ` ${group(second)}` : ''}`
}

/**
 * A palette as a color table file, with the keywords spelled as in [GR]. The values are in
 * the unit that palettes hold. Throws for a slot that has no such files, see canUsePal.
 */
export function writePal(palette: Palette, slot: Slot, name: string): string {
  if (!canUsePal(slot) || palette.kinds) throw new Error(`No color table files for ${slot}`)
  const info = slotInfo(slot)
  const native = info.units[0]!
  const title = onOneLine(name) || info.name
  const lines = [`; ${title}`, WRITTEN, `; hookline lowest=${palette.hideBelow === undefined ? 'none' : plain(palette.hideBelow)}`, '']
  lines.push(`Product: ${info.pal[0]}`)
  if (native.pal[0]) lines.push(`Units: ${native.pal[0]}`)
  const inside = info.palUnit === null ? undefined : info.units[info.palUnit ?? 0]!
  if (inside && inside !== native) {
    // File value = Scale × internal value + Offset [GR3], so these are what one and zero of the internal unit come to.
    const offset = inside.toNative(0)
    lines.push(`Scale: ${exact(inside.toNative(1) - offset)}`)
    if (offset !== 0) lines.push(`Offset: ${exact(offset)}`)
  }
  // [GR]: the distance between the values that a legend writes out, counted from the lowest one.
  const step = plain(roundStep(palette.stops.at(-1)![0] - palette.stops[0]![0]))
  if (Number(step) > 0) lines.push(`Step: ${step}`)
  if (info.folds) lines.push(`RF: ${parseColor(palette.folded ?? FOLDED).slice(0, 3).join(' ')}`)
  lines.push('')
  for (const stop of withoutTwins(palette.stops)) lines.push(colorLine(stop, palette.stepped === true))
  return `${lines.join('\n')}\n`
}
