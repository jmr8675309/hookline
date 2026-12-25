/** Makes the file that people download, from what `npm run package` made: `npm run installer`. */
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const arch = process.argv[2] ?? process.arch
const isMac = process.platform === 'darwin'
const made = join(root, 'dist', `Hookline-${process.platform}-${arch}`)
execFileSync(process.execPath, [
  join(root, 'node_modules/electron-builder/cli.js'), isMac ? '--mac' : '--win', `--${arch}`,
  '--prepackaged', isMac ? join(made, 'Hookline.app') : made, '--publish', 'never',
], { cwd: root, stdio: 'inherit' })
