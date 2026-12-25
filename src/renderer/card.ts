import type { DistanceUnit } from '../core/format'
import { infoOf, MAKERS, type ProductInfo } from '../core/products/catalog'
import type { Product } from '../core/types'
import { make } from './dom'

export interface Card { text: string; madeBy: string; by: ProductInfo['by'] }

/**
 * What the card says about a product. The usual help names the colors Hookline starts with, so it
 * needs to know whether they are still on the map. `distance`: the unit that distances are given
 * in, for a help that names one. Left out: miles, as in the simple view.
 */
export function cardOf(product: Product, usualColors: boolean, distance: DistanceUnit = 'mi'): Card {
  const { help, helpOtherColors, helpIn, by } = infoOf(product)
  const usual = helpIn?.(distance) ?? help
  return { text: usualColors ? usual : (helpOtherColors ?? usual), madeBy: MAKERS[by], by }
}

/**
 * Says what a picture shows and who made it, beneath the list of products: for the product under
 * the pointer or the keyboard, so that it can be read before choosing, and otherwise for the chosen one.
 * `distance`: the unit that distances are given in now.
 */
export function createCard(usualColors: (product: Product) => boolean, distance: () => DistanceUnit) {
  const part = (id: string) => document.querySelector<HTMLElement>(`[data-testid="card-${id}"]`)!
  const [help, maker] = [part('help'), part('maker')]
  const [card, list, menu] = [help.parentElement!, document.querySelector<HTMLElement>('#product-list')!, document.querySelector<HTMLElement>('#product-pop')!]
  let chosen: Card = { text: '', madeBy: '', by: 'measured' }
  /** The product under the pointer and the one the keyboard is on, and which of the two moved last. */
  let pointed: Product | null = null
  let held: Product | null = null
  let byKeys = false
  let roomFor = ''

  const productOf = (node: EventTarget | null) => ((node as Element | null)?.closest<HTMLElement>('[data-product]')?.dataset['product'] ?? null) as Product | null
  const offered = () => [...list.querySelectorAll<HTMLElement>('[data-product]')].map((b) => b.dataset['product'] as Product)

  /**
   * The card keeps the height of the longest text it can show. The menu opens upward, so a card
   * that grew with each text would push the list away from under the pointer.
   */
  function keepRoom(): void {
    const cards = offered().map((p) => cardOf(p, usualColors(p), distance()))
    const texts = [...new Set([chosen.text, ...cards.map((c) => c.text)])]
    const makers = [...new Set([chosen.madeBy, ...cards.map((c) => c.madeBy)])]
    const key = JSON.stringify([texts, makers])
    if (key === roomFor) return
    roomFor = key
    for (const old of card.querySelectorAll('.room')) old.remove()
    const room = (text: string, row: string) => {
      const p = make('p', text)
      p.className = 'room'
      p.dataset['row'] = row
      p.setAttribute('aria-hidden', 'true')
      return p
    }
    card.append(...texts.map((t) => room(t, 'help')), ...makers.map((m) => room(m, 'maker')))
  }

  function show(): void {
    const looked = byKeys ? (held ?? pointed) : (pointed ?? held)
    const { text, madeBy, by } = looked ? cardOf(looked, usualColors(looked), distance()) : chosen
    keepRoom()
    if (help.textContent !== text) help.textContent = text
    if (maker.textContent !== madeBy) maker.textContent = madeBy
    maker.dataset['by'] = by
  }
  const on = (target: HTMLElement, event: string, change: (e: Event) => void) => target.addEventListener(event, (e) => {
    change(e)
    show()
  })
  on(list, 'pointerover', (e) => { [pointed, byKeys] = [productOf(e.target), false] })
  on(list, 'pointerleave', () => { pointed = null })
  on(list, 'focusin', (e) => { [held, byKeys] = [productOf(e.target), true] })
  on(list, 'focusout', () => { held = null })
  // A closed menu forgets where the pointer was.
  on(menu, 'toggle', () => { if (!menu.matches(':popover-open')) pointed = held = null })

  /** Of the chosen product. */
  return (product: Product) => {
    chosen = cardOf(product, usualColors(product), distance())
    show()
  }
}
