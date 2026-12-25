import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { colorOf, type Alert, type AlertKind } from '../src/core/alerts'
import type { AlertStatus } from '../src/shared/api'
import { countOf, KTLX, KVNX, openFake, sendAlerts, setSimple, setUnit } from './fake'
import { freshProfile, launch, pixelOf } from './launch'

const box = (x: number, y: number, s: number): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
const alert = (kind: AlertKind, more: Partial<Alert> = {}): Alert => ({
  id: `id-${kind}`, event: `event-${kind}`, replaces: [], kind, title: `${kind} title`, area: 'Some County, OK', facts: ['Hail: up to 1.75 in'], text: 'All of the text.\n\nSecond part.', instruction: 'Go inside.',
  sender: 'NWS Norman OK', sentMs: Date.now() - 60_000, endsMs: Date.now() + 25 * 60_000, rings: [box(-97, 35.5, 0.6)], ...more,
})
const open = (alerts: Alert[]) =>
  openFake({ sites: [KTLX, KVNX], last: 'KTLX', scans: { KTLX: { code: 130 }, KVNX: { code: 0 } }, alerts }, { waitFor: 'made-KTLX|REF|0' })
/** A list with more said about it than `sendAlerts` says, such as how many checks have failed since it came. */
const sendList = (app: ElectronApplication, alerts: Alert[], more: Partial<AlertStatus>) =>
  app.evaluate((_electron, { alerts, more }) => {
    ;(globalThis as unknown as { sendAlerts(status: object): void }).sendAlerts({ alerts, agoMs: 0, nowMs: Date.now(), atLeastMs: Date.now(), ...more })
  }, { alerts, more })
/**
 * A time as the page writes it: in the zone of this computer and with the short name of that zone, each as this
 * computer writes them. `day`: what stands before the time of another day, such as the day of the week.
 */
const written = (page: Page, ms: number, day?: Intl.DateTimeFormatOptions) =>
  page.evaluate(({ ms, day }) => {
    const zone = new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
    const time = `${new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ${zone}`
    return day ? `${new Date(ms).toLocaleDateString([], day)}${day.month ? ', ' : ' '}${time}` : time
  }, { ms, day })
const WEEKDAY = { weekday: 'short' } as const
const WEEKDAY_DATE = { weekday: 'short', month: 'short', day: 'numeric' } as const
/** Counts above 60, because the list itself shows a small sample of each color. The radar is on under all outlines. */
const rgb = (kind: AlertKind) => colorOf(kind).match(/\w\w/g)!.map((h) => parseInt(h, 16))
const at = async (page: Page, lon: number, lat: number) => {
  const b = (await page.locator('#map').boundingBox())!
  const p = pixelOf(lon, lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, b.width, b.height)
  return [b.x + p.x, b.y + p.y] as const
}

