import { expect, test, type Page } from '@playwright/test'
import { colorAt, PALETTES } from '../src/core/colors'
import { asked, changeAnswer, countOf, KTLX, KVNX, openFake, sendAlerts, sendStatus, sendStorms, scanInfo, setFeed, tiltTo, pick } from './fake'

const dbz = (code: number) => (code - 66) / 2
const color = (code: number) => colorAt(PALETTES.REF, dbz(code))
const [OLD, MIDDLE, NEWEST] = [110, 150, 210]
const past = [{ minutesOld: 40, code: OLD }, { minutesOld: 20, code: MIDDLE }, { minutesOld: 1, code: NEWEST }]
const open = (more: object[] = past) =>
  openFake({ sites: [KTLX, KVNX], last: 'KTLX', scans: { KTLX: { code: NEWEST }, KVNX: { code: OLD } }, past: more as typeof past }, { waitFor: 'made-KTLX|REF|0' })
const drawn = (page: Page, what: string) => page.locator(`body[data-drawn="${what}"]`).waitFor()

test('stepping back shows the older scan, clearly marked as past, and Newest returns', async () => {
  const { app, page, errors } = await open()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  expect(await countOf(app, page, color(MIDDLE))).toBeGreaterThan(100_000)
  await expect(page.getByTestId('scan-age')).toHaveText('PAST: 20 min old')
  await page.keyboard.press(',')
  await drawn(page, 'past-40|REF|loop')
  await expect(page.getByTestId('scan-age')).toHaveText('PAST: 40 min old')
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2)
  await expect(page.getByTestId('readout')).toContainText(`${dbz(OLD).toFixed(1)} dBZ`)
  await page.getByTestId('loop-live').click()
  await expect(page.getByTestId('scan-age')).toHaveText('1 min old')
  await expect.poll(() => countOf(app, page, color(NEWEST))).toBeGreaterThan(100_000)
  await expect(page.getByTestId('loop-live')).toBeDisabled()
  expect(errors).toEqual([])
  await app.close()
})

test('Space plays all scans and pauses, also after a click on a button', async () => {
  const { app, page } = await open()
  await pick(page, 'REF')
  await page.keyboard.press(' ')
  await expect(page.getByTestId('loop-play')).toHaveText('Pause')
  const seen = new Set<string>()
  await expect.poll(async () => seen.add(await page.getByTestId('scan-age').innerText()).size, { intervals: [40], timeout: 8000 }).toBe(3)
  await page.keyboard.press(' ')
  await expect(page.getByTestId('loop-play')).toHaveText('Play')
  const at = await page.getByTestId('scan-age').innerText()
  await page.waitForTimeout(1500)
  expect(await page.getByTestId('scan-age').innerText()).toBe(at)
  await app.close()
})

test('a new scan during play turns the one on screen into a past one', async () => {
  const { app, page } = await open()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await expect(page.getByTestId('loop-note')).toHaveText('39 min')
  await page.keyboard.press('.')
  await expect(page.getByTestId('loop-live')).toBeDisabled()
  await page.keyboard.press(' ')
  await expect(page.getByTestId('scan-age')).toHaveText('1 min old') // The loop rests on the newest one.
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-newer' } })
  await page.waitForTimeout(200) // So that it has arrived before the pause.
  await page.keyboard.press(' ')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await expect(page.getByTestId('loop-live')).toBeEnabled()
  await app.close()
})

