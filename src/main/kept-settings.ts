import { ALERT_KINDS } from '../core/alerts'
import { isSiteId } from '../core/sites'
import { STORM_PARTS } from '../core/storm-view'
import { FIRST_KEPT, LOOP_HOLDS_S, LOOP_LENGTHS, LOOP_PER_SECOND, type KeptSettings } from '../shared/kept'

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A list of names out of `all`, none of them twice, in the order of `all`. Undefined for anything else. */
function listOf<T extends string>(saved: unknown, all: readonly T[]): T[] | undefined {
  if (!Array.isArray(saved) || saved.length > all.length) return undefined
  // Array.from, because `every` skips gaps.
  const list = Array.from(saved as unknown[])
  if (!list.every((name, i) => all.includes(name as T) && list.indexOf(name) === i)) return undefined
  return all.filter((name) => list.includes(name))
}

/** One reader for each value. Undefined when the value is not as it should be. */
const READERS: { [K in keyof KeptSettings]: (saved: unknown) => KeptSettings[K] | undefined } = {
  loopScans: (saved) => (LOOP_LENGTHS.includes(saved as number) ? (saved as number) : undefined),
  loopPerSecond: (saved) => (Number.isInteger(saved) && (saved as number) >= LOOP_PER_SECOND.least && (saved as number) <= LOOP_PER_SECOND.most ? (saved as number) : undefined),
  loopHoldS: (saved) => (LOOP_HOLDS_S.includes(saved as number) ? (saved as number) : undefined),
  hiddenKinds: (saved) => listOf(saved, ALERT_KINDS.map((k) => k.kind)),
  stormParts: (saved) => listOf(saved, STORM_PARTS.map((p) => p.part)),
  tilt: (saved) => {
    if (!isObject(saved)) return undefined
    const { elevationDeg, far } = saved
    // A beam cannot point higher than straight up.
    return typeof elevationDeg === 'number' && Math.abs(elevationDeg) <= 90 && typeof far === 'boolean' ? { elevationDeg, far } : undefined
  },
  map: (saved) => {
    if (saved === null) return null
    if (!isObject(saved)) return undefined
    const { site, lon, lat, zoom } = saved
    if (!isSiteId(site) || typeof lon !== 'number' || typeof lat !== 'number' || typeof zoom !== 'number') return undefined
    // The map itself allows less zoom than this. It takes the nearest that it allows.
    return Math.abs(lon) <= 180 && Math.abs(lat) <= 90 && zoom >= 0 && zoom <= 24 ? { site, lon, lat, zoom } : undefined
  },
}

/**
 * What was saved, checked one value at a time. A value that is missing or not as it should be
 * is the one of `base`, and nothing else is touched. So this also puts a change from the page
 * on top of what is held, with `base` being what is held.
 */
export function parseKept(saved: unknown, base: KeptSettings = FIRST_KEPT): KeptSettings {
  const from = isObject(saved) ? saved : {}
  const kept: Record<string, unknown> = { ...base }
  for (const [key, read] of Object.entries(READERS)) {
    const value = Object.hasOwn(from, key) ? read(from[key]) : undefined
    if (value !== undefined) kept[key] = value
  }
  return kept as unknown as KeptSettings
}

/**
 * Holds what is kept while the app runs, so that two changes right after each other cannot
 * lose one another: each is put on top of what is held, never on top of an older file.
 * `read` gives what the file holds and rejects when the file is there but cannot be read right
 * now. Then nothing is written either, so nothing in the file is lost.
 */
export function keptSettings(read: () => Promise<unknown>, write: (kept: KeptSettings) => Promise<void>) {
  let held: KeptSettings | null = null
  let reading: Promise<KeptSettings> | null = null
  const load = (): Promise<KeptSettings> => {
    if (held) return Promise.resolve(held)
    reading ??= read().then((saved) => (held ??= parseKept(saved))).finally(() => { reading = null })
    return reading
  }
  return {
    load,
    /** Takes over the values of `change` that are as they should be, and writes everything. */
    async save(change: unknown): Promise<void> {
      await load()
      held = parseKept(change, held!)
      await write(held)
    },
  }
}

