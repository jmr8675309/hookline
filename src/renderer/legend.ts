import { FOLDED, PALETTES, rgbaAt, type Palette, type Rgba } from '../core/colors'
import { nativeTicks, shareOf, SLOT_OF, slotIn, slotInfo, tidy, valueAtShare, type Slot, type SlotInfo } from '../core/palettes'
import { RANGE_FOLDED, type Product } from '../core/types'
import type { Picture } from '../shared/api'
import { make } from './dom'

const css = ([r, g, b, a]: Rgba) => `rgb(${r} ${g} ${b} / ${a / 255})`

/** The different codes of each picture that was looked through, lowest first. Codes 0 and 1 are not values. */
const codesOf = new WeakMap<object, Uint16Array>()

/** Looks through a picture once. Its colors can change many times a second, and its codes never do. */
function codesIn(data: { raw: Uint16Array }): Uint16Array {
  let codes = codesOf.get(data)
  if (codes) return codes
  const { raw } = data
  const seen = new Uint8Array(65536)
  // A plain loop: over a million codes it is about ten times as fast as for-of.
  for (let i = 0; i < raw.length; i++) seen[raw[i]!] = 1
  const found: number[] = []
  for (let code = 2; code < seen.length; code++) if (seen[code]) found.push(code)
  codes = Uint16Array.from(found)
  codesOf.set(data, codes)
  return codes
}

/** The kinds that a picture holds, strongest color last, as in the palette. */
export function kindsIn(picture: Picture, product: Product, palette: Palette = PALETTES[product]): number[] {
  const data = 'grid' in picture ? picture.grid : picture.sweep
  const { scale, offset } = data
  const known = palette.stops.map(([v]) => v)
  const found = new Set<number>()
  for (const code of codesIn(data)) {
    const value = Math.round((code - offset) / scale)
    found.add(known.includes(value) ? value : known.at(-1)!)
  }
  return known.filter((v) => found.has(v))
}

// What the bar shows. None of this needs a window, so tests can call it.

/** Neighbouring labels are at least this far apart, in pixels. */
const GAP = 6

export interface LegendLabel {
  /** Where along the bar it belongs, from 0 to 1. It is centred there. */
  share: number
  text: string
  /** Centred it would stick out, so it lies against this end of the bar instead. */
  edge?: 'start' | 'end'
  /** On the second line, where one line has no room for every name. */
  row?: 2
}

/**
 * The color of the bar at a share of its width, from 0 to 1. It comes from the same function
 * as the colors on the map. Null where the map draws nothing, so the bar stays clear there.
 */
export function legendColorAt(palette: Palette, ticks: readonly number[], share: number): Rgba | null {
  const value = valueAtShare(ticks, share)
  return palette.hideBelow !== undefined && value < palette.hideBelow ? null : rgbaAt(palette, value)
}

/**
 * Where the data can go past the ends of the bar. A value out there is drawn in the color of the
 * palette's end (see `rgbaAt`), so the bar must not look as if the data ended there.
 *
 * What the radar measures comes with its own scale and offset in each file (message 31, read in
 * level2/messages.ts). The numbers here are not from the NWS document for those files (2620002),
 * which we could not open. They were read with Hookline's own decoder from three Level 2 files of
 * the radar KVAX of 25 December 2026 (04:58, 08:28 and 12:03 UTC, build "V06" in their names):
 * Velocity has codes of 8 bits and is (code - 129) / 2, so it reaches 63 m/s either way, and
 * Hookline's own velocity goes further once wrapped values are put right. The bar ends at 135 mph,
 * which is 60 m/s. Spectrum width has the same codes, and its bar ends at 60 mph, 27 m/s.
 * Differential reflectivity has codes of 16 bits and is (code - 418) / 32. Its codes ran from 2 to
 * 1058 in every one of those files: from -13 dB to 20, where the bar shows -4 to 8. Correlation,
 * at (code + 60.5) / 300 with 8 bits, ends at 1.052, and phase, at (code - 2) / 2.8361 with codes
 * up to 1022, at 359.6 degrees: both stay inside their bars. Not confirmed: whether other radars
 * or older files use other scales. The marks do not look at the file, so a file whose differential
 * reflectivity ended under 8 dB would still show "8+".
 *
 * The radar's own products are as level3/digital.ts decodes them, which names its documents. We
 * did not open those again for this list, nor check these against a real file: specific phase is
 * (code - 43) / 20 up to code 243 in that decoder's test, so from just under -2 to 10 degrees per
 * km. The highest level of VIL means "80 or more". Rain totals and rain rates can be far higher
 * than 12 in their files. How high a radar's rain rate really goes we could not confirm. Echo
 * tops above 70,000 ft are not sent as a value at all, so nothing lies past that end.
 *
 * Hail size and rotation tracks from MRMS have no upper limit in their files. Hookline's own
 * shear is kept up to 0.1 per second either way (products/derive.ts).
 */
