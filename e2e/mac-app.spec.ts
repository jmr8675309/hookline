import { expect, test, type ElectronApplication } from '@playwright/test'
import type { MenuItemConstructorOptions } from 'electron'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { menuTemplate } from '../src/main/menu'
import { freshProfile, launch } from './launch'

// How Hookline behaves as a desktop app. macOS is the main platform, and these run on any system.

const onMac = process.platform === 'darwin'

test('tells the system that it is a dark app, so that the title bar and the file dialogs are dark too', async () => {
  const { app, errors } = await launch(await freshProfile())
  expect(await app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors])).toEqual(['dark', true])
  expect(errors).toEqual([])
  await app.close()
})

/** A template without its functions, which cannot be handed to the main process. */
const plain = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.map(({ click: _click, submenu, ...item }) => ({ ...item, ...(Array.isArray(submenu) ? { submenu: plain(submenu) } : {}) }))

test('the menu bar is Hookline\'s own on a Mac and as it was elsewhere, and Electron can build the one for a Mac', async () => {
  const { app, errors } = await launch(await freshProfile())
  const bar = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()!.items.map((item) => item.label))
  expect(bar).toEqual(onMac ? ['Hookline', 'Edit', 'View', 'Window'] : ['File', 'Edit', 'View', 'Window'])
  // What a Mac gets, built by the Electron that runs here. An item whose role Electron does not know would have no name.
  const built = await app.evaluate(({ Menu }, template) => {
    type Items = ReturnType<typeof Menu.buildFromTemplate>['items']
    const names = (items: Items): unknown[] => items.flatMap((item) => (item.type === 'separator' ? [] : [item.label, ...(item.submenu ? [names(item.submenu.items)] : [])]))
    return names(Menu.buildFromTemplate(template).items)
  }, plain(menuTemplate('darwin', false, () => {})!))
  const [name, own, edit, editItems, view, viewItems, window, windowItems] = built as [string, string[], string, unknown[], string, string[], string, string[]]
  expect([name, edit, view, window]).toEqual(['Hookline', 'Edit', 'View', 'Window'])
  expect(own).toEqual(['About Hookline', 'Services', 'Hide Hookline', 'Hide Others', 'Show All', 'Quit Hookline'])
  expect(editItems).toEqual(expect.arrayContaining(['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Select All']))
  expect(viewItems).toEqual(['Reload', 'Toggle Developer Tools', 'Actual Size', 'Toggle Full Screen'])
  expect(windowItems).toEqual([onMac ? 'Close Window' : 'Close', 'Minimize', 'Zoom', 'Bring All to Front'])
  expect(errors).toEqual([])
  await app.close()
})

/** As choosing "About Hookline" in the menu bar. Only a Mac has that item, so elsewhere the page is told what the item tells it. */
const chooseAbout = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, Menu }) => {
    if (process.platform === 'darwin') Menu.getApplicationMenu()!.items[0]!.submenu!.items[0]!.click()
    else BrowserWindow.getAllWindows()[0]!.webContents.send('about:open', null)
  })

test('"About Hookline" in the menu bar opens Hookline\'s own About, with the line for bug reports', async () => {
  const { app, page, errors } = await launch(await freshProfile())
  const about = page.getByRole('dialog', { name: 'Hookline' })
  await expect(about).toBeHidden()
  await chooseAbout(app)
  await expect(about).toBeVisible()
  // The lines that are written when About opens, as after a press of the About button.
  await expect(page.getByTestId('about-system')).toContainText('For bug reports: Hookline ')
  await expect(page.getByTestId('about-scans')).not.toBeEmpty()
  // Chosen again while it is open, it stays as it is.
  await chooseAbout(app)
  await page.waitForTimeout(200)
  await expect(about).toBeVisible()
  await page.getByTestId('about-close').click()
  await expect(about).toBeHidden()
  await chooseAbout(app)
  await expect(about).toBeVisible()
  expect(errors).toEqual([])
  await app.close()
})

test('About from the menu bar opens over the disclaimer of a first start, which stays until it is answered', async () => {
  const { app, page, errors } = await launch(await freshProfile({ firstLaunch: true }))
  const disclaimer = page.getByRole('dialog', { name: 'Before you start', includeHidden: true })
  await expect(page.locator('#disclaimer')).toHaveJSProperty('open', true)
  await chooseAbout(app)
  await expect(page.locator('#about')).toHaveJSProperty('open', true)
  await page.getByTestId('about-close').click()
  await expect(page.locator('#about')).toHaveJSProperty('open', false)
  await expect(page.locator('#disclaimer')).toHaveJSProperty('open', true)
  await expect(disclaimer).toBeVisible()
  await page.getByRole('button', { name: 'I understand' }).click()
  await expect(page.locator('#disclaimer')).toHaveJSProperty('open', false)
  expect(errors).toEqual([])
  await app.close()
})

