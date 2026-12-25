import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Motion } from '../src/core/products/motion'
import { PastMotions } from '../src/renderer/past-motions'

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const settle = () => vi.advanceTimersByTimeAsync(0)
const EAST: Motion = { fromDeg: 270, ms: 10 }

function setup(ask: (id: string) => Promise<Motion | null> = async () => EAST) {
  const asked: string[] = []
  const changed = vi.fn()
  const motions = new PastMotions({ ask: (id) => { asked.push(id); return ask(id) }, changed })
  return { motions, asked, changed }
}

it('asks once for each scan, in order, and tells none apart from not known yet', async () => {
  const t = setup(async (id) => (id === 'b' ? null : EAST))
  expect(t.motions.of('a')).toBeUndefined()
  t.motions.want(['a', 'b'])
  t.motions.want(['a', 'b'])
  expect(t.motions.of('a')).toBeUndefined()
  await settle()
  t.motions.want(['b', 'a'])
  expect(t.asked).toEqual(['a', 'b'])
  expect([t.motions.of('a'), t.motions.of('b')]).toEqual([EAST, null])
  expect(t.changed).toHaveBeenCalledTimes(2)
})

it('asks for a few at a time', async () => {
  let now = 0, most = 0
  const t = setup(async () => { most = Math.max(most, ++now); await new Promise((d) => setTimeout(d, 50)); now--; return EAST })
  t.motions.want(Array.from({ length: 20 }, (_, i) => `s${i}`))
  await vi.advanceTimersByTimeAsync(2000)
  expect(most).toBe(4)
  expect(t.asked).toHaveLength(20)
})

it('tries again after a failure, and says so until it works', async () => {
  let down = true
  const t = setup(async () => { if (down) throw new Error('offline'); return EAST })
  t.motions.want(['a'])
  await settle()
  t.motions.want(['a'])
  expect([t.motions.failed('a'), t.asked.length]).toEqual([true, 1])
  await vi.advanceTimersByTimeAsync(6000)
  expect([t.motions.failed('a'), t.asked.length]).toEqual([true, 2])
  down = false
  await vi.advanceTimersByTimeAsync(6000)
  expect([t.motions.of('a'), t.motions.failed('a')]).toEqual([EAST, false])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(t.asked).toHaveLength(3)
})

it('stops trying when no map wants it, and starts again when one does', async () => {
  const t = setup(async () => { throw new Error('offline') })
  t.motions.want(['a'])
  await settle()
  t.motions.want([])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(t.asked).toHaveLength(1)
  t.motions.want(['a'])
  expect(t.asked).toHaveLength(2)
})

it('forgets everything for another site, also what comes late', async () => {
  let answer = (_m: Motion) => {}
  const t = setup(() => new Promise((done) => { answer = done }))
  t.motions.want(['a'])
  t.motions.clear()
  answer(EAST)
  await settle()
  expect(t.motions.of('a')).toBeUndefined()
  expect(t.changed).not.toHaveBeenCalled()
  t.motions.want(['a'])
  expect(t.asked).toHaveLength(2)
})

it('keeps no more than the longest loop needs', async () => {
  const t = setup()
  for (let i = 0; i < 300; i++) {
    t.motions.want([`s${i}`])
    await settle()
  }
  expect(t.motions.of('s299')).toEqual(EAST)
  expect(Array.from({ length: 300 }, (_, i) => t.motions.of(`s${i}`)).filter((m) => m !== undefined).length).toBeLessThanOrEqual(90)
})

it('never drops one that the loop still needs, so a long loop asks once for each scan', async () => {
  const t = setup()
  for (let newest = 80; newest < 120; newest++) {
    t.motions.want(Array.from({ length: 80 }, (_, i) => `s${newest - i}`))
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(t.asked).toHaveLength(119)
})

it('tries the scan on screen again soon, also while others keep failing slowly', async () => {
  let n = 0 // One failure every 2.5 seconds.
  const t = setup(async () => { await new Promise((d) => setTimeout(d, n < 4 ? ++n * 2500 : 10_000)); throw new Error('offline') })
  t.motions.want(Array.from({ length: 80 }, (_, i) => `s${i}`))
  await vi.advanceTimersByTimeAsync(40_000)
  expect(t.asked.filter((id) => id === 's0').length).toBeGreaterThanOrEqual(2)
})