const PAST: Partial<Record<Slot, { below?: true; above?: true }>> = {
  velocity: { below: true, above: true }, width: { above: true }, zdr: { below: true, above: true }, kdp: { below: true, above: true },
  shear: { below: true, above: true }, rotation: { above: true }, vil: { above: true }, rate: { above: true }, rain: { above: true }, hail: { above: true },
}

/** The ends of a bar that values can lie beyond, with the color of that end. */
export interface OpenEnds { below: boolean; above: boolean }

/**
 * `palette`: the one on the map. Nothing under its lowest value shown is drawn (`buildLookup` in
 * colors.ts). When that value is the bar's first one or higher, nothing lies past the low end.
 */
export function openEnds(info: SlotInfo, palette?: Palette): OpenEnds {
  const past = PAST[info.slot]
  const hidden = palette?.hideBelow !== undefined && palette.hideBelow >= (nativeTicks(info)[0] ?? -Infinity)
  return { below: past?.below === true && !hidden, above: past?.above === true }
}

/** A value of the palette in the unit of the bar, short enough for a sentence. */
const shownValue = (info: SlotInfo, native: number) => `${tidy(Number(info.units[info.shown]!.fromNative(native).toPrecision(3)))} ${info.units[info.shown]!.name}`.trim()

/**
 * Says in words what the marks at the ends of a bar mean: past the palette's last color on
 * that side, everything is drawn in that one color. Empty for a bar without such an end, and for one
 * that names steps, whose last name already covers everything beyond.
 *
 * The one color on the low side goes down only as far as the palette draws at all. With a lowest
 * value shown under the palette's first color, the sentence names it and says that nothing is drawn
 * below. With one at that first color or higher, nothing is drawn on that side and it says nothing.
 */
export function legendNote(info: SlotInfo, simple: boolean, palette: Palette): string {
  if (namesSteps(info, simple) || palette.kinds || palette.stops.length === 0) return ''
  const [first, last, hide] = [palette.stops[0]![0], palette.stops.at(-1)![0], palette.hideBelow]
  const [low, high, least] = [shownValue(info, first), shownValue(info, Math.max(last, hide ?? last)), hide === undefined ? '' : shownValue(info, hide)]
  const below = PAST[info.slot]?.below === true && (hide === undefined || (hide < first && least !== low))
  const above = PAST[info.slot]?.above === true
  const under = least ? `from ${least} to ${low}` : `below ${low}`
  const nothing = least ? ` Nothing below ${least} is drawn.` : ''
  if (below && above) return `Everything above ${high} is drawn in the same color, and so is everything ${under}.${nothing}`
  if (above) return `Everything above ${high} is drawn in the same color.`
  return below ? `Everything ${under} is drawn in the same color.${nothing}` : ''
}

/** The simple view names the steps of a slot where the cursor reading uses those very names. */
const namesSteps = (info: SlotInfo, simple: boolean): boolean => simple && info.named === true && info.steps !== undefined

