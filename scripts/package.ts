/** Makes an app you can open with a double click, for the computer this runs on: `npm run package`. It lands in `dist/`. */
import { packager } from '@electron/packager'
import { execFileSync } from 'node:child_process'
import { copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const { version, contributors } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string; contributors: string[] }
/** `arm64` for Apple chips, `x64` for Intel. */
const arch = (process.argv[2] ?? process.arch) as 'arm64' | 'x64'
const isMac = process.platform === 'darwin'

/** The page and its map library are already bundled into `out`. Of h5wasm, only the part for modules is used. */
const NEEDED = ['/package.json', '/out', '/resources', '/node_modules/seek-bzip', '/node_modules/commander', '/node_modules/h5wasm/package.json', '/node_modules/h5wasm/LICENSE.txt', '/node_modules/h5wasm/dist/esm']
const isNeeded = (path: string) => NEEDED.some((n) => path === n || path.startsWith(`${n}/`) || n.startsWith(`${path}/`))

const [folder] = await packager({
  dir: root, out: join(root, 'dist'), overwrite: true, quiet: true,
  name: 'Hookline', executableName: isMac ? 'Hookline' : 'hookline', platform: process.platform as 'darwin' | 'win32' | 'linux', arch,
  // Every system wants its own kind of file. Linux takes none here.
  ...(process.platform === 'linux' ? {} : { icon: join(root, 'resources', isMac ? 'icon.icns' : 'icon.ico') }),
  appBundleId: 'app.hookline.viewer', appCategoryType: 'public.app-category.weather', darwinDarkModeSupport: true,
  appCopyright: `Copyright (c) 2026 ${contributors.join(' and ')}`, appVersion: version,
  asar: true, prune: false,
  ignore: (path) => path !== '' && !isNeeded(path),
  // These have to go with every copy, also when someone passes on only the app itself.
  extraResource: ['LICENSE', 'DISCLAIMER.md', 'THIRD_PARTY_LICENSES.md'].map((f) => join(root, f)),
})
if (!folder) throw new Error('Nothing was made. A Mac app can only be made on a Mac')

const app = join(folder, isMac ? 'Hookline.app' : process.platform === 'win32' ? 'hookline.exe' : 'hookline')
// Electron puts its own notices beside the app, where they get lost when only the app is passed on.
copyFileSync(join(folder, 'LICENSES.chromium.html'), join(isMac ? join(app, 'Contents/Resources') : join(folder, 'resources'), 'LICENSES.chromium.html'))

if (isMac) {
  // Apple chips only run signed apps. "-" signs it for this Mac without an Apple account.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
}
console.log(`Made ${app}`)
