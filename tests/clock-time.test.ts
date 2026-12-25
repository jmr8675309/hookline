import { afterEach, expect, it, vi } from 'vitest'
import { clockTime } from '../src/renderer/clock-time'

afterEach(() => void vi.restoreAllMocks())

const NOW = new Date(2026, 4, 20, 15, 30).getTime()
const HOUR = 3_600_000

it('writes a time of today without its date, and any other with it', () => {
  const today = NOW - 2 * HOUR
  const before = NOW - 30 * HOUR
  expect(clockTime(today, NOW)).toBe(new Date(today).toLocaleString([], { hour: 'numeric', minute: '2-digit' }))
  expect(clockTime(before, NOW)).toBe(new Date(before).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
  expect(clockTime(before, NOW)).not.toBe(clockTime(before, before))
  // A minute before midnight is yesterday, however little time has passed.
  const midnight = new Date(2026, 4, 20).getTime()
  expect(clockTime(midnight - 60_000, midnight + 60_000)).toBe(new Date(midnight - 60_000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))
})

it('says nothing for a time that is not known, and does not throw', () => {
  expect(clockTime(NaN, NOW)).toBe('')
  expect(clockTime(Infinity, NOW)).toBe('')
})

it('does not make a new formatter for every time', () => {
  clockTime(NOW, NOW) // The pair may still have to be made.
  const made = vi.spyOn(Intl, 'DateTimeFormat')
  const toLocale = vi.spyOn(Date.prototype, 'toLocaleString')
  for (let i = 0; i < 144; i++) clockTime(NOW - i * HOUR, NOW)
  expect(made).not.toHaveBeenCalled()
  expect(toLocale).not.toHaveBeenCalled()
})