/** The stretch of the bar that each named step takes, as shares. Steps that lie outside the bar are left out. */
function stretches(info: SlotInfo): { from: number; to: number; text: string }[] {
  const ticks = nativeTicks(info)
  const steps = info.steps ?? []
  return steps.map((s, i) => ({ from: shareOf(ticks, s.from), to: shareOf(ticks, steps[i + 1]?.from ?? Infinity), text: s.short })).filter((s) => s.to > s.from)
}

/** Where the small marks under the bar go, as shares: at every value, or between two named steps. */
export function legendMarks(info: SlotInfo, simple: boolean): number[] {
  if (namesSteps(info, simple)) return stretches(info).slice(1).map((s) => s.from)
  return info.ticks.map((_, i) => i / (info.ticks.length - 1))
}

/**
 * The labels that fit under a bar of this width, lowest first. The full view has the values
 * of the slot. The simple view has the short names of its steps where it has named ones, each
 * under the middle of its stretch.
 *
 * Labels never overlap and are never cut off. When all of them do not fit, inner ones are left
 * out evenly: every second, then every third, and so on. Names may go on two lines by turns
 * before any is left out. The first and the last stay as long as the two fit. On a bar too
 * narrow even for those, only the last is left, or nothing.
 *
 * Zero is the value that matters most on a bar that runs both ways, so where leaving out
 * evenly would drop it, the next even choice that keeps it is taken instead.
 *
 * An end that values can lie beyond says so: "135+" for that much or more, "≤-135" for that
 * much or less. Names of steps stay as they are.
 */
export function legendLabels(info: SlotInfo, simple: boolean, widthPx: number, measure: (text: string) => number, open: OpenEnds = openEnds(info)): LegendLabel[] {
  const names = namesSteps(info, simple)
  const value = (t: number, i: number) => (i === 0 && open.below ? `≤${tidy(t)}` : i === info.ticks.length - 1 && open.above ? `${tidy(t)}+` : tidy(t))
  const all = names
    ? stretches(info).map((s) => ({ share: (s.from + s.to) / 2, text: s.text }))
    : info.ticks.map((t, i) => ({ share: i / (info.ticks.length - 1), text: value(t, i) }))
  const place = ({ share, text }: { share: number; text: string }, row: number) => {
    const wide = measure(text)
    const centred = share * widthPx - wide / 2
    const edge = centred <= 0 ? 'start' : centred + wide >= widthPx ? 'end' : undefined
    const left = edge === 'start' ? 0 : edge === 'end' ? widthPx - wide : centred
    const label: LegendLabel = { share, text, ...(edge ? { edge } : {}), ...(row > 0 ? { row: 2 } : {}) }
    return { left, right: left + wide, row, label }
  }
  type Placed = ReturnType<typeof place>
  const fits = (placed: Placed[]) => placed.every((p, i) => {
    const before = placed.findLast((q, j) => j < i && q.row === p.row)
    return p.left >= 0 && p.right <= widthPx && (!before || p.left - before.right >= GAP)
  })
  const zero = names ? -1 : info.ticks.indexOf(0)
  let most: LegendLabel[] | null = null
  for (let every = 1; every < all.length; every++) {
    const kept = all.filter((_, i) => i % every === 0 || i === all.length - 1)
    for (const rows of names ? [1, 2] : [1]) {
      const placed = kept.map((label, i) => place(label, i % rows))
      if (!fits(placed)) continue
      most ??= placed.map((p) => p.label)
      if (zero < 0 || kept.includes(all[zero]!)) return placed.map((p) => p.label)
    }
  }
  if (most) return most
  const last = all.slice(-1).map((label) => place(label, 0))
  return fits(last) ? last.map((p) => p.label) : []
}

// Drawing it. Kept thin: what is drawn is decided above.

/** Of the canvas, the part under the bar that holds the marks, in CSS pixels. The rest is the bar. */
const MARK_PX = 3
/** Units that are a sign, written against the number: 360°, 100%. */
const SIGN = /^[°%]$/