/** Makes every settings write of the main process take this long, or never end. A write ends with a rename. */
const slowWrites = (app: ElectronApplication, ms: number | 'never') =>
  app.evaluate((_electron, ms) => {
    const files = process.getBuiltinModule('node:fs/promises')
    const rename = files.rename
    files.rename = async (from, to) => {
      await new Promise((done) => ms !== 'never' && setTimeout(done, ms))
      return rename(from, to)
    }
    // The main process took `rename` by name, so it has to be told that it changed.
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }, ms)
const resize = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow, screen }) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: x + 40, y: y + 32, width: 1040, height: 640 })
  })

test('quitting a second time, as with Cmd+Q pressed twice, still waits for the settings to be written', async () => {
  const profile = await freshProfile()
  const { app } = await launch(profile)
  await slowWrites(app, 500)
  await resize(app)
  const [child, gone] = [app.process(), app.waitForEvent('close', { timeout: 20_000 })]
  try {
    // The first is held back while the page saves. The second finds nothing that holds it back.
    await app.evaluate(({ app }) => {
      app.quit()
      setTimeout(() => app.quit(), 150)
    }).catch(() => {})
    await gone
  } finally {
    child.kill()
  }
  const settings = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { window?: object; disclaimerAccepted?: boolean }
  expect(settings.window).toMatchObject({ width: 1040, height: 640, maximized: false })
  expect(settings.disclaimerAccepted).toBe(true)
  expect((await readdir(profile)).filter((name) => name.endsWith('.tmp'))).toEqual([])
})

test('a settings write that never ends cannot keep the app from quitting', async () => {
  const { app } = await launch(await freshProfile())
  await slowWrites(app, 'never')
  await resize(app)
  const started = Date.now()
  const [child, gone] = [app.process(), app.waitForEvent('close', { timeout: 20_000 })]
  try {
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    await gone
  } finally {
    child.kill()
  }
  // The window gives the page a moment, and quitting gives the writes a few seconds. Then it is over.
  expect(Date.now() - started).toBeLessThan(12_000)
})

/** As on every start but the first: the place of the window is saved already, so closing it writes nothing. */
const launchWithNothingToWrite = async () => {
  const profile = await freshProfile()
  const { app } = await launch(profile)
  await resize(app)
  const savedWidth = async () => (JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { window?: { width?: number } }).window?.width
  await expect.poll(savedWidth, { timeout: 10_000 }).toBe(1040)
  return app
}

// In the next two the window is not held back, so it goes and Electron goes on to 'will-quit' by itself, with
// no code of Hookline around it. A quit that is asked for while Electron is still sending that does nothing.
test('quitting ends the app after the page has crashed, with nothing left to write', async () => {
  const app = await launchWithNothingToWrite()
  const crashed = await app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    // As after the crash that Hookline does not reload from. That one shows a message, which a test must not.
    webContents.reload = () => {}
    return new Promise<boolean>((done) => {
      webContents.once('render-process-gone', () => done(webContents.isCrashed()))
      webContents.forcefullyCrashRenderer()
    })
  })
  expect(crashed).toBe(true)
  const [child, gone] = [app.process(), app.waitForEvent('close', { timeout: 20_000 })]
  try {
    await app.evaluate(({ app }) => app.quit()).catch(() => {})
    await gone
  } finally {
    child.kill()
  }
})

test('quitting a second time ends the app while the page is slow to save, with nothing left to write', async () => {
  const app = await launchWithNothingToWrite()
  const [child, gone] = [app.process(), app.waitForEvent('close', { timeout: 20_000 })]
  try {
    await app.evaluate(({ app, ipcMain }) => {
      // The word of the page that it has saved comes too late: the second quit has taken the window by then.
      ipcMain.removeHandler('page:saved')
      ipcMain.handle('page:saved', () => {})
      app.quit()
      app.quit()
    }).catch(() => {})
    await gone
  } finally {
    child.kill()
  }
})

test('the running app is called Hookline, as the menu bar of a Mac and the settings folder show it', async () => {
  const { app } = await launch(await freshProfile())
  expect(await app.evaluate(({ app }) => app.name)).toBe('Hookline')
  await app.close()
})

test('numbers are not set in a font that a Mac has only in bold, and the titles keep their look', async () => {
  const { app, page } = await launch(await freshProfile())
  const fontOf = (selector: string) => page.locator(selector).first().evaluate((node) => {
    const { fontFamily, fontWeight } = getComputedStyle(node)
    return `${fontWeight} ${fontFamily}`
  })
  // The reading under the pointer and the key hints of the product menu, at a normal weight.
  expect(await fontOf('output')).toBe('400 Bahnschrift, system-ui, sans-serif')
  expect(await fontOf('#product-list kbd')).toBe('400 Bahnschrift, system-ui, sans-serif')
  // Bold on every system, so the bold face is the right one there.
  expect(await fontOf('#about h1')).toBe('600 "DIN Alternate", Bahnschrift, system-ui, sans-serif')
  await app.close()
})
