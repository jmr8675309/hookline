import { describe, expect, it } from 'vitest'
import { whyNot } from '../src/core/products/available'
import { CATALOG } from '../src/core/products/catalog'
import type { Moment } from '../src/core/types'
import { buttonFor, fitTilt, reasonWords, tiltButtons, tiltLabel } from '../src/renderer/tilt-choice'
import type { ScanInfo, TiltInfo } from '../src/shared/api'

const ALL: Moment[] = ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI']
const tilt = (elevationDeg: number, moments = ALL): TiltInfo => ({ elevationDeg, moments })
const scan = (tilts: TiltInfo[], site = 'KTLX'): ScanInfo => ({ site, id: 'x', startMs: 0, tilts })
const near = (elevationDeg: number) => ({ elevationDeg, far: false })
const airport = scan([tilt(0.5, ['REF', 'VEL', 'SW']), { ...tilt(0.5, ['REF']), far: true }, tilt(3, ['REF', 'VEL', 'SW'])], 'TMCO')

describe('fitTilt', () => {
  it('keeps nearly the same angle in another scan', () => {
    expect(fitTilt(scan([tilt(0.5), tilt(1.3), tilt(2.4)]), ['REF'], near(1.5))).toBe(1)
  })
  it('passes over tilts that have nothing for the maps on screen', () => {
    const s = scan([tilt(0.5), tilt(0.9, ['REF']), tilt(6)])
    expect(fitTilt(s, ['CLEAN'], near(0.9))).toBe(0)
    expect(fitTilt(s, ['CLEAN', 'REF'], near(0.9))).toBe(1)
    expect(fitTilt(s, ['KDP'], near(6))).toBe(1)
  })
  it('keeps the angle when nothing can be shown anywhere', () => {
    expect(fitTilt(airport, ['ZDR'], near(3))).toBe(2)
    expect(fitTilt(scan([]), ['REF'], near(0.5))).toBe(-1)
  })
  it('tells the far sweep of an airport radar from the fine one', () => {
    expect(fitTilt(airport, ['REF'], near(0.5))).toBe(0)
    expect(fitTilt(airport, ['REF'], { elevationDeg: 0.5, far: true })).toBe(1)
    expect(fitTilt(airport, ['CLEAN'], { elevationDeg: 0.5, far: true })).toBe(0)
  })
})

describe('tilt buttons', () => {
  const many = scan([0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4, 5.1, 6.4, 8, 10, 12.5, 15.6, 19.5].map((d) => tilt(d)))
  it('give every angle, and mark the far one', () => {
    expect(tiltButtons(airport, false).map((b) => b.text)).toEqual(['0.5°', '0.5° far', '3.0°'])
  })
  it('give three heights in the simple view', () => {
    const buttons = tiltButtons(many, true)
    expect(buttons).toEqual([{ tilt: 0, text: 'Low' }, { tilt: 4, text: 'Middle' }, { tilt: 8, text: 'High' }])
    expect([0, 1, 3, 6, 13].map((t) => buttonFor(buttons, many, t))).toEqual([0, 0, 1, 1, 2])
  })
  it('give fewer for a scan with few tilts, and the far one for an airport radar', () => {
    expect(tiltButtons(scan([tilt(0.5)]), true).map((b) => b.text)).toEqual(['Low'])
    expect(tiltButtons(airport, true).map((b) => b.text)).toEqual(['Low, far', 'Low', 'Middle'])
  })
  it('are named by angle on the bar, and by height in the simple view', () => {
    expect(tiltButtons(airport, false).map((b) => tiltLabel(b, false))).toEqual(['Tilt 0.5°', 'Tilt 0.5° far', 'Tilt 3.0°'])
    expect(tiltButtons(many, true).map((b) => tiltLabel(b, true))).toEqual(['Height: Low', 'Height: Middle', 'Height: High'])
    expect(tiltLabel(tiltButtons(airport, true)[0], true)).toBe('Height: Low, far')
    // The simple view never says "tilt" or shows an angle.
    for (const b of tiltButtons(many, true)) expect(tiltLabel(b, true)).not.toMatch(/tilt|°/i)
    expect([tiltLabel(undefined, false), tiltLabel(undefined, true)]).toEqual(['Tilt', 'Height'])
  })
})

describe('why a product cannot be had', () => {
  const [low, noWind, high] = [tilt(0.5), tilt(0.9, ['REF', 'RHO']), tilt(6)]
  const reasons = [whyNot('CLEAN', 'KTLX', 1, [low, noWind]), whyNot('KDP', 'KTLX', 1, [low, high]), whyNot('CLEAN', 'KTLX', 0, [noWind]), whyNot('ZDR', 'TMCO', 0, airport.tilts)] as string[]

  it('is said with the radar\'s word in the full view, and as a height in the simple view', () => {
    expect(reasons.map((why) => reasonWords(why, false))).toEqual(['Not at this tilt', 'Low tilts only', 'Not in this scan', 'Not from airport radars'])
    expect(reasons.map((why) => reasonWords(why, true))).toEqual(['Not at this height', 'Only at low heights', 'Not in this scan', 'Not from airport radars'])
  })

  it('never says "tilt" in the simple view, for any product at any tilt', () => {
    const scans = [scan([low, noWind, high]), scan([noWind]), airport]
    const all = scans.flatMap((s) => CATALOG.flatMap((p) => s.tilts.map((_, i) => whyNot(p.id, s.site, i, s.tilts)))).filter((why) => why !== null)
    expect(new Set(all).size).toBe(4) // Every reason there is.
    expect(all.some((why) => /tilt/i.test(why))).toBe(true)
    for (const why of all) expect(reasonWords(why, true)).not.toMatch(/tilt|°/i)
  })
})
