import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// The README is the only help a Mac user has on the way from the download to the first map.

const root = join(import.meta.dirname, '..')
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8').replaceAll('\r\n', '\n')
const readme = read('README.md')
/** The text under one heading, up to the next heading. */
const under = (heading: string) => readme.split(`\n${heading}\n`)[1]?.split(/\n#+ /)[0] ?? ''
/** One point of a list, with the lines that carry it on. */
const point = (text: string, start: string) => new RegExp(`^- ${start}.*(?:\\n  .*)*`, 'm').exec(text)?.[0].replace(/\n  /g, ' ') ?? ''

it('says which buttons open Hookline on a Mac the first time', () => {
  // The buttons and the hour are Apple's own: support.apple.com/en-us/102445 and
  // support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac
  const mac = point(under('### Open it the first time'), '\\*\\*Mac:\\*\\*')
  expect(mac).toContain('drag Hookline to Applications')
  // The first window has two buttons, and the wrong one throws the app away.
  expect(mac).toMatch(/\*\*Done\*\*, not \*\*Move to Trash\*\*/)
  for (const place of ['**System Settings**', '**Privacy & Security**', '**Security**']) expect(mac).toContain(place)
  // In order: the first window, then the button in the settings, then the same question again with the password.
  const order = ['**Done**', '**System Settings**', '**Open Anyway**', 'once more', 'password'].map((words) => mac.indexOf(words))
  expect(order.every((at) => at >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))
  // The button is only there for a while after the app was blocked.
  expect(mac).toMatch(/about\s+an hour/)
})

it('says what to send when the map is slow on a Mac, in the words the app uses', () => {
  const slow = point(under('### Good to know'), 'If the map moves slowly on your Mac')
  expect(slow).toContain('**About**')
  expect(slow).toContain('**For bug reports**')
  expect(read('src', 'renderer', 'index.html')).toMatch(/data-testid="about-open">About</)
  expect(read('src', 'renderer', 'system.ts') + read('src', 'core', 'system.ts')).toContain('For bug reports')
})

/**
 * The oldest macOS that an Electron runs on, by Electron's first version number. Electron's list of
 * breaking changes has "Removed: macOS 12 support" under 44.0: macOS 13 (Ventura) or later is needed
 * from 44 on, and nothing newer is taken away up to 45 (electronjs.org/docs/latest/breaking-changes).
 */
const OLDEST_MACOS: Record<number, number> = { 44: 13, 45: 13 }

it('names the oldest macOS that the Electron in use runs on', () => {
  const lock = JSON.parse(read('package-lock.json')) as { packages: Record<string, { version: string }> }
  const electron = Number(lock.packages['node_modules/electron']!.version.split('.')[0])
  const oldest = OLDEST_MACOS[electron]
  expect(oldest, `Electron ${electron} is new to this test. Look under "Breaking API Changes (${electron}.0)" on electronjs.org/docs/latest/breaking-changes for a macOS that it no longer runs on, add a line for ${electron} to OLDEST_MACOS, and change the macOS in the README if it moved.`).toBeDefined()
  const download = under('## Download')
  const macRows = download.split('\n').filter((line) => line.startsWith('|') && line.includes('.dmg'))
  expect(macRows).toHaveLength(2)
  for (const row of macRows) expect(row).toMatch(new RegExp(`macOS ${oldest}\\b.* or newer \\|`))
  // Where to look it up, and what happens on an older one.
  expect(download).toMatch(new RegExp(`About This Mac[^]*needs macOS ${oldest}\\b`))
})
