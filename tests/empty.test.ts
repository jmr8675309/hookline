import { expect, it } from 'vitest'
import type { Grid, MomentSweep } from '../src/core/types'
import { isEmpty } from '../src/renderer/empty'

/** Counts how often the codes are taken out to be looked through. */
function counted(raw: number[]) {
  const held = Uint16Array.from(raw)
  const made = { reads: 0, get raw() { this.reads++; return held } }
  return made
}
const sweep = (raw: number[]) => ({ sweep: { raw: Uint16Array.from(raw) } as unknown as MomentSweep })
const grid = (raw: number[]) => ({ grid: { raw: Uint16Array.from(raw) } as unknown as Grid })

it('calls a sweep empty when every gate holds nothing', () => {
  expect(isEmpty(sweep([0, 0, 0, 0]))).toBe(true)
  expect(isEmpty(sweep([]))).toBe(true)
  expect(isEmpty(sweep([0, 0, 0, 1]))).toBe(false) // Range folded is something to show.
  expect(isEmpty(sweep([65535, 0]))).toBe(false)
})

it('does not count the places of a grid that no radar covers', () => {
  expect(isEmpty(grid([0, 1, 1, 0]))).toBe(true)
  expect(isEmpty(grid([0, 1, 2, 0]))).toBe(false)
})

it('looks through a picture only once, however often it is asked', () => {
  const data = counted([0, 0, 7])
  const picture = { sweep: data as unknown as MomentSweep }
  expect(isEmpty(picture)).toBe(false)
  expect(isEmpty({ ...picture })).toBe(false) // The same sweep in another wrapping, as for wind inside storms.
  expect(isEmpty(picture)).toBe(false)
  expect(data.reads).toBe(1)
  const none = counted([1, 0, 1])
  for (let i = 0; i < 3; i++) expect(isEmpty({ grid: none as unknown as Grid })).toBe(true)
  expect(none.reads).toBe(1)
})

it('stops at the first echo', () => {
  let looked = 0
  const raw = new Proxy(Uint16Array.from([0, 3, 0, 0, 0, 0]), {
    get(codes, at) {
      if (typeof at === 'string' && /^\d+$/.test(at)) looked++
      return Reflect.get(codes, at)
    },
  })
  expect(isEmpty({ sweep: { raw } as unknown as MomentSweep })).toBe(false)
  expect(looked).toBe(2)
})
