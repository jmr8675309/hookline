import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const folder = join(import.meta.dirname, '../src/renderer')
const sheets = readdirSync(folder).filter((name) => name.endsWith('.css'))
/** Every `property: value` of the page's style sheets, without the comments. */
const declarations = sheets.flatMap((name) =>
  [...readFileSync(join(folder, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([\w-]+)\s*:\s*([^;{}]+)/g)].map(([, property, value]) => ({ name, property: property!, value: value!.trim() })))

// macOS comes with these two only as "DIN Alternate Bold" and "DIN Condensed Bold":
// https://support.apple.com/en-us/120414 (fonts included with macOS). A browser that is asked
// for such a family at a normal weight takes the face it has, so the text comes out bold.
const ONLY_BOLD = /DIN (Alternate|Condensed)/i
const isBold = (value: string) => /(^|\s)(bold|[6-9]00)(\s|$)/.test(value)

it('the font for numbers has a normal weight on a Mac', () => {
  const figures = declarations.filter((d) => d.property === '--figures')
  expect(figures).toHaveLength(1)
  expect(figures[0]!.value).not.toMatch(ONLY_BOLD)
  // Windows keeps the font it had, and every other system gets its own.
  expect(figures[0]!.value).toBe('Bahnschrift, system-ui, sans-serif')
})

it('a font that a Mac has only in bold is named only where the text is meant to be bold', () => {
  const named = declarations.filter((d) => ONLY_BOLD.test(d.value))
  for (const d of named) expect(d.property === 'font' && isBold(d.value), `${d.name}: ${d.property}: ${d.value}`).toBe(true)
})