test('after a click on a box, a tilt or a warning, Space plays the loop and changes nothing else', async () => {
  const { app, page } = await open()
  const play = page.getByTestId('loop-play')
  const space = async () => {
    await page.keyboard.press(' ')
    await expect(play).toHaveText('Pause')
    await page.keyboard.press(' ')
    await expect(play).toHaveText('Play')
  }
  await sendAlerts(app, [{
    id: 'w', event: 'w', replaces: [], kind: 'tornado', title: 'Tornado Warning', area: 'Somewhere', facts: [], text: '', instruction: '', sender: 'NWS',
    sentMs: Date.now(), endsMs: Date.now() + 3_600_000, rings: [[[-97, 35], [-96, 35], [-96, 36], [-97, 35]]],
  }])
  await page.getByTestId('alerts-open').click()
  const box = page.getByTestId('kind-tornado')
  await box.click()
  await box.click()
  await space()
  await expect(box).toBeChecked()
  const label = page.getByTestId('alerts').getByText('Tornado', { exact: true })
  await label.click()
  await label.click()
  await space()
  await expect(box).toBeChecked()
  await page.getByTestId('alert-item').click()
  await space()
  await expect(page.getByTestId('alert')).toHaveCount(1)
  await tiltTo(page, 1)
  await space()
  await page.getByTestId('about-open').click()
  await page.getByTestId('about-close').click()
  await expect(page.getByTestId('about-open')).not.toBeFocused()
  await space()
  await expect(page.locator('#about')).toBeHidden()
  await app.close()
})

test('storms stay on the newest scan until there are past scans to play', async () => {
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: NEWEST } }, past, listFails: true }, { waitFor: 'made-KTLX|REF|0' })
  const storm = { id: 'A1', lat: 34.6, lon: -98.2, movement: null, forecast: [], details: null }
  await sendStorms(app, { site: 'KTLX', storms: [storm] })
  await page.getByTestId('storms-open').click()
  const off = page.getByText('Storms are off the map')
  await page.keyboard.press(' ')
  await expect(page.getByTestId('loop-play')).toHaveText('Pause')
  await page.waitForTimeout(1000)
  await expect(off).toHaveCount(0)
  await app.evaluate(() => { (globalThis as unknown as { feed: { listFails: boolean } }).feed.listFails = false })
  await expect(off).toHaveCount(1, { timeout: 8000 })
  await expect(page.getByTestId('scan-age')).toHaveText('1 min old')
  await page.keyboard.press('.') // The loop rests on the newest scan, so there is nothing after it.
  await expect(page.getByTestId('loop-play')).toHaveText('Play')
  await expect(off).toHaveCount(0)
  await app.close()
})

test('the keyboard can switch a box and keeps its place when things are redrawn', async () => {
  const { app, page } = await open()
  await page.getByTestId('storms-open').focus()
  await page.keyboard.press('Enter')
  await page.getByTestId('storms-close').focus()
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('part-tracks')).toBeFocused()
  await page.keyboard.press(' ')
  await expect(page.getByTestId('part-tracks')).not.toBeChecked()
  await expect(page.getByTestId('part-tracks')).toBeFocused()
  await expect(page.getByTestId('loop-play')).toHaveText('Play')
  await page.getByTestId('tilt-open').focus()
  await page.keyboard.press('Enter')
  await page.getByTestId('tilt-1').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('tilt-1')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('tilt-open')).toHaveText('Tilt 1.5°')
  await expect(page.getByTestId('tilt-open')).toBeFocused()
  await app.close()
})

test('marks sit at their times, a click picks the nearest, and broken scans are counted', async () => {
  const { app, page } = await open([{ minutesOld: 101, code: OLD }, { minutesOld: 41, code: MIDDLE, broken: true }, { minutesOld: 21, code: MIDDLE }, { minutesOld: 1, code: NEWEST }])
  await page.keyboard.press(',')
  await drawn(page, 'past-21|REF|loop')
  await expect(page.getByTestId('loop-note')).toHaveText('1 h 40 min, 1 missing')
  const track = page.getByTestId('loop-track')
  // What a screen reader says of the mark: its time, with the zone.
  const zone = await page.evaluate(() => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(Date.now() - 21 * 60_000).find((p) => p.type === 'timeZoneName')!.value)
  expect((await track.getAttribute('aria-valuetext'))!.endsWith(` ${zone}`)).toBe(true)
  const lefts = await track.locator('i').evaluateAll((marks) => marks.map((m) => Math.round(parseFloat((m as HTMLElement).style.left))))
  expect(lefts).toEqual([0, 60, 80, 100])
  const box = (await track.boundingBox())!
  await page.mouse.click(box.x + box.width * 0.2, box.y + 10)
  await drawn(page, 'past-101|REF|loop')
  await page.mouse.click(box.x + box.width * 0.62, box.y + 10) // The broken one cannot be chosen.
  await drawn(page, 'past-21|REF|loop')
  await app.close()
})

