import type { MenuItemConstructorOptions } from 'electron'
import { describe, expect, it } from 'vitest'
import { menuTemplate } from '../src/main/menu'

/** Every item as its role, else its label, else its type. A menu is followed by its items in brackets. */
const outline = (items: MenuItemConstructorOptions[]): unknown[] =>
  items.flatMap((item) => {
    const name = item.role ?? item.label ?? item.type
    return Array.isArray(item.submenu) ? [name, outline(item.submenu)] : [name]
  })
const flat = (items: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] =>
  items.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? flat(item.submenu) : [])])
const DEVELOPER = ['reload', 'forceReload', 'toggleDevTools']

describe('the menu bar', () => {
  it('is Hookline\'s own on macOS, without developer items or a Help menu in the finished app', () => {
    const menu = menuTemplate('darwin', true, () => {})!
    expect(outline(menu)).toEqual([
      'Hookline', ['About Hookline', 'separator', 'services', 'separator', 'hide', 'hideOthers', 'unhide', 'separator', 'quit'],
      'editMenu',
      'View', ['resetZoom', 'separator', 'togglefullscreen'],
      'windowMenu', ['close', 'minimize', 'zoom', 'separator', 'front'],
    ])
    const roles = flat(menu).map((item) => item.role as string | undefined)
    for (const role of [...DEVELOPER, 'help', 'about', 'appMenu', 'viewMenu', 'zoomIn', 'zoomOut']) expect(roles, role).not.toContain(role)
  })

  it('names the app with a capital letter, whatever package.json calls it', () => {
    const labels = flat(menuTemplate('darwin', true, () => {})!).map((item) => item.label).filter((label) => label !== undefined)
    expect(labels).toEqual(['Hookline', 'About Hookline', 'Hide Hookline', 'Quit Hookline', 'View'])
  })

  it('opens Hookline\'s own About from the first item, not the system\'s', () => {
    let opened = 0
    const about = flat(menuTemplate('darwin', true, () => opened++)!).find((item) => item.label === 'About Hookline')!
    expect(about.role).toBeUndefined()
    ;(about.click as () => void)()
    expect(opened).toBe(1)
  })

  it('keeps Reload and the developer tools while Hookline is being worked on', () => {
    const view = menuTemplate('darwin', false, () => {})!.find((item) => item.label === 'View')!
    expect(outline(view.submenu as MenuItemConstructorOptions[])).toEqual(['reload', 'toggleDevTools', 'separator', 'resetZoom', 'separator', 'togglefullscreen'])
  })

  it('is left as it is on Windows and Linux', () => {
    for (const platform of ['win32', 'linux'] as const) {
      for (const packaged of [true, false]) expect(menuTemplate(platform, packaged, () => {}), `${platform} ${packaged}`).toBeNull()
    }
  })
})
