import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = join(import.meta.dirname, '..')
const json = (name: string) => JSON.parse(readFileSync(join(root, name), 'utf8')) as { name?: string; productName?: string }

// Electron takes the app's name from package.json, and prefers `productName` over `name`:
// https://www.electronjs.org/docs/latest/api/app#appgetname. The menu bar of a Mac and the
// folder for settings are named after it.
it('the running app has the same name as the download: Hookline, with a capital letter', () => {
  expect(json('package.json').productName).toBe('Hookline')
  expect(json('package.json').productName).toBe(json('electron-builder.json').productName)
  // npm wants this one in lowercase, and the installer names its folder after it.
  expect(json('package.json').name).toBe('hookline')
})