test('an outline is drawn, and a click inside it opens the full text', async () => {
  const { app, page, errors } = await open([alert('tornado')])
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBeGreaterThan(200)
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 1')
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  const panel = page.getByTestId('alerts')
  await expect(panel).toContainText('tornado title')
  await expect(panel).toContainText('25 min left')
  await expect(panel).toContainText('Hail: up to 1.75 in')
  await expect(panel).toContainText('Go inside.')
  await expect(panel).toContainText('Second part.')
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await page.mouse.click(...(await at(page, -95.5, 34)))
  await page.waitForTimeout(200)
  await expect(panel).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('overlapping warnings all open, most urgent first', async () => {
  const { app, page } = await open([alert('tornado'), alert('severe', { rings: [box(-97.2, 35.2, 1.5)] })])
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await expect(page.getByTestId('alert').locator('h3')).toHaveText(['tornado title', 'severe title'])
  await page.getByTestId('alerts-back').click()
  await expect(page.getByTestId('alert-item')).toHaveCount(2)
  // Each has a line in the color of its kind beside it, as its outline has on the map.
  for (const [i, kind] of (['tornado', 'severe'] as const).entries()) {
    const item = page.getByTestId('alert-item').nth(i)
    await expect(item).toHaveCSS('border-left-width', '3px')
    await expect(item).toHaveCSS('border-left-color', `rgb(${rgb(kind).join(', ')})`)
  }
  await app.close()
})

test('flood outlines are off until asked for, and any kind can be hidden', async () => {
  const { app, page } = await open([alert('severe'), alert('flood', { rings: [box(-98.6, 34.2, 0.6)] })])
  await expect.poll(() => countOf(app, page, rgb('severe'))).toBeGreaterThan(200)
  expect(await countOf(app, page, rgb('flood'))).toBeLessThan(60)
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('kind-flood').check()
  await expect.poll(() => countOf(app, page, rgb('flood'))).toBeGreaterThan(200)
  await page.getByTestId('kind-severe').uncheck()
  await expect.poll(() => countOf(app, page, rgb('severe'))).toBeLessThan(60)
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 1 +1 hidden')
  await app.close()
})

test('the bar and the list say how many warnings the switches keep out, in both views', async () => {
  const floods = [1, 2, 3].map((i) => alert('flood', { id: `flood-${i}`, event: `flood-${i}`, rings: [box(-98.6, 34.2, 0.2 * i)] }))
  const { app, page } = await open([alert('severe'), ...floods])
  const [button, hint] = [page.getByTestId('alerts-open'), page.getByTestId('alerts-hidden-count')]
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    await expect(button).toHaveText('Warnings 1 +3 hidden')
    await expect(hint).toBeVisible()
    await expect(hint).toHaveCSS('color', 'rgb(152, 156, 160)')
    expect(await hint.evaluate((e) => parseFloat(getComputedStyle(e).fontSize) < parseFloat(getComputedStyle(e.parentElement!).fontSize))).toBe(true)
    await button.click()
    await expect(page.getByTestId('alerts-hidden')).toHaveText('3 more are hidden: river and area flood. Tick a kind above to show them.')
    await page.getByTestId('kind-flood').check()
    await expect(button).toHaveText('Warnings 4')
    await expect(hint).toBeHidden()
    await expect(page.getByTestId('alerts-hidden')).toHaveCount(0)
    await page.getByTestId('kind-flood').uncheck()
    await page.keyboard.press('Escape')
  }
  await app.close()
})

test('the number on the bar and the top of the list are about the chosen radar, in both views', async () => {
  const far = (kind: AlertKind) => alert(kind, { id: `far-${kind}`, event: `far-${kind}`, title: `far ${kind}`, area: 'Far County, NY', rings: [box(-75, 42, 0.5)] })
  const { app, page } = await open([far('tornado'), alert('severe'), far('flood')])
  const [button, count] = [page.getByTestId('alerts-open'), page.getByTestId('alerts-open').locator('b')]
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    await expect(button).toHaveText('Warnings 1') // Not 2, and the flood that is switched off is far away as well.
    await expect(count).toHaveCSS('color', 'rgb(240, 241, 242)') // A tornado warning several states away gives no color.
    await button.click()
    await expect(page.getByTestId('alerts-near')).toHaveText('Within 286 miles of KTLX 1')
    await expect(page.getByTestId('alerts-far')).toHaveText('Elsewhere 1')
    await expect(page.getByTestId('alert-item').locator('strong')).toHaveText(['severe title', 'far tornado'])
    await expect(page.getByTestId('alerts-hidden')).toHaveText('1 more is hidden: river and area flood. Tick a kind above to show it.')
    await page.keyboard.press('Escape')
  }
  // The reach is given in the unit of distances that the full view has. It is the same reach, and the same warnings are near.
  await setSimple(page, false)
  for (const [unit, reach] of [['distance-km', '460 kilometers'], ['distance-nmi', '248 nautical miles']] as const) {
    await setUnit(page, unit)
    await expect(button).toHaveAttribute('title', `1 within ${reach} of KTLX, 1 elsewhere`)
    await expect(button).toHaveText('Warnings 1')
    await button.click()
    await expect(page.getByTestId('alerts-near')).toHaveText(`Within ${reach} of KTLX 1`)
    await expect(page.getByTestId('alert-item').locator('strong')).toHaveText(['severe title', 'far tornado'])
    await page.keyboard.press('Escape')
  }
  // The simple view keeps its miles.
  await setSimple(page, true)
  await expect(button).toHaveAttribute('title', '1 within 286 miles of KTLX, 1 elsewhere')
  await sendAlerts(app, [alert('tornado'), far('tornado')])
  await expect(button).toHaveText('Warnings 1')
  await expect(count).toHaveCSS('color', `rgb(${rgb('tornado').join(', ')})`)
  await app.close()
})