test('another product keeps the past scan on screen', async () => {
  const { app, page } = await open()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await page.keyboard.press('2')
  await drawn(page, 'past-20|CLEAN|loop')
  await expect(page.getByTestId('scan-age')).toHaveText('PAST: 20 min old')
  await tiltTo(page, 1)
  await expect.poll(() => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked.includes('past-20 CLEAN 1.5'))).toBe(true)
  await app.close()
})

test('a new scan does not pull you away from a past one', async () => {
  const { app, page } = await open()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-NEW' } })
  await page.waitForTimeout(600)
  await expect(page.getByTestId('scan-age')).toHaveText('PAST: 20 min old')
  await app.close()
})

test('another radar ends the loop', async () => {
  const { app, page } = await open()
  await page.keyboard.press(' ')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await app.evaluate(() => { (globalThis as any).feed.last = 'KVNX' })
  const box = (await page.locator('#map').boundingBox())!
  const { pixelOf } = await import('./launch')
  const p = pixelOf(KVNX.lon, KVNX.lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await page.mouse.click(box.x + p.x, box.y + p.y)
  await drawn(page, 'made-KVNX|REF|0')
  await expect(page.getByTestId('loop-play')).toHaveText('Play')
  await page.waitForTimeout(800)
  await expect(page.locator('body')).toHaveAttribute('data-drawn', 'made-KVNX|REF|0')
  await expect(page.getByTestId('scan-age')).not.toContainText('PAST')
  await app.close()
})

test('after Newest, a past picture does not stay under the present', async () => {
  const { app, page } = await open()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await changeAnswer(app, 'REF', { delayMs: 3000, code: NEWEST })
  await page.getByTestId('loop-live').click()
  await expect(page.getByTestId('message-0')).toHaveText('Loading', { timeout: 1500 })
  expect(await countOf(app, page, color(MIDDLE))).toBe(0)
  await drawn(page, 'made-KTLX|REF|0')
  await expect(page.getByTestId('message-0')).toBeHidden()
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await changeAnswer(app, 'REF', { fails: true })
  await page.getByTestId('loop-live').click()
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.')
  await page.waitForTimeout(800)
  expect(await page.getByTestId('message-0').textContent()).toBe('Could not load this picture. Trying again.') // Without waiting for the next try.
  await expect(page.getByTestId('scan-age')).toHaveText('')
  await app.close()
})

const storm = (fromDeg: number, knots: number) => ({ id: 'A1', lat: 34.6, lon: -98.2, movement: { fromDeg, knots }, forecast: [], details: null })

test('wind inside storms of a past scan uses the movement of its own time', async () => {
  const motions = { 'past-20': { fromDeg: 270, ms: 10 }, 'past-40': 'fails' as const }
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: NEWEST } }, past, motions }, { waitFor: 'made-KTLX|REF|0' })
  await page.keyboard.press(',')
  await drawn(page, 'past-20|REF|loop')
  await page.waitForTimeout(300)
  expect((await asked(app)).filter((a) => a.startsWith('motion'))).toEqual([]) // Only when a map shows it.
  await page.getByTestId('loop-live').click()
  await sendStorms(app, { site: 'KTLX', storms: [storm(180, 40)] })
  await pick(page, 'SRV')
  await drawn(page, 'made-KTLX|SRV|0')
  const heading = page.getByTestId('heading-0')
  await expect(heading).toContainText('storm movement taken out: from 180° at 46 mph')
  await page.keyboard.press(',')
  await drawn(page, 'past-20|SRV|loop')
  await expect(heading).toContainText('storm movement taken out: from 270° at 22 mph')
  await sendStorms(app, { site: 'KTLX', storms: [], timeMs: null }) // The storms have gone, but not the past.
  await page.waitForTimeout(300)
  await expect(heading).toContainText('storm movement taken out: from 270° at 22 mph')
  await page.keyboard.press(',')
  await expect(page.getByTestId('message-0')).toHaveText('Could not load the movement of the storms. Trying again.')
  await setFeed(app, { motions: {} })
  await expect(page.getByTestId('message-0')).toHaveText('The radar gave no storm movement for this scan, so this picture cannot be made.', { timeout: 8000 })
  await page.getByTestId('loop-live').click()
  await expect(page.getByTestId('message-0')).toContainText('gives no storm movement right now')
  await app.close()
})

