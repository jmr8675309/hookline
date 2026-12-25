import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { render, unclear } from '../scripts/licenses'

const root = join(import.meta.dirname, '..')
const read = (name: string) => readFileSync(join(root, name), 'utf8').replaceAll('\r\n', '\n')

it('every library in the app has a license that asks only for credit', () => {
  expect(unclear(root)).toEqual([])
})
it('the list of licenses is up to date (npm run licenses)', () => {
  expect(read('THIRD_PARTY_LICENSES.md') === render(root)).toBe(true)
})
it('credits people that a library leaves out of its own license file', () => {
  for (const name of ['Matthew Francis', 'Rob Landley', 'Gary Court', 'Mike Bostock', 'CartoDB', 'Mathis Rosenhauer', 'The HDF Group']) expect(read('THIRD_PARTY_LICENSES.md')).toContain(name)
})
