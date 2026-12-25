import { isAvailable } from '../core/products/available'
import type { Product } from '../core/types'
import type { ScanInfo, TiltInfo } from '../shared/api'

export interface WantedTilt { elevationDeg: number; far: boolean }

/** A little apart, so that a near and a far sweep of the same angle can be told apart, and no more. */
const OTHER_REACH_DEG = 0.01
/** Where the simple view looks, besides the lowest tilt. */
const [MIDDLE_DEG, HIGH_DEG] = [2.4, 6]

export const canShow = (scan: ScanInfo, tilt: TiltInfo, products: readonly Product[]): boolean => products.some((p) => isAvailable(p, scan.site, tilt))

/** The tilt nearest to the wanted one that has something for the maps on screen. The products stay as they are when none has. */
export function fitTilt(scan: ScanInfo, products: readonly Product[], wanted: WantedTilt): number {
  const off = ({ elevationDeg, far }: TiltInfo) => Math.abs(elevationDeg - wanted.elevationDeg) + ((far ?? false) === wanted.far ? 0 : OTHER_REACH_DEG)
  const all = scan.tilts.map((tilt, i) => ({ i, off: off(tilt), use: canShow(scan, tilt, products) })).sort((a, b) => a.off - b.off)
  return (all.find((t) => t.use) ?? all[0])?.i ?? -1
}

export interface TiltButton { tilt: number; text: string }

/** Every tilt with its angle, or for the simple view three heights in words. Airport radars have a far-reaching sweep beside a fine one of the same angle. */
export function tiltButtons({ tilts }: ScanInfo, simple: boolean): TiltButton[] {
  if (!simple) return tilts.map((t, tilt) => ({ tilt, text: `${t.elevationDeg.toFixed(1)}°${t.far ? ' far' : ''}` }))
  const near = tilts.flatMap((t, tilt) => (t.far ? [] : [{ tilt, deg: t.elevationDeg }]))
  const to = (deg: number) => [...near].sort((a, b) => Math.abs(a.deg - deg) - Math.abs(b.deg - deg))[0]?.tilt
  const picks: [number | undefined, string][] = [[near[0]?.tilt, 'Low'], [to(MIDDLE_DEG), 'Middle'], [to(HIGH_DEG), 'High']]
  const buttons = picks.flatMap(([tilt, text], i) => (tilt === undefined || picks.findIndex((p) => p[0] === tilt) !== i ? [] : [{ tilt, text }]))
  const far = tilts.findIndex((t) => t.far)
  return far < 0 ? buttons : [{ tilt: far, text: 'Low, far' }, ...buttons]
}

/** What the button of the bar says. "Tilt" is a radar word, so the simple view speaks of height. */
export function tiltLabel(button: TiltButton | undefined, simple: boolean): string {
  const word = simple ? 'Height' : 'Tilt'
  if (!button) return word
  return simple ? `${word}: ${button.text}` : `${word} ${button.text}`
}

/** The reasons of `whyNot` that name a tilt, in the simple view's word for it. */
const PLAIN_REASONS: Readonly<Record<string, string>> = { 'Not at this tilt': 'Not at this height', 'Low tilts only': 'Only at low heights' }

/** Why a product cannot be had, in the words of the view: under its name in the menu, and on a map that is left empty. */
export const reasonWords = (why: string, simple: boolean): string => (simple ? (PLAIN_REASONS[why] ?? why) : why)

/** The button that stands for a tilt. The simple view has none for most angles, so there it is the nearest one. */
export function buttonFor(buttons: readonly TiltButton[], { tilts }: ScanInfo, tilt: number): number {
  const exact = buttons.findIndex((b) => b.tilt === tilt)
  if (exact >= 0 || !tilts[tilt]) return exact
  const off = (b: TiltButton) => Math.abs(tilts[b.tilt]!.elevationDeg - tilts[tilt]!.elevationDeg) + (tilts[b.tilt]!.far ? OTHER_REACH_DEG : 0)
  return buttons.reduce((best, b, i) => (off(b) < off(buttons[best]!) ? i : best), 0)
}
