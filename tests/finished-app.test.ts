import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { graphicsDoubts, isBugReportLine } from '../e2e/bug-report-line'
import { bugReport, type SystemInfo } from '../src/core/system'

// The test of the finished app (e2e/packed.spec.ts) runs on GitHub's Macs, where nobody watches it.
// What it concludes from About's line for bug reports is checked here, on lines the app itself writes.

const spec = readFileSync(join(import.meta.dirname, '..', 'e2e', 'packed.spec.ts'), 'utf8')
// Names as real drivers give them.
const APPLE = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'
const SWIFTSHADER = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
const mac: SystemInfo = { version: '0.1.0', platform: 'darwin', arch: 'arm64', translated: false }
/** The line as About shows it. */
const line = (renderer: string | null, framesPerSecond: number | null = 58) =>
  `For bug reports: ${bugReport(mac, { renderer, screenRatio: 2, drawnRatio: renderer === SWIFTSHADER ? 1 : 2, framesPerSecond })}`

it('knows the line for bug reports as the app writes it, moved or not', () => {
  expect(isBugReportLine(line(APPLE))).toBe(true)
  expect(isBugReportLine(line(APPLE, null))).toBe(true)
  expect(isBugReportLine(line(null, null))).toBe(true)
  expect(isBugReportLine('')).toBe(false)
  expect(isBugReportLine('Hookline 0.1.0')).toBe(false)
})

describe('a build that has to draw with a graphics card', () => {
  it('passes when every line that was read names one', () => {
    expect(graphicsDoubts([line(APPLE)])).toEqual([])
    expect(graphicsDoubts([line(APPLE, null), line(APPLE, 31), line(APPLE, 7.5)])).toEqual([])
  })

  it('does not pass when no line could be read at all', () => {
    const doubts = graphicsDoubts([])
    expect(doubts).toHaveLength(1)
    expect(doubts[0]).toContain('not known')
  })

  it('does not pass when the app could not name what draws the map', () => {
    expect(line(null)).toContain('graphics: not named')
    expect(graphicsDoubts([line(null)])).toEqual([`The app could not name what draws the map: ${line(null)}`])
    expect(graphicsDoubts(['For bug reports: Hookline 0.1.0 · map speed: 58 frames a second while the map last moved'])).toHaveLength(1)
  })

  it('does not pass when the processor draws the map, in one reading or in all', () => {
    expect(graphicsDoubts([line(SWIFTSHADER)])).toEqual([`The processor draws the map, not a graphics card: ${line(SWIFTSHADER)}`])
    expect(graphicsDoubts([line(APPLE), line(SWIFTSHADER), line(APPLE)])).toHaveLength(1)
  })

  it('is what the test of the finished app asks, after the app is closed', () => {
    expect(spec).toContain("if (expectGraphics) expect(graphicsDoubts(told.about), 'a graphics card draws the map').toEqual([])")
    expect(spec.indexOf('await app.close()')).toBeLessThan(spec.indexOf('if (expectGraphics)'))
  })
})