interface Drawn { info: SlotInfo; palette: Palette; simple: boolean; wide: number; ratio: number }
const drawn = new WeakMap<HTMLElement, Drawn>()
let watcher: ResizeObserver | undefined

/**
 * Draws a bar again when the screen's pixels under it change: with the number of maps, the size of the window, when
 * it comes into view, and when the window goes to a screen with another pixel ratio, where its width in CSS pixels
 * stays the same (developer.mozilla.org/en-US/docs/Web/API/ResizeObserver/observe, `device-pixel-content-box`).
 */
function watch(bar: HTMLElement): void {
  watcher ??= new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const scale = target.parentElement
      const was = scale && drawn.get(scale)
      if (scale && was && target.isConnected) drawScale(scale, was.info, was.palette, was.simple)
      else {
        watcher!.unobserve(target)
        if (scale) drawn.delete(scale)
      }
    }
  })
  watcher.observe(bar, { box: 'device-pixel-content-box' })
}

function write(node: HTMLElement, text: string): void {
  if (node.textContent !== text) node.textContent = text
  node.hidden = text === ''
}

/** A bar of its own for another place than a map, built like the one on a map. Its test ids start with `name`. */
export function makeScale(name: string): HTMLElement {
  const scale = document.querySelector<HTMLTemplateElement>('#legend')!.content.querySelector('.scale')!.cloneNode(true) as HTMLElement
  for (const part of scale.querySelectorAll<HTMLElement>('[data-testid]')) part.dataset['testid'] = part.dataset['testid']!.replace('legend', name)
  return scale
}

/**
 * The colors of one slot as a bar: the words for its two ends, the bar itself, its values or
 * names, and the unit once. It draws itself again when its width changes, so callers only
 * call this when the colors or the view change. Calling it with nothing changed costs little.
 */
export function drawScale(scale: HTMLElement, info: SlotInfo, palette: Palette, simple: boolean): void {
  const part = <T extends HTMLElement = HTMLElement>(name: string) => scale.querySelector<T>(`[data-testid$="-${name}"]`)!
  const [bar, labels, unit] = [part<HTMLCanvasElement>('bar'), part('labels'), part('unit')]
  // First the texts that take room from the bar.
  write(part('low'), info.ends?.[0] ?? '')
  write(part('high'), info.ends?.[1] ?? '')
  const unitName = namesSteps(info, simple) ? '' : info.units[info.shown]!.name
  write(unit, unitName)
  unit.classList.toggle('sign', SIGN.test(unitName))
  // What the marks at its ends mean, for a pointer that rests on it. On a map, see `followPointer`.
  const note = legendNote(info, simple, palette)
  if (note) scale.title = note
  else scale.removeAttribute('title')

  const [wide, ratio] = [bar.clientWidth, devicePixelRatio]
  const was = drawn.get(scale)
  if (was && was.info === info && was.palette === palette && was.simple === simple && was.wide === wide && was.ratio === ratio) return
  drawn.set(scale, { info, palette, simple, wide, ratio })
  if (!was) watch(bar)
  if (wide === 0) return // Not in view. The watcher calls again when it is.

  // In the screen's own pixels, so that it is sharp on dense screens too.
  const [width, height] = [Math.round(wide * ratio), Math.round(bar.clientHeight * ratio)]
  Object.assign(bar, { width, height })
  const ctx = bar.getContext('2d')!
  const ticks = nativeTicks(info)
  const deep = height - Math.round(MARK_PX * ratio)
  for (let x = 0; x < width; x++) {
    const color = legendColorAt(palette, ticks, x / Math.max(1, width - 1))
    if (!color) continue
    ctx.fillStyle = css(color)
    ctx.fillRect(x, 0, 1, deep)
  }
  const style = getComputedStyle(labels)
  const thick = Math.max(1, Math.round(ratio))
  ctx.fillStyle = style.color
  for (const share of legendMarks(info, simple)) ctx.fillRect(Math.round(share * (width - thick)), deep, thick, height - deep)

  ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const fitting = legendLabels(info, simple, wide, (text) => Math.ceil(ctx.measureText(text).width), openEnds(info, palette))
  labels.dataset['rows'] = fitting.some((l) => l.row) ? '2' : '1'
  labels.replaceChildren(...fitting.map(({ share, text, edge, row }) => {
    const label = make('span', text)
    if (edge) label.dataset['edge'] = edge
    else label.style.left = `${share * 100}%`
    if (row) label.dataset['row'] = String(row)
    return label
  }))
}

