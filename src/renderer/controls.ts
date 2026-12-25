import { DISTANCE_UNITS, SPEED_UNITS, UNIT_WORDS, type Units } from '../core/format'
import { whyNot } from '../core/products/available'
import { CATALOG, infoOf, SIMPLE, type ProductInfo } from '../core/products/catalog'
import type { Product } from '../core/types'
import type { ScanInfo, ViewSettings } from '../shared/api'
import { make } from './dom'
import { buttonFor, canShow, reasonWords, tiltButtons, tiltLabel } from './tilt-choice'
import { PANE_COUNTS, type PaneCount } from './view'

const GROUPS = ['Main', 'Storms', 'Rain and snow', 'Fine detail'] as const satisfies readonly ProductInfo['group'][]
/** Keys 1 to 6. */
const KEYS = 6
/**
 * Keys that press a button of the page: back to the newest scan, the three panels, and lightning.
 * The key does nothing of its own, so a key and its button can never come to do different things.
 */
const PRESSES: Readonly<Record<string, string>> = { n: 'loop-live', s: 'storms-open', w: 'alerts-open', c: 'colors-open', l: 'lightning' }

const press = (testid: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)?.click()

/** With several maps, the next or the one before becomes the map that the product buttons change. It goes around at the ends. */
function stepMap(way: 1 | -1): void {
  const maps = [...document.querySelectorAll<HTMLElement>('.pane')]
  const here = maps.findIndex((m) => m.classList.contains('active'))
  if (maps.length > 1 && here >= 0) maps[(here + way + maps.length) % maps.length]!.querySelector<HTMLButtonElement>('button.heading')?.click()
}

/** How many maps, in words. "1x" read as a speed beside the loop. */
export const mapCount = (count: number): string => (count === 1 ? '1 map' : `${count} maps`)

export interface ControlDeps {
  product(product: Product): void
  tilt(index: number): void
  simple(on: boolean): void
  utc(on: boolean): void
  units(units: Units): void
  panes(count: PaneCount): void
}
export interface ControlState {
  view: ViewSettings
  /** The product of each map on screen. */
  products: Product[]
  active: number
  scan: ScanInfo | null
  tilt: number
}

/** Stays reachable with the keyboard, so that the reason can be found that way too. */
function allow(button: HTMLButtonElement, reason: string | null): void {
  if (reason === null) button.removeAttribute('aria-disabled')
  else button.setAttribute('aria-disabled', 'true')
}

