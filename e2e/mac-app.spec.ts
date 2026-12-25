import { expect, test } from '@playwright/test'
import { freshProfile, launch } from './launch'

// How Hookline behaves as a desktop app. macOS is the main platform, and these run on any system.

test('tells the system that it is a dark app, so that the title bar and the file dialogs are dark too', async () => {
  const { app, errors } = await launch(await freshProfile())
  expect(await app.evaluate(({ nativeTheme }) => [nativeTheme.themeSource, nativeTheme.shouldUseDarkColors])).toEqual(['dark', true])
  expect(errors).toEqual([])
  await app.close()
})
