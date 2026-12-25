import { rangeAzimuth } from '../core/geometry'
import { isAirport } from '../core/products/available'
import type { Site } from '../shared/api'
import { make } from './dom'

/** As many as fit in the list without scrolling in the smallest window. */
const MOST = 8

/**
 * How well a radar fits what was typed, lower is better. Null when it does not fit at all.
 * People leave out the first letter of an ID, as in "TLX" for KTLX, so that counts right after the ID itself.
 */
function fit(site: Site, typed: string): number | null {
  const [id, name] = [site.id.toLowerCase(), site.name.toLowerCase()]
  if (id === typed) return 0
  if (id.startsWith(typed)) return 1
  if (id.slice(1).startsWith(typed)) return 2
  if (name.startsWith(typed)) return 3
  if (name.split(/[^a-z0-9]+/).some((word) => word.startsWith(typed))) return 4
  return name.includes(typed) || id.includes(typed) ? 5 : null
}

/**
 * The radars that fit what was typed: an ID, or a part of an ID or of a name. The best fit comes
 * first, and among equal ones the radar nearest to `near`, which is the middle of the map. With
 * nothing typed, these are simply the nearest radars.
 */
export function findSites(sites: readonly Site[], typed: string, near: { lat: number; lon: number } | null, most = MOST): Site[] {
  const wanted = typed.trim().toLowerCase().replace(/\s+/g, ' ')
  const found: { site: Site; fit: number; km: number }[] = []
  for (const site of sites) {
    const how = wanted === '' ? 0 : fit(site, wanted)
    if (how !== null) found.push({ site, fit: how, km: near ? rangeAzimuth(near, site).rangeKm : 0 })
  }
  return found.sort((a, b) => a.fit - b.fit || a.km - b.km || a.site.id.localeCompare(b.site.id)).slice(0, most).map((f) => f.site)
}

export interface SiteSearchDeps {
  /** Every radar. Empty until the list has loaded. */
  sites(): readonly Site[]
  /** The middle of the map. */
  near(): { lat: number; lon: number }
  chosen(site: Site): void
}

/**
 * Choosing a radar by typing, for whoever knows its ID or the town it is named after. The box
 * opens from its button in the bar or with the / key, and works with the keyboard alone: type,
 * go down the list with the arrow keys, and press Enter.
 */
export function createSiteSearch({ sites, near, chosen }: SiteSearchDeps): void {
  const pop = document.querySelector<HTMLElement>('#site-pop')!
  const part = <T extends HTMLElement>(id: string) => pop.querySelector<T>(`[data-testid="${id}"]`)!
  const [box, list, none] = [part<HTMLInputElement>('site-search'), part('site-list'), part('site-none')]
  let found: Site[] = []
  let at = 0

  function mark(): void {
    ;[...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === at)))
    const here = list.children[at]
    if (here) box.setAttribute('aria-activedescendant', here.id)
    else box.removeAttribute('aria-activedescendant')
    here?.scrollIntoView({ block: 'nearest' })
  }

  function fill(): void {
    found = findSites(sites(), box.value, near())
    at = 0
    list.replaceChildren(...found.map((site, i) => {
      const option = make('li', '', 'site-option')
      option.id = `site-option-${i}`
      option.setAttribute('role', 'option')
      option.dataset['key'] = site.id
      option.append(make('b', site.id), ` ${site.name}`)
      if (isAirport(site.id)) option.append(make('small', 'airport radar'))
      // Not a click: the box must not lose the keyboard before the choice is made.
      option.addEventListener('pointerdown', (e) => e.preventDefault())
      option.addEventListener('click', () => choose(site))
      return option
    }))
    const why = sites().length === 0 ? 'The list of radars has not loaded yet.' : found.length === 0 ? 'No radar has that ID or name.' : ''
    if (none.textContent !== why) none.textContent = why
    none.hidden = why === ''
    mark()
  }

  function choose(site: Site): void {
    pop.hidePopover()
    chosen(site)
  }

  box.addEventListener('input', fill)
  box.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step && found.length > 0) {
      e.preventDefault()
      at = (at + step + found.length) % found.length
      mark()
      return
    }
    const here = found[at]
    if (e.key === 'Enter' && !e.isComposing && here) choose(here)
  })
  // What is typed here is text. The same keys pick a product or step the loop elsewhere in the window.
  // Only while it is open: for a moment after it closes, the box still has the keyboard.
  pop.addEventListener('keydown', (e) => { if (e.key !== 'Escape' && pop.matches(':popover-open')) e.stopPropagation() })
  // Filled before it shows, so that it opens at its full size. The box takes the keyboard by itself (autofocus).
  pop.addEventListener('beforetoggle', (e) => {
    if ((e as ToggleEvent).newState !== 'open') return
    box.value = ''
    fill()
  })
  addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]')) return
    if (e.target !== box && (e.target as Element).matches?.('input:not([type="checkbox"]), textarea, select')) return
    e.preventDefault() // Or the slash lands in the box.
    if (!pop.matches(':popover-open')) pop.showPopover()
    box.focus()
  })
}
