import { _electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HooklineApi, ScanInfo } from '../src/shared/api'
import { graphicsDoubts, isBugReportLine, olderSpeedNote } from './bug-report-line'
import { freshProfile } from './launch'

// Opens the finished app, not the code, on live data. HOOKLINE_APP is the path of its program file.
//
// The window is hidden, as in every test. HOOKLINE_SHOWN=1 opens it on the screen, the way a user
// sees it: only for a computer that nobody sits at, such as the ones that make the downloads.
// HOOKLINE_EXPECT_ARCH says what the app has to be made for, `arm64` or `x64`.
// HOOKLINE_EXPECT_GRAPHICS=1 makes the test fail unless the app says that a graphics card draws the map:
// also when the processor draws it, and when the app's line for bug reports could not be read.
const shown = process.env['HOOKLINE_SHOWN'] === '1'
const expectArch = process.env['HOOKLINE_EXPECT_ARCH']
const expectGraphics = process.env['HOOKLINE_EXPECT_GRAPHICS'] === '1'
/** A shown window keeps its own files, so that both runs can be sent along. */
const file = (ending: string) => join('test-results', `finished-app${shown ? '-shown' : ''}.${ending}`)

/** How long finding out how the app draws may take. What is not known by then is left out. */
const TELL_MS = 120_000
/**
 * The app averages its speed over the last five seconds of moving (FrameMeter in src/core/system.ts).
 * Longer than that, so that a reading in which the map moves holds one setup only. The app keeps its
 * last speed for as long as its page lives, so the page is loaded anew before each later reading.
 */
const MOVE_MS = 5600

interface Told {
  /** What the app says it was made for. Null when it did not say. */
  arch: string | null
  /** Everything that could be found out, a line each. */
  lines: string[]
  /** The lines for bug reports among them, as About shows them. */
  about: string[]
}

const brief = (error: unknown) => String(error instanceof Error ? error.message : error).split('\n')[0]!

/** Turns the wheel over the first map, in and out, so that it ends where it began. */
async function moveMap(page: Page): Promise<void> {
  const box = (await page.getByTestId('pane-0').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let turned = 0; turned < MOVE_MS; turned += 700) {
    await page.mouse.wheel(0, turned % 1400 === 0 ? -400 : 400)
    await page.waitForTimeout(700)
  }
}

/** The line in About that says how this copy runs, as it is now. */
async function aboutLine(page: Page): Promise<string> {
  await page.getByTestId('about-open').click()
  const line = (await page.getByTestId('about-system').innerText()).trim()
  await page.getByTestId('about-close').click()
  return line
}

/** The number of maps and of pixels that a reading is taken with. */
async function setupOf(page: Page): Promise<string> {
  const maps = (await page.getByTestId('panes-open').innerText()).trim()
  const pixels = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>('.maplibregl-canvas')
    return `window ${innerWidth} x ${innerHeight} at pixel ratio ${devicePixelRatio}, one map drawn with ${canvas?.width} x ${canvas?.height} pixels`
  })
  return `${maps}, ${pixels}`
}

const drawnAgain = (page: Page) => expect(page.getByTestId('pane-0')).toHaveAttribute('data-drawn', /\|REF\|/, { timeout: 60_000 })

/** Loads the page anew, which starts the app's speed meter anew, and waits for the radar over the satellite picture. */
async function afresh(page: Page): Promise<void> {
  await page.reload()
  await page.locator('body[data-ready="true"]').waitFor({ timeout: 30_000 })
  await drawnAgain(page)
  await expect(page.getByTestId('heading-0')).toContainText('over infrared', { timeout: 40_000 })
}

/**
 * Finds out how this copy draws: what it was made for, what the graphics say, and the line for
 * bug reports with four maps, with four maps on a dense screen and with one map there. Each of
 * the three is read on a page that was just loaded, so that no speed is carried from one to the
 * next. It only measures: whatever cannot be read becomes a line that says so, and never a failed test.
 */
async function tell(app: ElectronApplication, page: Page, hasMap: boolean): Promise<Told> {
  const told: Told = { arch: null, lines: [], about: [] }
  const attempt = async (what: string, read: () => Promise<string>): Promise<boolean> => {
    try {
      told.lines.push(`${what}: ${await read()}`)
      return true
    } catch (error) {
      told.lines.push(`${what}: could not be found out (${brief(error)})`)
      return false
    }
  }
  const measure = (what: string) => attempt(what, async () => {
    // On a page that was just loaded the app has no speed yet. If it has one, that is said below.
    const before = await aboutLine(page)
    await moveMap(page)
    const line = await aboutLine(page)
    if (!isBugReportLine(line)) throw new Error(`About says "${line}"`)
    told.about.push(line)
    const older = olderSpeedNote(before, line)
    return [await setupOf(page), line, ...(older ? [older] : [])].join('\n    ')
  })
  const all = async () => {
    await attempt('Made for', async () => {
      const info = await page.evaluate(() => (window as unknown as { hookline: HooklineApi }).hookline.systemInfo())
      told.arch = info.arch
      return `${info.arch} on ${info.platform}${info.translated ? ', translated for an ARM chip' : ''}, version ${info.version}`
    })
    await attempt('Graphics features', async () => JSON.stringify(await app.evaluate(({ app }) => app.getGPUFeatureStatus())))
    if (!hasMap) return
    page.setDefaultTimeout(15_000)
    await measure('As this screen is')
    // As on a dense screen, where each point has four pixels: a MacBook's own screen is one.
    const dense = await attempt('Pixel ratio 2', async () => {
      const debug = await page.context().newCDPSession(page)
      await debug.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false })
      await afresh(page)
      return 'set, and the radar is drawn again over the satellite picture'
    })
    await measure(dense ? 'On a dense screen' : 'After that')
    await attempt('One map', async () => {
      await page.getByTestId('panes-open').click()
      await page.getByTestId('panes-1').click()
      await drawnAgain(page)
      // The app saves the choice. Without loading the page anew, a map that then does not move would still show the speed of four maps.
      await afresh(page)
      await expect(page.getByTestId('panes-open')).toHaveText('1 map')
      return 'chosen with the app\'s own button, kept after the page was loaded anew, and drawn'
    })
    await measure(dense ? 'On a dense screen' : 'After that')
  }
  let clock: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<void>((resolve) => (clock = setTimeout(resolve, TELL_MS))).then(() => void told.lines.push(`Stopped after ${TELL_MS / 1000} seconds. The rest is not known.`))
  await Promise.race([all().catch((error) => void told.lines.push(`Stopped: ${brief(error)}`)), late])
  clearTimeout(clock)
  return { arch: told.arch, lines: [...told.lines], about: [...told.about] }
}