test('with no radar chosen every warning is elsewhere, and the bar gives no number for here', async () => {
  const { app, page } = await openFake({ sites: [KTLX, KVNX], last: null, scans: {}, alerts: [alert('tornado'), alert('flood')] })
  const button = page.getByTestId('alerts-open')
  await expect(button).toHaveText('Warnings 1 elsewhere +1 hidden')
  await expect(button.locator('b')).toHaveText('')
  await button.click()
  await expect(page.getByTestId('alerts-no-radar')).toHaveText('Choose a radar to see which warnings are near it.')
  await expect(page.getByTestId('alerts-far')).toHaveText('Elsewhere 1')
  await expect(page.getByTestId('alerts-near')).toHaveCount(0)
  await expect(page.getByTestId('alert-item')).toHaveCount(1)
  await app.close()
})

test('choosing one in the list goes there', async () => {
  const { app, page } = await open([alert('tornado', { rings: [box(-90, 40, 0.4)] })])
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBe(0)
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('alert-item').click()
  await expect.poll(() => countOf(app, page, rgb('tornado')), { timeout: 10_000 }).toBeGreaterThan(400)
  await app.close()
})

test('a warning leaves the map and the panel when its time is up, without a new list', async () => {
  const { app, page } = await open([alert('tornado', { endsMs: Date.now() + 9000 })])
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBeGreaterThan(200)
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await expect(page.getByTestId('alert')).toHaveCount(1)
  await expect.poll(() => countOf(app, page, rgb('tornado')), { timeout: 16_000 }).toBeLessThan(60)
  await expect(page.getByTestId('alert')).toHaveCount(0)
  await app.close()
})

test('it says so when warnings are out of date or never loaded', async () => {
  const { app, page } = await open([alert('tornado')])
  const notice = page.getByTestId('alert-notice')
  await expect(notice).toBeHidden()
  await sendAlerts(app, [alert('tornado')], 200_000)
  await expect(notice).toHaveText('Warnings were last updated 3 min ago. Newer ones may be missing.')
  await sendAlerts(app, [alert('tornado')], 1000)
  await expect(notice).toBeHidden()
  // One failed check is no news. Two in a row are, long before three minutes have passed.
  await sendList(app, [alert('tornado')], { agoMs: 55_000, missed: 1 })
  await expect(notice).toBeHidden()
  await sendList(app, [alert('tornado')], { agoMs: 62_000, missed: 2 })
  await expect(notice).toHaveText('Warnings were last updated 1 min ago. Newer ones may be missing.')
  await sendAlerts(app, [alert('tornado')], 1000)
  await expect(notice).toBeHidden()
  await sendAlerts(app, [alert('tornado')], 110_000) // Nothing heard about the checks at all.
  await expect(notice).toHaveText('Warnings were last updated 1 min ago. Newer ones may be missing.')
  await sendAlerts(app, [], null)
  await page.getByTestId('alerts-open').click()
  await expect(page.getByTestId('alerts-none')).toHaveText('Warnings have not loaded yet.')
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings')
  await app.close()
})

test('the panel always says when the list was last updated, in both views', async () => {
  const { app, page } = await open([alert('tornado')])
  const updated = page.getByTestId('alerts-updated')
  // With the short name of the zone, as every time on screen.
  const clock = (ms: number) => page.evaluate((ms) => `${new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ${new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value}`, ms)
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    const came = Date.now() - 20 * 60_000
    await sendAlerts(app, [alert('tornado')], 20 * 60_000)
    await page.getByTestId('alerts-open').click()
    await expect(updated).toHaveText(`Updated ${await clock(came)}`)
    await expect(updated).toBeInViewport({ ratio: 1 })
    await expect(updated).toHaveCSS('color', 'rgb(239, 176, 69)') // Late, so in the color of a caution.
    await page.getByTestId('alert-item').click()
    await expect(updated).toHaveText(`Updated ${await clock(came)}`)
    await sendAlerts(app, [alert('tornado')])
    await expect(updated).toHaveText(`Updated ${await clock(Date.now())}`)
    await expect(updated).toHaveCSS('color', 'rgb(152, 156, 160)')
    await page.keyboard.press('Escape')
  }
  await sendAlerts(app, [], null)
  await page.getByTestId('alerts-open').click()
  await expect(updated).toHaveText('Not loaded yet')
  await app.close()
})

