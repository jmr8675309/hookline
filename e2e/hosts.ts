import type { ElectronApplication } from '@playwright/test'

/** Makes the map host refuse, or never answer, requests whose address matches. */
export const host = (app: ElectronApplication, how: 'works' | 'refuses' | 'hangs', part = 'openfreemap') =>
  app.evaluate(({ session }, { how, part }) => {
    session.defaultSession.webRequest.onBeforeRequest((d, done) => {
      const match = d.url.includes('openfreemap') && d.url.includes(part)
      if (!match || how === 'works') done({})
      else if (how === 'refuses') done({ cancel: true })
    })
  }, { how, part })
export const clearCache = (app: ElectronApplication) => app.evaluate(({ session }) => session.defaultSession.clearCache())
