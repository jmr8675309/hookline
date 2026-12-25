import { expect, it } from 'vitest'
import type { MomentSweep } from '../src/core/types'
import { kindsIn } from '../src/renderer/legend'

it('names only the kinds that are in the picture, and calls the rest unknown', () => {
  const sweep = (raw: number[], scale: number, offset: number) => ({ sweep: { raw: Uint16Array.from(raw), scale, offset } as unknown as MomentSweep })
  expect(kindsIn(sweep([0, 1, 60, 40, 60, 0], 10, 0), 'CLASS')).toEqual([4, 6])
  expect(kindsIn(sweep([130, 140], 10, 0), 'CLASS')).toEqual([14])
  expect(kindsIn(sweep([0, 0], 10, 0), 'CLASS')).toEqual([])
  expect(kindsIn(sweep([3, 4], 1, 2), 'DEBRIS')).toEqual([1, 2])
})
