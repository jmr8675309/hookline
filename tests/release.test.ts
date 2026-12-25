import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

// A release is made by a tag. The tag's build checks the version and looks for the notes, but only on GitHub and
// only once the tag is pushed. These are the same things, checked before that: every place that names the
// version has to name the same one.

const root = join(import.meta.dirname, '..')
const read = (...path: string[]) => readFileSync(join(root, ...path), 'utf8').replaceAll('\r\n', '\n')
const json = <T>(...path: string[]) => JSON.parse(read(...path)) as T
const { version } = json<{ version: string }>('package.json')
/** The files of a release, as electron-builder.json names them. */
const builder = json<{ nsis: { artifactName: string }; mac: { artifactName: string } }>('electron-builder.json')
const files = [
  builder.nsis.artifactName.replace('${version}', version),
  ...['arm64', 'x64'].map((arch) => builder.mac.artifactName.replace('${version}', version).replace('${arch}', arch)),
]
/** Where GitHub keeps a file of the release that the tag `v` plus the version makes. */
const link = (file: string) => `https://github.com/jmr8675309/hookline/releases/download/v${version}/${file}`
/** The links of a page that lead to a file of some release. */
const downloads = (page: string) => [...page.matchAll(/https:\/\/github\.com\/jmr8675309\/hookline\/releases\/download\/[^)\s]+/g)].map((m) => m[0]).sort()

it('knows the three files of a release', () => {
  expect(version).toMatch(/^\d+\.\d+\.\d+$/)
  expect(files).toEqual([`Hookline-${version}-Windows-Setup.exe`, `Hookline-${version}-Mac-arm64.dmg`, `Hookline-${version}-Mac-x64.dmg`])
})

it('the lock file names the same version, or `npm ci` on GitHub stops', () => {
  const lock = json<{ version: string; packages: Record<string, { version: string }> }>('package-lock.json')
  expect(lock.version).toBe(version)
  expect(lock.packages['']!.version).toBe(version)
})

it('the version has its notes, which link to its own three files and to no other version\'s', () => {
  expect(existsSync(join(root, 'docs', 'releases', `${version}.md`))).toBe(true)
  const notes = read('docs', 'releases', `${version}.md`)
  expect(downloads(notes)).toEqual(files.map(link).sort())
  // The safety line and the note that this is not an official source lead every release.
  expect(notes.startsWith('> [!CAUTION]\n> **EXPERIMENTAL. NOT FOR SAFETY DECISIONS. FOLLOW OFFICIAL NWS WARNINGS.**\n')).toBe(true)
  expect(notes).toContain('not affiliated with or endorsed by NOAA or the National Weather Service')
})

it('the README names the version and links to its three files', () => {
  const readme = read('README.md')
  expect(readme).toContain(`>Version ${version} &nbsp;`)
  expect(downloads(readme)).toEqual(files.map(link).sort())
})
