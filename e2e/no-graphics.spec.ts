import { _electron, expect, test } from '@playwright/test'
import { freshProfile } from './launch'

test('a computer that cannot draw the map is told why', async () => {
  const app = await _electron.launch({
    args: ['.', '--disable-gpu', '--disable-software-rasterizer'],
    env: { ...process.env, HOOKLINE_USER_DATA: await freshProfile(), HOOKLINE_HIDDEN: '1' } as Record<string, string>,
  })
  const page = await app.firstWindow()
  await expect(page.locator('#notices')).toContainText('This computer cannot draw the map')
  await app.close()
})
