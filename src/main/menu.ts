import type { MenuItemConstructorOptions } from 'electron'

/** Written out, so that the items do not depend on how the name is spelled in package.json. */
const NAME = 'Hookline'

/**
 * Hookline's own menu bar for macOS, where the bar is always on screen. Electron's stock menu
 * would show Reload and the developer tools in the finished app, and an About that knows
 * nothing of Hookline's credits. There is no Help menu: Hookline's help is in its About.
 *
 * Null on Windows and Linux: the menu there is hidden, and it stays as it is.
 * `openAbout` opens Hookline's own About in the window.
 */
export function menuTemplate(platform: NodeJS.Platform, packaged: boolean, openAbout: () => void): MenuItemConstructorOptions[] | null {
  if (platform !== 'darwin') return null
  const line: MenuItemConstructorOptions = { type: 'separator' }
  const forDevelopers: MenuItemConstructorOptions[] = packaged ? [] : [{ role: 'reload' }, { role: 'toggleDevTools' }, line]
  return [
    {
      label: NAME,
      submenu: [
        { label: `About ${NAME}`, click: () => openAbout() },
        line,
        { role: 'services' },
        line,
        { role: 'hide', label: `Hide ${NAME}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        line,
        { role: 'quit', label: `Quit ${NAME}` },
      ],
    },
    // On macOS, Cmd+C, Cmd+V, Cmd+A and Cmd+Z in a text box work only through this menu.
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...forDevelopers,
        // Zoom In and Zoom Out are left out: on a sharp screen each step makes the map draw many more pixels, and the
        // zoom is remembered. "Actual Size" stays, so that a copy that was zoomed before can be set back.
        { role: 'resetZoom' },
        line,
        { role: 'togglefullscreen' },
      ],
    },
    // Electron's own Window menu has no "Close Window" on macOS, because it expects one in a File menu.
    // Hookline has no File menu, so Cmd+W comes from here.
    { role: 'windowMenu', submenu: [{ role: 'close' }, { role: 'minimize' }, { role: 'zoom' }, line, { role: 'front' }] },
  ]
}
