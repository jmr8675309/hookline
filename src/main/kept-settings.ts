import { ALERT_KINDS } from '../core/alerts'
import { STORM_PARTS } from '../core/storm-view'
import { FIRST_KEPT, LOOP_LENGTHS, LOOP_SPEEDS, type KeptSettings } from '../shared/kept'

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
  loopPerSecond: (saved) => (LOOP_SPEEDS.some(([, perSecond]) => perSecond === saved) ? (saved as number) : undefined),
  hiddenKinds: (saved) => listOf(saved, ALERT_KINDS.map((k) => k.kind)),
  stormParts: (saved) => listOf(saved, STORM_PARTS.map((p) => p.part)),
  tilt: (saved) => {
    if (!isObject(saved)) return undefined
    const { elevationDeg, far } = saved
    // A beam cannot point higher than straight up.
    return typeof elevationDeg === 'number' && Math.abs(elevationDeg) <= 90 && typeof far === 'boolean' ? { elevationDeg, far } : undefined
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