/** Writes down how the app draws, closes it, and only then holds it to what was asked for, so that no window is left open. */
async function finish(app: ElectronApplication, page: Page, hasMap: boolean, errors: string[]): Promise<void> {
  const told = await tell(app, page, hasMap)
  if (errors.length > 0) told.lines.push(`Errors of the page while this was found out: ${errors.join(' | ')}`)
  const text = [`The finished app in a ${shown ? 'shown' : 'hidden'} window${hasMap ? '' : ', without graphics'}`, ...told.lines.map((line) => `  ${line}`)].join('\n')
  console.log(text)
  await mkdir('test-results', { recursive: true })
  await writeFile(file('txt'), `${text}\n`)
  await app.close()
  if (expectArch) expect(told.arch, 'what the app was made for').toBe(expectArch)
  if (expectGraphics) expect(graphicsDoubts(told.about), 'a graphics card draws the map').toEqual([])
}

test('the finished app opens and draws live radar', async () => {
  const executablePath = process.env['HOOKLINE_APP']
  test.skip(!executablePath, 'Only for a finished app')
  test.setTimeout(150_000 + TELL_MS + 30_000)
  // For a computer without a graphics card: everything up to the drawing is checked.
  const noGraphics = !!process.env['HOOKLINE_NO_GRAPHICS']
  const profile = await freshProfile()
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ disclaimerAccepted: true, lastSite: 'KMHX', view: { simple: false, lightning: true, panes: 4, products: ['REF', 'CLEAN', 'CLASS', 'TOPS'], satellite: 'IR' } }))
  const app = await _electron.launch({ executablePath: executablePath!, cwd: profile, args: [`--user-data-dir=${profile}`, ...(noGraphics ? ['--disable-gpu', '--disable-software-rasterizer'] : [])], env: { ...process.env, HOOKLINE_HIDDEN: shown ? '' : '1' } as Record<string, string> })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  if (noGraphics) {
    // GitHub's Intel Macs are its slowest computers, and the notice comes only after the settings were read and the map was tried.
    await expect(page.locator('#notices')).toContainText('This computer cannot draw the map', { timeout: 30_000 })
    const read = await page.evaluate(async () => {
      const api = (window as unknown as { hookline: HooklineApi }).hookline
      // A scan that is still coming in gets a new name with each circle, and the one before it is then no longer held.
      // So the picture is asked of the newest scan that was told of, and asked again when the answer is "no longer held".
      const told: { scan: ScanInfo | null } = { scan: null }
      const first = new Promise<void>((resolve) => api.onStatus((s) => { if (s.site === 'KMHX' && s.scan) { told.scan = s.scan; resolve() } }))
      await api.selectSite('KMHX')
      await first
      const sky = await api.getSatellite('KMHX', 'IR', null)
      let radar = false
      for (let tries = 0; tries < 20 && !radar; tries++) {
        const answer = await api.getProduct(told.scan!.id, 0, 'REF')
        radar = !!answer && 'picture' in answer
        if (!radar) await new Promise((wait) => setTimeout(wait, 500))
      }
      const { startMs, tilts } = told.scan!
      return { ageMin: (Date.now() - startMs) / 60_000, tilts: tilts.length, radar, satellite: Object.keys(sky ?? {}) }
    })
    console.log(JSON.stringify(read))
    expect(read.radar).toBe(true)
    expect(read.tilts).toBeGreaterThan(0)
    expect(read.ageMin).toBeLessThan(60)
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true)
    // The page has said by itself that it cannot draw, which is an error to it and not to this test.
    await finish(app, page, false, [])
    return
  }
  await expect(page.getByTestId('pane-0')).toHaveAttribute('data-drawn', /KMHX.*\|REF\|/, { timeout: 90_000 })
  await expect(page.getByTestId('heading-0')).toContainText('over infrared', { timeout: 40_000 })
  await page.waitForTimeout(5000)
  await page.screenshot({ path: file('png') })
  expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true)
  expect(errors).toEqual([])
  await finish(app, page, true, errors)
})