test('no warnings is a clear 0, and not known yet is no number at all', async () => {
  const { app, page } = await open([])
  const count = page.getByTestId('alerts-open').locator('b')
  await expect(count).toHaveText('0')
  await expect(count).toHaveCSS('color', 'rgb(240, 241, 242)')
  await sendAlerts(app, [], null)
  await expect(count).toHaveText('')
  await sendAlerts(app, [alert('severe')])
  await expect(count).toHaveText('1')
  await expect(count).toHaveCSS('color', 'rgb(240, 241, 242)')
  await sendAlerts(app, [alert('tornado')])
  await expect(count).toHaveCSS('color', `rgb(${rgb('tornado').join(', ')})`)
  await app.close()
})

test('an update keeps the reader in the same warning, and says so', async () => {
  const { app, page } = await open([alert('tornado', { text: 'Long text. '.repeat(900) }), alert('severe')])
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  const panel = page.getByTestId('alerts')
  await expect(page.getByTestId('alert')).toHaveCount(2)
  await panel.evaluate((e) => { e.scrollTop = 300 })
  await sendAlerts(app, [alert('tornado', { id: 'v2', replaces: ['id-tornado'], title: 'Tornado Emergency', text: 'Long text. '.repeat(900) })])
  await expect(page.getByTestId('alert').locator('h3')).toHaveText(['Tornado Emergency'])
  await expect(page.getByTestId('alert-updated')).toContainText('while you had it open')
  expect(await panel.evaluate((e) => e.scrollTop)).toBe(300)
  await sendAlerts(app, [])
  await expect(page.getByTestId('alerts-ended')).toHaveText('No longer in effect: severe title (Some County, OK), Tornado Emergency (Some County, OK).')
  await app.close()
})

test('news about an open warning is in sight for someone who has scrolled, and the next one starts at its top', async () => {
  const long = { text: 'Long text. '.repeat(900) }
  const { app, page } = await open([alert('tornado', long), alert('severe', long)])
  const panel = page.getByTestId('alerts')
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await panel.evaluate((e) => { e.scrollTop = 350 })
  await sendAlerts(app, [alert('severe', long)]) // One of the two has ended.
  await expect(page.getByTestId('alert')).toHaveCount(1)
  await expect(page.getByTestId('alerts-ended')).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await expect(page.getByTestId('alert').locator('h3')).toBeInViewport({ ratio: 1 })
  await expect(page.getByTestId('alerts-ended')).toHaveCount(0)
  await panel.evaluate((e) => { e.scrollTop = 350 })
  await page.keyboard.press('Escape')
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('alert-item').first().click() // Last, because this moves the map.
  await expect(page.getByTestId('alert').locator('h3')).toBeInViewport({ ratio: 1 })
  await app.close()
})

test('a change of the PC clock takes no warning away, and does not add time to one', async () => {
  const { app, page } = await open([alert('tornado', { endsMs: Date.now() + 25 * 60_000 })])
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await expect(page.getByTestId('alert').locator('.ends')).toHaveText(/, 25 min left$/)
  await page.waitForTimeout(1500) // The map moves a little to make room for the panel.
  const whole = await countOf(app, page, rgb('tornado'))
  const move = (ms: number) => page.evaluate((ms) => { const real = Date.now.bind(Date); Date.now = () => real() + ms }, ms)
  await move(3_600_000)
  await expect(page.getByTestId('alert').locator('.ends')).toHaveText(/, may have ended$/, { timeout: 8000 })
  // It may have ended, so it is still there to be read and clicked, but dim, and not counted.
  // What is left of its color is the line beside the open text.
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBeLessThan(whole - 200)
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 0')
  await expect(page.getByTestId('alerts-open').locator('b')).toHaveCSS('color', 'rgb(240, 241, 242)')
  await move(-7_200_000)
  await expect(page.getByTestId('alert').locator('.ends')).toHaveText(/, 25 min left$/, { timeout: 8000 })
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBeGreaterThan(whole - 60)
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 1')
  await app.close()
})

test('when the PC wakes up the page is told the time at once, before any answer from the feed', async () => {
  const { app, page } = await launch(await freshProfile())
  await page.locator('body[data-ready="true"]').waitFor()
  const told = await app.evaluate(({ BrowserWindow, powerMonitor }) => {
    const contents = BrowserWindow.getAllWindows()[0]!.webContents
    const send = contents.send.bind(contents)
    const seen: { nowMs: number; atLeastMs: number }[] = []
    contents.send = (channel: string, ...args: unknown[]) => {
      if (channel === 'alerts:status') seen.push(args[0] as { nowMs: number; atLeastMs: number })
      send(channel, ...args)
    }
    // As the system says it. No answer can have come by the time these two lines are done.
    powerMonitor.emit('suspend')
    powerMonitor.emit('resume')
    return seen
  })
  expect(told).toHaveLength(1)
  expect(told[0]!.nowMs - told[0]!.atLeastMs).toBeLessThan(60_000) // Nothing was slept, so the two clocks still agree.
  await app.close()
})