/** Simple or full, the products, how many maps, and the tilts. */
export function createControls(deps: ControlDeps): (state: ControlState) => void {
  const part = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!
  const [list, menu, heights, ladder, counter] = [part('product-list'), part('product-pop'), part('tilts'), part('tilt-list'), part('panes')]
  const shut = (popup: HTMLElement) => popup.matches(':popover-open') && popup.hidePopover()
  let state: ControlState | null = null
  /** In the order of the keys. */
  let offered: Product[] = []

  const reasonFor = (product: Product) => (state?.scan ? whyNot(product, state.scan.site, state.tilt, state.scan.tilts) : null)
  function choose(product: Product): void {
    if (reasonFor(product) !== null) return
    shut(menu)
    deps.product(product)
  }

  const buttons = CATALOG.map(({ id }) => {
    const button = make('button', '', `product-${id}`)
    button.dataset['product'] = id // The card beneath the list explains the one under the pointer.
    // Its name, its key if it has one, and why it cannot be had.
    const key = make('kbd')
    key.setAttribute('aria-hidden', 'true')
    button.append(make('span'), key, make('small'))
    button.addEventListener('click', () => choose(id))
    return { id, button }
  })
  const buttonOf = (id: Product) => buttons.find((b) => b.id === id)!.button

  const [simple, full] = [part('mode-simple'), part('mode-full')]
  simple.addEventListener('click', () => deps.simple(true))
  full.addEventListener('click', () => deps.simple(false))
  // Times in UTC, for the full view only.
  const utc = part('mode-utc')
  utc.addEventListener('click', () => deps.utc(!state?.view.utc))
  // The units of speeds and of distances, for the full view only. One of each is chosen.
  const unitButtons = <K extends keyof Units>(kind: K, names: readonly Units[K][]) => names.map((unit) => {
    const button = make('button', unit, `${kind}-${unit}`)
    button.title = `${kind === 'speed' ? 'Speeds' : 'Distances'} in ${UNIT_WORDS[unit]}`
    button.addEventListener('click', () => state && deps.units({ ...state.view.units, [kind]: unit }))
    part(`units-${kind}`).append(button)
    return { kind, unit, button }
  })
  const units = [...unitButtons('speed', SPEED_UNITS), ...unitButtons('distance', DISTANCE_UNITS)]

  const counts = PANE_COUNTS.map((count) => {
    const button = make('button', mapCount(count), `panes-${count}`)
    button.addEventListener('click', () => {
      shut(counter)
      deps.panes(count)
    })
    counter.append(button)
    return { count, button }
  })

  addEventListener('keydown', (e) => {
    // By what has the focus now: a menu that the mouse was used on has just let go of it, and the key is for the page.
    if (document.querySelector('dialog[open]') || document.activeElement?.matches('select')) return
    if (!state || e.ctrlKey || e.altKey || e.metaKey) return
    const product = Number(e.key) <= KEYS ? offered[Number(e.key) - 1] : undefined
    if (product) return choose(product)
    const letter = e.key.toLowerCase()
    // Not while a key is held down, or a panel would open and close many times a second.
    if (!e.repeat && letter === 'm') return stepMap(e.shiftKey ? -1 : 1)
    if (!e.repeat && PRESSES[letter]) return press(PRESSES[letter])
    const way = e.key === ']' ? 1 : e.key === '[' ? -1 : 0
    const { scan, products, view } = state
    if (!way || !scan) return
    const steps = tiltButtons(scan, view.simple)
    for (let i = buttonFor(steps, scan, state.tilt) + way; steps[i]; i += way) {
      if (canShow(scan, scan.tilts[steps[i]!.tilt]!, products)) return deps.tilt(steps[i]!.tilt)
    }
  })

  function arrange(isSimple: boolean): void {
    const of = (group: ProductInfo['group']) => CATALOG.filter((p) => p.group === group).map((p) => p.id)
    list.replaceChildren(...(isSimple ? SIMPLE.map(buttonOf) : GROUPS.map((group) => {
      const box = make('div')
      box.setAttribute('role', 'group')
      box.setAttribute('aria-label', group)
      box.append(make('h2', group), ...of(group).map(buttonOf))
      return box
    })))
    offered = isSimple ? [...SIMPLE] : GROUPS.flatMap(of)
    for (const { id, button } of buttons) {
      const place = offered.indexOf(id)
      const key = place >= 0 && place < KEYS ? String(place + 1) : ''
      button.children[1]!.textContent = key
      if (key) button.setAttribute('aria-keyshortcuts', key)
      else button.removeAttribute('aria-keyshortcuts')
    }
  }

  function showTilts({ scan, products, tilt, view }: ControlState): void {
    const focused = ladder.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset['testid'] : undefined
    // In the simple view they only show where they do something.
    const idle = view.simple && products.every((p) => infoOf(p).per !== 'tilt')
    const steps = scan && !idle ? tiltButtons(scan, view.simple) : []
    const here = scan ? buttonFor(steps, scan, tilt) : -1
    ladder.replaceChildren(...steps.map((step, i) => {
      const button = make('button', step.text, `tilt-${step.tilt}`)
      const can = canShow(scan!, scan!.tilts[step.tilt]!, products)
      allow(button, can ? null : '')
      const at = view.simple ? 'at this height' : 'at this tilt'
      if (!can) button.title = products.length > 1 ? `Nothing for these maps ${at}` : `${infoOf(products[0]!)[view.simple ? 'plain' : 'name']}: not ${at}`
      button.setAttribute('aria-pressed', String(i === here))
      button.addEventListener('click', () => {
        if (!can) return
        shut(heights)
        deps.tilt(step.tilt)
      })
      return button
    }))
    const open = part<HTMLButtonElement>('tilt-open')
    open.hidden = steps.length === 0
    open.firstElementChild!.textContent = tiltLabel(steps[here], view.simple)
    // What a screen reader calls the menu. It says "Beam tilt" in the page itself.
    heights.setAttribute('aria-label', view.simple ? 'Height of the beam' : 'Beam tilt')
    if (focused) ladder.querySelector<HTMLElement>(`[data-testid="${focused}"]`)?.focus()
  }

  return (next) => {
    const { view, products, active } = next
    if (state?.view.simple !== view.simple) arrange(view.simple)
    state = next
    simple.setAttribute('aria-pressed', String(view.simple))
    full.setAttribute('aria-pressed', String(!view.simple))
    utc.hidden = view.simple
    utc.setAttribute('aria-pressed', String(view.utc))
    for (const kind of ['speed', 'distance'] as const) part(`units-${kind}`).hidden = view.simple
    for (const { kind, unit, button } of units) button.setAttribute('aria-pressed', String(view.units[kind] === unit))
    for (const { count, button } of counts) button.setAttribute('aria-pressed', String(count === view.panes))
    for (const { id, button } of buttons) {
      const reason = reasonFor(id)
      button.children[0]!.textContent = infoOf(id)[view.simple ? 'plain' : 'name']
      button.children[2]!.textContent = reason ? reasonWords(reason, view.simple) : ''
      allow(button, reason)
      button.setAttribute('aria-pressed', String(products[active] === id))
    }
    part('product-open').firstElementChild!.textContent = infoOf(products[active]!)[view.simple ? 'plain' : 'name']
    part('panes-open').firstElementChild!.textContent = mapCount(view.panes)
    showTilts(next)
  }
}
