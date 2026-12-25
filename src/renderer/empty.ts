import type { Grid, MomentSweep } from '../core/types'
import type { Picture } from '../shared/api'

/** Looked through once for each picture: the same one is put on a map many times while a loop plays. */
const known = new WeakMap<MomentSweep | Grid, boolean>()

/** Nothing at all in it, as on a day without hail. Code 1 of a grid means that no radar covers the place. */
export function isEmpty(picture: Picture): boolean {
  const data = 'grid' in picture ? picture.grid : picture.sweep
  let empty = known.get(data)
  if (empty === undefined) {
    const { raw } = data
    const nothing = 'grid' in picture ? 1 : 0
    // A plain loop that stops at the first echo: over a million codes it is about ten times as fast as a callback for each.
    let i = 0
    while (i < raw.length && raw[i]! <= nothing) i++
    empty = i === raw.length
    known.set(data, empty)
  }
  return empty
}