test('several updates at once leave room for the text in a small window', async () => {
  const kinds: AlertKind[] = ['tornado', 'severe', 'flash', 'wind']
  const long = { title: 'Severe Thunderstorm Warning, destructive', area: 'Some County, OK; Another County, OK; A Third County, OK', text: 'Long text. '.repeat(300) }
  const { app, page } = await open(kinds.map((k) => alert(k, long)))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600))
  await page.waitForTimeout(500)
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await expect(page.getByTestId('alert')).toHaveCount(4)
  await sendAlerts(app, kinds.slice(1).map((k) => alert(k, { ...long, id: `${k}-2`, replaces: [`id-${k}`] })))
  await expect(page.getByTestId('alert-updated')).toHaveText(/^3 of these were updated while you had them open, the latest at /)
  await expect(page.getByTestId('alert').getByText(/^Updated at /)).toHaveCount(3)
  await expect(page.getByTestId('alerts-ended')).toHaveCount(1)
  const head = (await page.getByTestId('alerts').locator('header').boundingBox())!
  const panel = (await page.getByTestId('alerts').boundingBox())!
  expect(head.height).toBeLessThan(panel.height * 0.45)
  await app.close()
})

test('selected text and the place of the keyboard survive a new list', async () => {
  const { app, page } = await open([alert('tornado'), alert('severe')])
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('alert-item').nth(1).focus()
  await sendAlerts(app, [alert('wind'), alert('tornado'), alert('severe')])
  await expect(page.getByTestId('alert-item')).toHaveCount(3)
  await expect(page.getByTestId('alert-item').nth(2)).toBeFocused()
  const [wind, tornado, severe] = [alert('wind'), alert('tornado'), alert('severe')]
  await sendAlerts(app, [wind, tornado, severe])
  await page.getByTestId('alert-item').nth(2).click()
  await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector('[data-testid="alert"]')!))
  await sendAlerts(app, [tornado, alert('snow'), severe], 1000) // Changes, but not to the open one.
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 3')
  await page.waitForTimeout(6000)
  expect(await page.evaluate(() => getSelection()!.toString().length)).toBeGreaterThan(50)
  await app.close()
})

test('a warning without an outline says that it is not on the map', async () => {
  const sentMs = Date.now() - 3 * 86_400_000
  const { app, page } = await open([alert('tornado', { rings: [], sentMs })])
  await page.getByTestId('alerts-open').click()
  await expect(page.getByTestId('alert-item')).toContainText('not on the map')
  await page.getByTestId('alert-item').click()
  await expect(page.getByTestId('alert')).toContainText('not on the map')
  await expect(page.getByTestId('alert').locator('small')).toHaveText(`NWS Norman OK, sent ${await written(page, sentMs, WEEKDAY_DATE)}`) // Not today, so with its date.
  await app.close()
})

test('a changed outline replaces the old one, and text is never treated as a page', async () => {
  const { app, page, errors } = await open([alert('tornado')])
  await page.mouse.click(...(await at(page, -96.7, 35.8)))
  await sendAlerts(app, [alert('tornado', { text: '<img src=x onerror=alert(1)><b>Bold</b>', rings: [box(-98.5, 34.3, 0.5)] })])
  await expect(page.getByTestId('alert')).toContainText('<b>Bold</b>')
  expect(await page.getByTestId('alert').locator('img').count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.mouse.click(...(await at(page, -98.25, 34.55)))
  await expect(page.getByTestId('alert')).toHaveCount(1)
  expect(errors).toEqual([])
  await app.close()
})

test('over a past scan the panel says that the warnings are those of now, and closing it keeps the place of the keyboard', async () => {
  const past = [{ minutesOld: 40, code: 90 }, { minutesOld: 20, code: 100 }, { minutesOld: 1, code: 130 }]
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 130 } }, past, alerts: [alert('tornado')] }, { waitFor: 'made-KTLX|REF|0' })
  await page.getByTestId('alerts-open').click()
  const line = page.getByText('These are the warnings in effect now')
  await expect(line).toHaveCount(0)
  await page.keyboard.press(',')
  await page.locator('body[data-drawn="past-20|REF|loop"]').waitFor()
  await expect(line).toHaveCount(1)
  await page.getByTestId('loop-live').click()
  await expect(line).toHaveCount(0)
  await page.getByRole('button', { name: 'Close' }).first().focus()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('alerts-open')).toBeFocused()
  await app.close()
})

