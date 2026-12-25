import { describe, expect, it } from 'vitest'
import { limiter } from '../src/main/limiter'
import { SizedCache } from '../src/main/sized-cache'

describe('SizedCache', () => {
  const cache = () => new SizedCache<string>(10, (s) => s.length)
  it('drops what was used longest ago', () => {
    const c = cache()
    c.set('a', '1234')
    c.set('b', '1234')
    c.get('a')
    c.set('c', '1234')
    expect(['a', 'b', 'c'].map((n) => c.get(n))).toEqual(['1234', undefined, '1234'])
  })
  it('counts a replaced value once, and keeps a new one that is too large', () => {
    const c = cache()
    for (let i = 0; i < 5; i++) c.set('a', '123456')
    c.set('b', '1234')
    expect(c.get('a')).toBe('123456')
    c.set('c', '123456789012')
    expect(['a', 'b', 'c'].map((n) => c.get(n))).toEqual([undefined, undefined, '123456789012'])
  })
  it('hands a value over, and no longer counts it', () => {
    const c = cache()
    c.set('a', '123456')
    expect(c.take('a')).toBe('123456')
    expect(c.take('a')).toBeUndefined()
    c.set('b', '123456')
    c.set('c', '1234')
    expect(['a', 'b', 'c'].map((n) => c.get(n))).toEqual([undefined, '123456', '1234'])
  })
  it('tells how much it holds, and gives up what was used longest ago down to a smaller size', () => {
    const c = cache()
    expect(c.size).toBe(0)
    c.set('a', '123')
    c.set('b', '123')
    c.set('c', '123')
    expect(c.size).toBe(9)
    c.get('a')
    c.trim(7)
    expect(c.size).toBe(6)
    expect(['a', 'b', 'c'].map((n) => c.get(n))).toEqual(['123', undefined, '123'])
    c.trim(6)
    expect(c.size).toBe(6)
    c.trim(-1) // Also the newest one.
    expect(c.size).toBe(0)
    expect(c.get('c')).toBeUndefined()
  })
  it('gives up only what it is told may go, the oldest of that first', () => {
    const c = cache()
    for (const [name, value] of [['a', 'new'], ['b', 'old'], ['c', 'old']] as const) c.set(name, value)
    c.trim(7, (value) => value === 'old')
    expect(c.size).toBe(6)
    expect(['a', 'b', 'c'].map((n) => c.get(n))).toEqual(['new', undefined, 'old'])
    c.trim(0, (value) => value === 'old')
    expect(c.size).toBe(3) // Not down to the size asked for: the rest may not go.
    expect(c.get('a')).toBe('new')
  })
})

describe('limiter', () => {
  it('runs only so many at once, all of them in the end, also after a failure', async () => {
    const turn = limiter(2)
    let [running, most] = [0, 0]
    const run = (n: number) => turn(async () => {
      most = Math.max(most, ++running)
      await new Promise((done) => setTimeout(done, 1))
      running--
      if (n === 1) throw new Error('failed')
      return n
    }).catch(() => -1)
    expect(await Promise.all([0, 1, 2, 3, 4, 5].map(run))).toEqual([0, -1, 2, 3, 4, 5])
    expect(most).toBe(2)
    expect(await Promise.all([6, 7, 8].map(run))).toEqual([6, 7, 8])
    expect(most).toBe(2)
  })
})
