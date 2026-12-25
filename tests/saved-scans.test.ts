import { expect, it } from 'vitest'
import { clearedText, savedText } from '../src/renderer/saved-scans'

it('says how much is saved in megabytes and scans', () => {
  expect(savedText({ bytes: 0, scans: 0 })).toBe('Nothing is saved right now.')
  expect(savedText({ bytes: 211_600_000, scans: 31 })).toBe('Saved right now: 212 MB in 31 scans.')
  expect(savedText({ bytes: 8_400_000, scans: 1 })).toBe('Saved right now: 8 MB in 1 scan.')
  expect(savedText({ bytes: 1014, scans: 1 })).toBe('Saved right now: less than 1 MB in 1 scan.')
  expect(savedText({ bytes: 1_999_000_000, scans: 412 })).toBe('Saved right now: 1,999 MB in 412 scans.') // As before the limit was lowered.
  // Only a part-written file is there: it takes room, and it is not a scan yet.
  expect(savedText({ bytes: 3_000_000, scans: 0 })).toBe('Saved right now: 3 MB in 0 scans.')
})

it('says what was removed, and what is there again already', () => {
  const none = { bytes: 0, scans: 0 }
  expect(clearedText({ bytes: 312_000_000, scans: 40 }, none)).toBe('Removed 312 MB.')
  expect(clearedText(none, none)).toBe('There was nothing to remove.')
  expect(clearedText({ bytes: 312_000_000, scans: 40 }, { bytes: 8_400_000, scans: 1 })).toBe('Removed 312 MB. Saved right now: 8 MB in 1 scan.')
})
