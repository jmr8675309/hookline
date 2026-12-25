import { describe, expect, it } from 'vitest'
import { nearestSpeed } from '../src/renderer/loop-bar'
import { LOOP_SPEEDS } from '../src/shared/kept'

describe('nearestSpeed', () => {
  const nameOf = (perSecond: number) => LOOP_SPEEDS.find(([, n]) => n === nearestSpeed(perSecond))![0]

  it('is the speed itself for the three that have a name', () => {
    expect(LOOP_SPEEDS).toEqual([['Slow', 3], ['Normal', 6], ['Fast', 12]])
    for (const [, n] of LOOP_SPEEDS) expect(nearestSpeed(n)).toBe(n)
  })

  it('gives every speed of the full view the name that the simple view shows for it', () => {
    const names = Array.from({ length: 30 }, (_, i) => nameOf(i + 1))
    expect(names.slice(0, 4)).toEqual(Array(4).fill('Slow'))
    expect(names.slice(4, 8)).toEqual(Array(4).fill('Normal'))
    expect(names.slice(8)).toEqual(Array(22).fill('Fast'))
  })
})
