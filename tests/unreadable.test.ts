import { afterEach, expect, it, vi } from 'vitest'
import { UnreadableError, blameFile, errorOf, failureOf, forgetUnusable, isUnusable, unlessUnusable } from '../src/main/feeds/unreadable'

afterEach(forgetUnusable)

it('tells a bad file from a reader that ran out of memory or gave up, here and from a worker', () => {
  const blame = (error: unknown) => { try { return blameFile(error) } catch (e) { return e } }
  const outOfMemory = (() => { try { return new ArrayBuffer(2 ** 53 - 1) } catch (e) { return e } })()
  for (const stop of [outOfMemory, new WebAssembly.RuntimeError('unreachable')]) {
    expect(blame(stop)).toBe(stop)
    expect(errorOf(structuredClone(failureOf(stop)))).not.toBeInstanceOf(UnreadableError)
  }
  for (const bad of [new Error('GRIB file is cut off'), new RangeError('Offset is outside the bounds of the DataView'), 'odd']) {
    expect(blame(bad)).toBeInstanceOf(UnreadableError)
    expect(errorOf(structuredClone(failureOf(bad)))).toBeInstanceOf(UnreadableError)
  }
})

it('remembers only files that are no good, and not without end', async () => {
  const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(unlessUnusable('a', async () => { throw new Error('offline') })).rejects.toThrow('offline')
  expect(isUnusable('a')).toBe(false)
  for (let i = 0; i < 601; i++) expect(await unlessUnusable(`k${i}`, async () => { throw new UnreadableError('bad') })).toBeNull()
  expect([isUnusable('k0'), isUnusable('k1'), isUnusable('k600')]).toEqual([false, true, true])
  const read = vi.fn(async () => 1)
  expect(await unlessUnusable('k600', read)).toBeNull()
  expect(read).not.toHaveBeenCalled()
  warned.mockRestore()
})
