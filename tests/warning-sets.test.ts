import { describe, expect, it } from 'vitest'
import { ALERT_KINDS } from '../src/core/alerts'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { parseColor } from '../src/core/colors'
import { clashes, distance, lab } from '../src/core/contrast'
import { SLOTS } from '../src/core/palettes'
import { WARNING_SETS } from '../src/core/warning-sets'

const set = (id: string) => WARNING_SETS.find((s) => s.id === id)!
/** The palettes of radar pictures that Hookline starts with. Satellite pictures lie beneath the radar. */
const usual = SLOTS.filter((s) => !s.slot.startsWith('sat-')).map((s) => ({ slot: s.slot, palette: BUILT_IN[s.slot][0]!.palette }))

describe('the colors of warning outlines', () => {
  it('start clear of every color of every palette that Hookline starts with', () => {
    for (const { kind, color } of ALERT_KINDS) for (const { slot, palette } of usual) expect(clashes(color, palette), `${kind} over ${slot}`).toEqual([])
  })

  it('can be told from each other', () => {
    for (const a of ALERT_KINDS) for (const b of ALERT_KINDS) {
      if (a.kind >= b.kind) continue
      expect(distance(lab(parseColor(a.color)), lab(parseColor(b.color))), `${a.kind} and ${b.kind}`).toBeGreaterThan(17)
    }
  })

  it('are bright enough for a thin line on the dark map', () => {
    for (const { kind, color } of ALERT_KINDS) expect(lab(parseColor(color))[0], kind).toBeGreaterThan(50)
  })

  it('do not make flash flood green, which is rain in two products', () => {
    const [r, g, b] = parseColor(ALERT_KINDS.find((k) => k.kind === 'flash')!.color)
    expect(g > r + 40 && g > b + 40).toBe(false)
  })
})

describe('the sets of warning colors', () => {
  it('each color every kind, in colors that are written the one way they are kept', () => {
    for (const { id, colors } of WARNING_SETS) {
      expect(Object.keys(colors).sort(), id).toEqual(ALERT_KINDS.map((k) => k.kind).sort())
      for (const color of Object.values(colors)) expect(color, id).toMatch(/^#[0-9a-f]{6}$/)
    }
  })

  it('differ from each other, so that picking one does something', () => {
    for (const a of WARNING_SETS) for (const b of WARNING_SETS) if (a.id < b.id) expect(a.colors).not.toEqual(b.colors)
    expect(new Set(WARNING_SETS.map((s) => s.id)).size).toBe(WARNING_SETS.length)
  })

  it('the first is what the outlines start with, and Traditional keeps the green flash flood', () => {
    expect(set('hookline').colors).toEqual(Object.fromEntries(ALERT_KINDS.map((k) => [k.kind, k.color])))
    expect(WARNING_SETS[0]!.id).toBe('hookline')
    const [r, g, b] = parseColor(set('traditional').colors.flash)
    expect(g > r + 40 && g > b + 40).toBe(true)
  })

  it('Traditional is told apart honestly: it does come close to the starting palettes', () => {
    const close = Object.entries(set('traditional').colors).filter(([, color]) => usual.some(({ palette }) => clashes(color, palette).length > 0)).map(([kind]) => kind)
    expect(close).toEqual(expect.arrayContaining(['marine', 'flood']))
  })
})
