import { expect, test, type ElectronApplication } from '@playwright/test'
import type { MenuItemConstructorOptions } from 'electron'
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
