import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Asked, MomentSweep } from '../src/core/types'
import { LivePictures } from '../src/renderer/pictures'
import type { Answer } from '../src/shared/api'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())
const settle = () => vi.advanceTimersByTimeAsync(0)
const answer = (name: string): Answer => ({ picture: { sweep: { name } as unknown as MomentSweep } })

function setup(ask: (scan: string, tilt: number, product: Asked) => Promise<Answer | null> = async (scan, tilt, product) => answer(`${scan} ${tilt} ${product}`)) {
  const asked: string[] = []
  const got: string[] = []
  const live = new LivePictures({
    ask: (scan, tilt, product) => { asked.push(`${scan} ${tilt} ${product}`); return ask(scan, tilt, product) },
    got: (product) => void got.push(product),
    failed: (product) => void got.push(`failed ${product}`),
    gone: (scan) => void got.push(`gone ${scan}`),
  })
  return { live, asked, got }
}

it('asks once for each product, however many maps show it', async () => {
  const t = setup()
  t.live.want('a', 0, ['REF', 'CLEAN', 'CLEAN'])
  t.live.want('a', 0, ['REF', 'CLEAN'])
  await settle()
  t.live.want('a', 0, ['REF', 'CLEAN'])
  expect(t.asked).toEqual(['a 0 REF', 'a 0 CLEAN'])
  expect(t.got).toEqual(['REF', 'CLEAN'])
})

it('asks again for another tilt only where the tilt matters', async () => {
  const t = setup()
  t.live.want('a', 0, ['REF', 'TOPS', 'MESH'])
  await settle()
  t.live.want('a', 1, ['REF', 'TOPS', 'MESH'])
  expect(t.asked.slice(3)).toEqual(['a 1 REF'])
})

it('never lets an old answer replace a newer one', async () => {
  const waiting: ((a: Answer) => void)[] = []
  const t = setup(() => new Promise((done) => void waiting.push(done)))
  t.live.want('a', 0, ['REF'])
  t.live.want('b', 0, ['REF'])
  waiting[1]!(answer('new'))
  await settle()
  waiting[0]!(answer('old'))
  await settle()
  expect(t.got).toEqual(['REF'])
  expect(t.live.answer('REF')).toEqual(answer('new'))
})

it('drops an answer that nobody waits for any more', async () => {
  const t = setup()
  t.live.want('a', 0, ['REF'])
  t.live.want('a', 0, [])
  await settle()
  expect(t.got).toEqual([])
  expect(t.live.answer('REF')).toBeNull()
})

it('does not pass off the answer for the last scan as the one for this scan', async () => {
  const t = setup((scan) => (scan === 'a' ? Promise.resolve(answer('a')) : new Promise(() => {})))
  t.live.want('a', 0, ['REF'])
  await settle()
  t.live.want('b', 0, ['REF'])
  expect(t.live.answer('REF')).toBeNull()
})

it('tries again a little later after trouble', async () => {
  let fail = true
  const t = setup(async () => { if (fail) throw new Error('offline'); return answer('x') })
  t.live.want('a', 0, ['REF'])
  await settle()
  expect(t.got).toEqual(['failed REF'])
  fail = false
  await vi.advanceTimersByTimeAsync(6000)
  expect(t.got).toEqual(['failed REF', 'REF'])
})

it('waits twice as long after each failure, a minute at most, and starts short again after it has worked', async () => {
  const times: number[] = []
  let fail = true
  const t = setup(async () => { times.push(Date.now()); if (fail) throw new Error('offline'); return answer('x') })
  const gaps = () => times.slice(1).map((ms, i) => ms - times[i]!)
  t.live.want('a', 0, ['MESH'])
  await vi.advanceTimersByTimeAsync(400_000)
  expect(gaps().slice(0, 7)).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000])
  expect(times.length).toBeLessThan(11) // It was 80 times in as long.
  fail = false
  await vi.advanceTimersByTimeAsync(60_000)
  expect(t.live.answer('MESH')).toEqual(answer('x'))
  fail = true
  const before = times.length
  await vi.advanceTimersByTimeAsync(120_000) // A minute after it came it looks for a newer one, which fails.
  expect(gaps().slice(before - 1, before + 2)).toEqual([60_000, 5000, 10_000])
})

it('asks again at once when the connection is back, and only for what failed', async () => {
  const down = new Set(['REF'])
  const t = setup(async (_scan, _tilt, product) => { if (down.has(product)) throw new Error('offline'); return answer(product) })
  t.live.want('a', 0, ['REF', 'CLEAN'])
  await vi.advanceTimersByTimeAsync(40_000) // REF was asked for at 0, 5, 15 and 35 seconds.
  expect(t.asked.filter((a) => a.endsWith('REF'))).toHaveLength(4)
  down.clear()
  t.live.online()
  await settle()
  expect(t.asked.filter((a) => a.endsWith('REF'))).toHaveLength(5)
  expect(t.asked.filter((a) => a.endsWith('CLEAN'))).toHaveLength(1)
  expect(t.live.answer('REF')).toEqual(answer('REF'))
  await vi.advanceTimersByTimeAsync(300_000)
  expect(t.asked).toHaveLength(6) // And not once more when the old wait is over.
})

it('says when the scan is no longer held, and asks again if it is reported again', async () => {
  let held = false
  const t = setup(async () => (held ? answer('x') : null))
  t.live.want('a', 0, ['REF'])
  await settle()
  expect(t.got).toEqual(['gone a'])
  held = true
  t.live.want('a', 0, ['REF'])
  await settle()
  expect(t.got).toEqual(['gone a', 'REF'])
})

it('looks every minute for newer official products and grids, and only for those', async () => {
  const t = setup()
  t.live.want('a', 0, ['REF', 'TOPS', 'MESH', 'CLEAN'])
  await vi.advanceTimersByTimeAsync(61_000)
  expect(t.asked.slice(4)).toEqual(['a 0 TOPS', 'a 0 MESH'])
  t.live.want('a', 0, ['REF'])
  await vi.advanceTimersByTimeAsync(130_000)
  expect(t.asked).toHaveLength(6)
})

it('keeps what it has when looking for a newer one fails', async () => {
  let fail = false
  const t = setup(async () => { if (fail) throw new Error('offline'); return answer('x') })
  t.live.want('a', 0, ['MESH'])
  await settle()
  fail = true
  await vi.advanceTimersByTimeAsync(61_000)
  expect(t.live.answer('MESH')).toEqual(answer('x'))
})
