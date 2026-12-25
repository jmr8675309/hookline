import { colorAt, FOLDED_RGB, PALETTES } from '../core/colors'
import { CLASSES, legendEnds } from '../core/products/catalog'
import { RANGE_FOLDED, type Product } from '../core/types'
import type { Picture } from '../shared/api'
import { make } from './dom'

const css = (rgb: readonly number[]) => `rgb(${rgb.join(' ')})`
const KINDS: Partial<Record<Product, Record<number, string>>> = { CLASS: CLASSES, DEBRIS: { 1: 'Worth a look', 2: 'Strong signs' } }

/** The kinds that a picture holds, strongest color last, as in the palette. */
export function kindsIn(picture: Picture, product: Product): number[] {
  const { raw, scale, offset } = 'grid' in picture ? picture.grid : picture.sweep
  const codes = new Uint8Array(65536)
  for (const code of raw) codes[code] = 1
  const known = PALETTES[product].stops.map(([v]) => v)
  const found = new Set<number>()
  for (let code = 2; code < codes.length; code++) {
    if (!codes[code]) continue
    const value = Math.round((code - offset) / scale)
    found.add(known.includes(value) ? value : known.at(-1)!)
  }
  return known.filter((v) => found.has(v))
}

/** The colors of the picture on screen: a bar with two ends, or a name for each kind. */
export function drawLegend(legend: HTMLElement, picture: Picture | null, product: Product): void {
  legend.hidden = picture === null
  if (!picture) return
  const part = <T extends HTMLElement>(name: string) => legend.querySelector<T>(`[data-testid="legend-${name}"]`)!
  const palette = PALETTES[product]
  const [bar, kinds, folded] = [part<HTMLCanvasElement>('bar'), part('kinds'), part('folded')]
  const names = KINDS[product]
  for (const e of [bar, part('low'), part('high')]) e.hidden = names !== undefined
  if (names) {
    const found = kindsIn(picture, product)
    kinds.replaceChildren(...found.map((v) => {
      const item = make('li', names[v] ?? 'Unknown')
      const swatch = make('i')
      swatch.style.backgroundColor = css(colorAt(palette, v))
      item.prepend(swatch)
      return item
    }))
    kinds.hidden = found.length === 0
  } else {
    kinds.hidden = true
    const [low, high] = [palette.stops[0]![0], palette.stops.at(-1)![0]]
    const ctx = bar.getContext('2d')!
    for (let x = 0; x < bar.width; x++) {
      ctx.fillStyle = css(colorAt(palette, low + ((high - low) * x) / (bar.width - 1)))
      ctx.fillRect(x, 0, 1, bar.height)
    }
    const [lowText, highText] = legendEnds(product)
    part('low').textContent = lowText
    part('high').textContent = highText
  }
  folded.hidden = 'grid' in picture || !picture.sweep.raw.includes(RANGE_FOLDED)
  folded.querySelector('i')!.style.backgroundColor = css(FOLDED_RGB)
  legend.hidden = names !== undefined && kinds.hidden && folded.hidden
}
