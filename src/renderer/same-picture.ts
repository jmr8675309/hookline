import type { Picture } from '../shared/api'

type Numbers = Uint16Array | Float32Array
const isNumbers = (value: unknown): value is Numbers => ArrayBuffer.isView(value)

/** The same numbers in the same order. A plain loop that stops at the first difference: about a millisecond for a full sweep. */
function sameNumbers(a: Numbers, b: Numbers): boolean {
  if (a.length !== b.length || a.constructor !== b.constructor) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Every field alike: plain values as they are, and rows of numbers one by one. The short fields go first, so that most pictures differ at once. */
function sameFields(a: object, b: object): boolean {
  const [left, right] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const names = [...new Set([...Object.keys(left), ...Object.keys(right)])]
  const plain = names.filter((name) => !isNumbers(left[name]) && !isNumbers(right[name]))
  if (!plain.every((name) => Object.is(left[name], right[name]))) return false
  return names.every((name) => plain.includes(name) || (isNumbers(left[name]) && isNumbers(right[name]) && sameNumbers(left[name], right[name])))
}

/** True when two pictures show the same thing: the same product, angle, time, layout and every value. */
export function samePicture(a: Picture, b: Picture): boolean {
  if (a === b) return true
  if ('grid' in a) return 'grid' in b && sameFields(a.grid, b.grid)
  return 'sweep' in b && a.antennaM === b.antennaM && sameFields(a.sweep, b.sweep)
}

/** What each picture that has come was found to be: itself, or the one that was already on screen. */
const settled = new WeakMap<Picture, Picture>()

/**
 * The picture to put on a map: `held`, which is there already, when `next` turns out to be the
 * same picture come again. While the radar is scanning, every circle it finishes brings every
 * picture anew, also those of the angles it has not turned through since. Each one that comes
 * is compared once, however often and on however many maps it is put. A map with nothing to
 * compare with (`held` is null) gets what another map found, if one did.
 */
export function keepIfSame(held: Picture | null, next: Picture): Picture {
  if (held === next) return next
  let found = settled.get(next)
  if (!found && held) settled.set(next, found = samePicture(held, next) ? held : next)
  return found ?? next
}
