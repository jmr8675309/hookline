import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
/** The test files of the units: each names its conversion constants once at its top, with the source beside them. */
const FILES = [
  ['e2e', 'colors.spec.ts'],
  ['e2e', 'reading.spec.ts'],
  ['e2e', 'storms.spec.ts'],
  ['tests', 'card.test.ts'],
  ['tests', 'motion.test.ts'],
  ['tests', 'palettes.test.ts'],
  ['tests', 'products.test.ts'],
]
// The factors between miles, nautical miles, kilometers, knots, mph and m/s, exact or rounded. They all come from
// 1 mile = 1609.344 m and 1 nautical mile = 1852 m: NIST Special Publication 811 (2008), appendix B.8.
const FACTOR = /(?<![\d.])(1\.609344|1609\.344|1\.852|1852|0\.6213\d*|0\.5399\d*|0\.5144\d*|2\.2369\d*|1\.9438\d*|1\.1507\d*|0\.8689\d*)(?!\d)/
/** A line that gives a constant its name, as `const KM_PER_MILE = 1.609344` does. */
const NAMED = /^(export )?const [A-Z][A-Z_]* = /
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, (all) => all.replace(/[^\n]/g, '')).replace(/(^|[ \t])\/\/.*$/gm, '')

/** The lines of a file that convert with a bare number in place of a named constant. */
function bare(parts: string[]): string[] {
  const lines = withoutComments(readFileSync(join(root, ...parts), 'utf8')).split('\n')
  return lines.flatMap((line, i) => (FACTOR.test(line) && !NAMED.test(line) ? [`${parts.join('/')}:${i + 1} ${FACTOR.exec(line)![1]}`] : []))
}

it('finds a bare factor, and leaves a named constant and a comment alone', () => {
  expect(FACTOR.test('Math.round(rangeKm * 0.621371)')).toBe(true)
  expect(FACTOR.test('(35 * 1852) / 3600')).toBe(true)
  expect(FACTOR.test('toBeCloseTo(22.36936, 5)')).toBe(false)
  expect(NAMED.test('const KM_PER_MILE = 1.609344')).toBe(true)
  expect(withoutComments('a // 1 mile = 1609.344 m\n// 1852\n/* 1852\n m */ b')).toBe('a\n\n\n b')
})
it('the tests of the units convert with the named constants only', () => {
  expect(FILES.flatMap(bare)).toEqual([])
})
