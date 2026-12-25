/** Writes THIRD_PARTY_LICENSES.md from the installed libraries. Run with `npm run licenses`. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Licenses that ask only for credit. Anything else has to be looked at by a person first. */
const FINE = new Set(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', '(MIT OR Apache-2.0)'])

/**
 * Looked at one by one. h5wasm: NIST's own terms and the HDF5 license, both only ask for credit.
 * The SZIP code built into it is libaec (BSD-2-Clause), which its license file leaves out, so its text is in `licenses/`.
 */
const READ: Record<string, string> = { h5wasm: 'SEE LICENSE IN LICENSE.txt' }

interface Locked { version: string; license?: string; dev?: boolean; optional?: boolean }
const json = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const unix = (text: string) => text.replaceAll('\r\n', '\n').trim()
/** Longer than any fence inside the text. */
const block = (text: string) => `\`\`\`\`text\n${unix(text)}\n\`\`\`\``

/** Every library that the finished app needs, with the ones they need in turn. */
export function shipped(root: string): { name: string; version: string; license: string; folder: string }[] {
  const packages = json(join(root, 'package-lock.json')).packages as Record<string, Locked>
  return Object.entries(packages)
    .filter(([path, p]) => path !== '' && !p.dev)
    .map(([path, p]) => ({ name: path.slice(path.lastIndexOf('node_modules/') + 13), version: p.version, license: p.license ?? 'none given', folder: join(root, path) }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export const unclear = (root: string) => shipped(root).filter((p) => !FINE.has(p.license) && READ[p.name] !== p.license).map((p) => `${p.name}: ${p.license}`)

function licenseText(folder: string): string {
  const files = readdirSync(folder)
  const file = files.find((f) => /^(licen[sc]e|copying)/i.test(f))
  if (file) return readFileSync(join(folder, file), 'utf8')
  const readme = files.find((f) => /^readme/i.test(f))
  const part = readme && /^#+ *licen[sc]e[^\n]*\n([\s\S]*)/im.exec(unix(readFileSync(join(folder, readme), 'utf8')))?.[1]
  if (!part) throw new Error(`No license text in ${folder}`)
  return part
}

export function render(root: string): string {
  const all = shipped(root)
  const electron = json(join(root, 'node_modules/electron/package.json')) as { version: string }
  const head = (file: string) => /\/\*[\s\S]*?\*\//.exec(readFileSync(join(root, 'node_modules/seek-bzip/lib', file), 'utf8'))![0]
  return `${unix(`
# Third-party licenses

Hookline itself is under the [MIT License](LICENSE). It uses the work below, which keeps its own licenses.
\`npm run licenses\` writes this file from the installed libraries, so do not edit it by hand. The notes are in \`scripts/licenses.ts\`.
A copy of this file has to go with every copy of the app.

## Needs attention

**seek-bzip (unpacks radar files) has an unclear history.** Its authors publish it under the MIT License. Their files say it is
based on micro-bunzip by Rob Landley, and [version 4.1 of that](https://landley.net/code/bunzip-4.1.c) says it is under the
LGPLv2. The same author now also publishes his bzip2 code
[in Toybox](https://landley.net/toybox/license.html) under 0BSD, which asks for nothing. We found no statement that connects the
JavaScript version to those terms.

## Map, fonts and data

These are loaded from the internet while the app runs. They are not part of this repository.

| What | Who | Terms |
|---|---|---|
| Map data | [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL. Credited on the map |
| Map tiles | [OpenMapTiles](https://openmaptiles.org/) and [OpenFreeMap](https://openfreemap.org/) | Code BSD-3-Clause and MIT, design [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Credited on the map |
| Map design | [Dark Matter](https://github.com/openmaptiles/dark-matter-gl-style), copyright 2024 MapTiler.com and OpenMapTiles contributors, 2015 CartoDB Inc. Made from CartoDB Basemaps by Stamen and Paul Norman ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)) | Code BSD-3-Clause, design [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Hookline changes the colors of roads, borders and labels |
| Map relief | [Natural Earth](https://www.naturalearthdata.com/) | Public domain |
| Map letters | [Noto Sans](https://fonts.google.com/noto) | SIL Open Font License 1.1 |
| Radar, satellite and warnings | NOAA (National Weather Service, NSSL and the GOES satellites), partly through Unidata and the NOAA Open Data Dissemination program | Open data. NOAA asks for credit, for no suggestion that it endorses the app, and that changed data is not shown as its own |

## Electron

The app runs on [Electron](https://www.electronjs.org/) ${electron.version} (MIT), which contains Chromium and Node.js. Some of their parts, such as
FFmpeg and WebKit, are under the LGPL or other licenses. Electron comes with a file named \`LICENSES.chromium.html\` that lists them
all. That file has to go with every copy of the app too.

${block(readFileSync(join(root, 'node_modules/electron/LICENSE'), 'utf8'))}

## Libraries in the app

| Library | Version | License |
|---|---|---|
${all.map((p) => `| ${p.name} | ${p.version} | ${p.license} |`).join('\n')}

${all.map((p) => `### ${p.name}\n\n${block(licenseText(p.folder))}`).join('\n\n')}

### seek-bzip: credits inside its files

${block(head('index.js'))}

${block(head('crc32.js'))}

### h5wasm: libaec, which its license file leaves out

${block(readFileSync(join(root, 'licenses/libaec.txt'), 'utf8'))}

## Tools for building and testing

These are not part of the finished app.

| Tool | License |
|---|---|
${Object.keys(json(join(root, 'package.json')).devDependencies).filter((n) => n !== 'electron').map((n) => `| ${n} | ${json(join(root, 'node_modules', n, 'package.json')).license} |`).join('\n')}

Among the tools they need in turn, lightningcss is under the MPL-2.0 and caniuse-lite under CC BY 4.0. None is under the GPL.
`)}\n`
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = join(import.meta.dirname, '..')
  const odd = unclear(root)
  if (odd.length > 0) throw new Error(`Look at these licenses first: ${odd.join(', ')}`)
  writeFileSync(join(root, 'THIRD_PARTY_LICENSES.md'), render(root))
}