/** A rectangle on the desktop, in the units of the screens. */
export interface Area { x: number; y: number; width: number; height: number }
/** Where the window was while it was neither maximized nor minimized, and whether it was maximized. */
export interface WindowPlace extends Area { maximized: boolean }

/**
 * Writes where the window is, and not twice the same place. `first` is what the file held at the
 * start. A place whose write failed does not pass for written: the next time, which is at the
 * latest when the window closes, it is written again, also when the window has not moved since.
 */
export function placeKeeper(first: WindowPlace | null, write: (place: WindowPlace) => Promise<void>, failed: (error: unknown) => void): (now: WindowPlace) => void {
  let saved = JSON.stringify(first)
  return (now) => {
    const text = JSON.stringify(now)
    if (text === saved) return
    saved = text
    write(now).catch((error: unknown) => {
      failed(error)
      // What the file holds is not known any more. A newer place that was sent meanwhile stays as it is.
      if (saved === text) saved = ''
    })
  }
}

/** The smallest window that every control fits in. */
export const SMALLEST_WINDOW = { width: 900, height: 600 }
/** The size the window opens with when no place is kept from the last time. */
export const USUAL_WINDOW = { width: 1440, height: 900 }

/**
 * Where the window opens when no place is kept: the usual size, or as much of it as fits, in the middle of `free`,
 * the part of the main screen that its menu bar, Dock or taskbar leave. Between the menu bar and the Dock a 13- or
 * 14-inch MacBook is less than 900 units high. The usual size there would put the bar behind the Dock, and a
 * window that large is not kept for the next start either (isOnScreen below), so it would open like that every time.
 */
export function firstWindowPlace(free: Area): Area {
  const width = Math.max(SMALLEST_WINDOW.width, Math.min(USUAL_WINDOW.width, free.width))
  const height = Math.max(SMALLEST_WINDOW.height, Math.min(USUAL_WINDOW.height, free.height))
  // Never left of or above the free part: the title bar has to stay in reach on a screen smaller than the smallest window.
  return { x: free.x + Math.max(0, Math.round((free.width - width) / 2)), y: free.y + Math.max(0, Math.round((free.height - height) / 2)), width, height }
}

/** How much of the window's top edge has to be on a screen: enough to see it and to take hold of its title bar. */
const [SEEN_ACROSS, SEEN_DOWN] = [120, 40]
/** A window that fills a screen or lies against its edge reaches a few units past it on Windows, where its borders cannot be seen. */
const PAST_EDGE = 16

/** Whether a window there would be in sight on one of these screens, with its title bar in reach, and no larger than the screen. */
export function isOnScreen(place: Area, screens: readonly Area[]): boolean {
  return screens.some((screen) => {
    const across = Math.min(place.x + place.width, screen.x + screen.width) - Math.max(place.x, screen.x)
    const top = place.y >= screen.y - PAST_EDGE && place.y <= screen.y + screen.height - SEEN_DOWN
    const fits = place.width <= screen.width + PAST_EDGE && place.height <= screen.height + PAST_EDGE
    return across >= SEEN_ACROSS && top && fits
  })
}

/**
 * Where to open the window: where it was the last time, as saved. Null for the usual size in
 * the middle of the main screen, when nothing was saved, when it is damaged, or when the
 * window would be off every screen there, as after a second monitor was taken away.
 * `screens` are the parts of the screens that windows may use.
 */
export function windowPlace(saved: unknown, screens: readonly Area[]): WindowPlace | null {
  if (!isObject(saved)) return null
  const { x, y, width, height, maximized } = saved
  if (![x, y, width, height].every(Number.isInteger) || typeof maximized !== 'boolean') return null
  const place = { x, y, width, height, maximized } as WindowPlace
  if (place.width < SMALLEST_WINDOW.width || place.height < SMALLEST_WINDOW.height) return null
  return isOnScreen(place, screens) ? place : null
}