test('over a past scan the map itself says that the outlines are those of now, in both views', async () => {
  const past = [{ minutesOld: 40, code: 90 }, { minutesOld: 20, code: 100 }, { minutesOld: 1, code: 130 }]
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 130 } }, past, alerts: [alert('tornado'), alert('flood')] }, { waitFor: 'made-KTLX|REF|0' })
  const notice = page.getByTestId('alert-notice')
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    await expect(notice).toBeHidden()
    await page.keyboard.press(',')
    await page.locator('body[data-drawn="past-20|REF|loop"]').waitFor()
    await expect(page.getByTestId('alerts')).toBeHidden()
    await expect(notice).toHaveText('Warning outlines are those of now, not of the past scan on the map.')
    await expect(notice).toHaveCSS('color', 'rgb(152, 156, 160)') // Gray: a fact, not trouble.
    await sendAlerts(app, [alert('flood')]) // Switched off, so no outline is left.
    await expect(notice).toBeHidden()
    await sendAlerts(app, [alert('tornado'), alert('flood')])
    await expect(notice).toBeVisible()
    await page.getByTestId('loop-play').click() // A loop is the past as well.
    await expect(notice).toBeVisible()
    await page.getByTestId('loop-live').click()
    await expect(notice).toBeHidden()
  }
  await app.close()
})

test('the panel and the About text say which kinds are left out, in both views', async () => {
  const { app, page } = await open([alert('tornado')])
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    await page.getByTestId('alerts-open').click()
    await expect(page.getByTestId('alerts-not-shown')).toBeVisible()
    await expect(page.getByTestId('alerts-not-shown')).toContainText('does not show watches')
    await expect(page.getByTestId('alerts-not-shown')).toHaveCSS('margin-top', '8px') // Set apart from the last switch.
    await expect(page.getByTestId('alerts').getByText('Special marine', { exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await page.getByTestId('about-open').click()
    await expect(page.getByTestId('about-warnings')).toContainText('Look those up at weather.gov.')
    await expect(page.getByTestId('about-warnings').locator('a')).toHaveCount(0)
    await page.getByTestId('about-close').click()
  }
  await app.close()
})

test('a warning that has not started says when it starts, and its outline is dashed until then', async () => {
  const HOUR = 3_600_000
  const later = alert('flash', { startsMs: Date.now() + 26 * HOUR, endsMs: Date.now() + 40 * HOUR })
  const { app, page } = await open([later])
  await expect.poll(() => countOf(app, page, rgb('flash'))).toBeGreaterThan(100)
  await page.waitForTimeout(500)
  const dashed = await countOf(app, page, rgb('flash'))
  // One in effect along the very same line covers every dash: what counts now is on top.
  await sendAlerts(app, [later, alert('tornado')])
  await expect.poll(() => countOf(app, page, rgb('tornado'))).toBeGreaterThan(200)
  expect(await countOf(app, page, rgb('flash'))).toBeLessThan(dashed * 0.1)
  // The same outline once it has started: whole, so with more of its color. The map has not moved.
  await sendAlerts(app, [{ ...later, startsMs: Date.now() - 60_000 }])
  await expect.poll(() => countOf(app, page, rgb('flash'))).toBeGreaterThan(dashed * 1.4)
  await page.getByTestId('alerts-open').click()
  await expect(page.getByTestId('alert-item').locator('small')).toHaveText(/^Until /)
  await expect(page.getByTestId('alert-item')).toHaveCSS('border-left-style', 'solid')
  await sendAlerts(app, [later])
  const starts = `Starts ${await written(page, later.startsMs!, WEEKDAY)}` // Another day, so with its day of the week.
  await expect(page.getByTestId('alert-item').locator('small')).toHaveText(starts)
  await expect(page.getByTestId('alert-item')).toHaveCSS('border-left-style', 'dashed')
  await page.getByTestId('alert-item').click()
  await expect(page.getByTestId('alert').locator('.ends')).toHaveText(`${starts}, until ${await written(page, later.endsMs!, WEEKDAY_DATE)}`)
  await app.close()
})