// A bar on a map lets the pointer through to the map under it: a wheel, a drag or a click there is
// meant for the map. So the bar's own `title` never shows on a map. While the pointer is over
// such a bar, the map that lies under it says the bar's sentence instead.

export interface Box { left: number; top: number; right: number; bottom: number }

/** The sentence of the bar that lies at a point, or nothing. A bar that is not in view has an empty box. */
export function noteAt(x: number, y: number, bars: readonly { box: Box; note: string }[]): string {
  const under = bars.find(({ box }) => box.right > box.left && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom)
  return under?.note ?? ''
}

let following = false

/** Starts once, with the first bar on a map. `#view` holds the map, and lies over the map that the pointer is on. */
function followPointer(): void {
  const view = document.querySelector<HTMLElement>('#view')
  if (following || !view) return
  following = true
  addEventListener('pointermove', (e) => {
    // Not while a panel or a menu covers the bar.
    const onMap = e.target instanceof Node && view.contains(e.target)
    const bars = onMap ? [...document.querySelectorAll<HTMLElement>('.pane .scale[title]')].map((bar) => ({ box: bar.getBoundingClientRect(), note: bar.title })) : []
    const note = noteAt(e.clientX, e.clientY, bars)
    if (note === view.title) return
    if (note) view.title = note
    else view.removeAttribute('title')
  })
}

/** The kinds found in a picture. Looking through one takes a moment, and its colors can change many times a second. */
const kindsOf = new WeakMap<Picture, { known: string; found: number[] }>()

/**
 * The colors of the picture on screen, as they are on the map: a bar with its values, or a name for each kind.
 * `unit`: the name of the unit to show a bar in, where its slot has that unit. Left out: the one the slot leads with.
 */
export function drawLegend(legend: HTMLElement, picture: Picture | null, product: Product, palette: Palette = PALETTES[product], simple = false, unit?: string): void {
  followPointer()
  legend.hidden = picture === null
  if (!picture) return
  const part = (name: string) => legend.querySelector<HTMLElement>(`[data-testid="legend-${name}"]`)!
  const [scale, kinds, folded] = [legend.querySelector<HTMLElement>('.scale')!, part('kinds'), part('folded')]
  const usual = slotInfo(SLOT_OF[product])
  const info = unit === undefined ? usual : slotIn(usual, unit)
  const names = info.kinds
  scale.hidden = names !== undefined
  if (names) {
    const known = palette.stops.map(([v]) => v).join()
    let seen = kindsOf.get(picture)
    if (seen?.known !== known) kindsOf.set(picture, seen = { known, found: kindsIn(picture, product, palette) })
    kinds.replaceChildren(...seen.found.map((v) => {
      const item = make('li', names[v] ?? 'Unknown')
      const swatch = make('i')
      swatch.style.backgroundColor = css(rgbaAt(palette, v))
      item.prepend(swatch)
      return item
    }))
    kinds.hidden = seen.found.length === 0
  } else {
    kinds.hidden = true
    drawScale(scale, info, palette, simple)
  }
  folded.hidden = 'grid' in picture || !picture.sweep.raw.includes(RANGE_FOLDED)
  folded.querySelector('i')!.style.backgroundColor = palette.folded ?? FOLDED
  legend.hidden = names !== undefined && kinds.hidden && folded.hidden
}