test('a loop of wind inside storms plays without sentences in between', async () => {
  const motions = { 'past-20': { fromDeg: 270, ms: 10 }, 'past-40': { fromDeg: 270, ms: 10 } }
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: NEWEST } }, past, motions, motionDelayMs: 300 }, { waitFor: 'made-KTLX|REF|0' })
  await sendStorms(app, { site: 'KTLX', storms: [storm(180, 40)] })
  await pick(page, 'SRV')
  await drawn(page, 'made-KTLX|SRV|0')
  await page.evaluate(() => {
    const said: string[] = ((window as any).said = [])
    const message = document.querySelector('[data-testid="message-0"]')!
    new MutationObserver(() => { if (!(message as HTMLElement).hidden) said.push(message.textContent!) }).observe(message, { attributes: true, childList: true, characterData: true, subtree: true })
    // A scan is on screen for a sixth of a second. Looking from outside twice a second can miss the same one every time.
    const shown = ((window as any).shown = new Set<string>())
    new MutationObserver(() => shown.add(document.body.dataset['drawn']!)).observe(document.body, { attributes: true, attributeFilter: ['data-drawn'] })
  })
  await page.keyboard.press(' ')
  await expect.poll(() => page.evaluate(() => [...(window as any).shown].sort())).toEqual(['made-KTLX|SRV|loop', 'past-20|SRV|loop', 'past-40|SRV|loop'])
  await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as any).said)).toEqual([])
  await app.close()
})

test('a scan without a picture yet says so, and is not counted as missing', async () => {
  const { app, page } = await open([{ minutesOld: 40, code: OLD, broken: true }, { minutesOld: 20, code: MIDDLE, broken: true, early: true }, { minutesOld: 1, code: NEWEST }])
  await page.keyboard.press(',')
  await expect(page.getByTestId('message-0')).toHaveText('There is no such picture for this scan yet.')
  await expect(page.getByTestId('loop-track').locator('i')).toHaveCount(3)
  expect(await page.getByTestId('loop-track').locator('i').evaluateAll((all) => all.map((m) => (m as HTMLElement).dataset['state']))).toEqual(['broken', 'waiting', 'ready'])
  await app.close()
})

test('a step to a scan that is slow, or cannot be loaded, says so with one map too', async () => {
  const { app, page } = await open([{ minutesOld: 40, code: OLD }, { minutesOld: 20, code: MIDDLE, delayMs: 3000 }, { minutesOld: 1, code: NEWEST }])
  await page.keyboard.press(',')
  await expect(page.getByTestId('message-0')).toHaveText('Loading', { timeout: 2500 })
  await drawn(page, 'past-20|REF|loop')
  await expect(page.getByTestId('message-0')).toBeHidden()
  await page.getByTestId('loop-live').click()
  await changeAnswer(app, 'CLEAN', { fails: true } as never)
  await setFeed(app, { past: [{ minutesOld: 40, code: OLD }, { minutesOld: 20, code: MIDDLE }, { minutesOld: 1, code: NEWEST }] })
  await pick(page, 'CLEAN')
  await page.keyboard.press(',')
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.', { timeout: 4000 })
  await app.close()
})

test('a step says that it is finding past scans while their list does not come', async () => {
  const { app, page } = await open()
  await setFeed(app, { listFails: true })
  await page.keyboard.press(',')
  await expect(page.getByText('Finding past scans')).toBeVisible()
  await app.close()
})

test('wind inside storms gives the real reason when there is no storm report', async () => {
  const { app, page } = await open()
  await sendStorms(app, { site: 'KTLX', storms: [], timeMs: null, problem: 'Storm tracks could not be updated. Trying again.' })
  await pick(page, 'SRV')
  await expect(page.getByTestId('message-0')).toHaveText('Storm tracks could not be updated. Trying again.')
  await app.close()
})
