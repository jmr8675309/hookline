import { describe, expect, it } from 'vitest'
import { countParts, describeGone, describeHail, describeMovement, describeRotation, partName, PLAIN_TVS, STORM_PARTS, stormFacts, stormLabel, stormName, stormRow, tvsCaution, visibleStorms, type StormPart, hailSize } from '../src/core/storm-view'
import type { Rotation, Storm, StormStatus } from '../src/shared/api'

const storm = (id: string, maxDbz: number, more: Partial<Storm> = {}, details: Partial<NonNullable<Storm['details']>> = {}): Storm => ({
  id, lat: 35, lon: -97, movement: { fromDeg: 225, knots: 40 }, forecast: [],
  details: { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz, topKft: 30, ...details }, ...more,
})
const spin = (id: string, rank: number, tvs = false): Rotation => ({ lat: 35, lon: -97, rank, number: 1, lowLevel: false, storm: id, lowKnots: 30, maxKnots: 40, baseKft: 5, tvs })
const status = (storms: Storm[], rotations: Rotation[] = []): StormStatus => ({ site: 'KTLX', timeMs: 1, nowMs: 2, loading: false, detailed: true, storms, rotations, problem: null })
const on = (...parts: StormPart[]) => new Set(parts)
const hail = { chance: 80, severeChance: 30, maxInches: 1.25, under: false }

describe('storm view', () => {
  it('hides weak storms unless asked, but never one with hail, rotation or a tornado signature', () => {
    const s = status([storm('A1', 40), storm('B2', 50), storm('C3', 40, {}, { hail }), storm('D4', 40, {}, { tvs: true }), storm('E5', 40), storm('F6', 0, { details: null })], [spin('E5', 6)])
    expect(visibleStorms(s, on('tracks')).storms.map((x) => x.id)).toEqual(['D4', 'E5', 'C3', 'B2'])
    expect(visibleStorms(s, on('weak')).storms.map((x) => x.id)).toEqual(['A1', 'F6'])
    expect(visibleStorms({ ...s, detailed: false }, on('tracks')).storms.map((x) => x.id)).toContain('F6')
    expect(countParts(s)).toEqual({ tracks: 4, weak: 2, hail: 1, rotation: 2, weakRotation: 0 })
  })
  it('splits rotation by strength, and always counts a tornado signature as strong', () => {
    const s = status([], [spin('A1', 4), spin('B2', 5), spin('C3', 2, true)])
    expect(visibleStorms(s, on('rotation')).rotations.map((r) => r.storm)).toEqual(['B2', 'C3'])
    expect(visibleStorms(s, on('weakRotation')).rotations.map((r) => r.storm)).toEqual(['A1'])
  })
  it('always lists a tornado signature while rotation is on, with or without tracks or a storm', () => {
    const alone: Storm = { id: 'Rotation 1', alone: true, lat: 35, lon: -97, movement: null, forecast: [], details: null }
    const s = status([storm('A1', 60), storm('B2', 40, {}, { tvs: true }), alone], [spin('Rotation 1', 3, true)])
    expect(visibleStorms(s, on('rotation')).storms.map((x) => x.id).sort()).toEqual(['B2', 'Rotation 1'])
    expect(visibleStorms(s, on('tracks', 'weak')).storms.map((x) => x.id)).toEqual(['B2', 'A1'])
    expect(countParts(s)).toEqual({ tracks: 2, weak: 0, hail: 0, rotation: 2, weakRotation: 0 })
  })
  it('turns where a storm comes from into where it goes', () => {
    expect(describeMovement(storm('A1', 50))).toBe('Moving northeast at 46 mph')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 170, knots: 10 } }))).toBe('Moving north at 12 mph')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 183, knots: 0 } }))).toBe('Not moving')
    expect(describeMovement(storm('A1', 50, { movement: null }))).toBe('Movement not known yet')
  })
  it('tells no hail apart from no data', () => {
    expect(describeHail(storm('A1', 50, {}, { hail }), false)).toBe('Hail: 80% chance, up to 1.25 in. Severe hail: 30%')
    // The radar often gives the size only as "<0.50". That is a limit, not a size.
    const small = { chance: 60, severeChance: 0, maxInches: 0.5, under: true }
    expect(describeHail(storm('A1', 50, {}, { hail: small }), false)).toBe('Hail: 60% chance, under 0.50 in. Severe hail: 0%')
    expect(hailSize(small)).toBe('under 0.50 in')
    expect(hailSize(hail)).toBe('1.25 in')
    expect(describeHail(storm('A1', 50), false)).toBe('Hail: not expected')
    expect(describeHail(storm('A1', 50, {}, { hail: null }), false)).toBe('Hail: storm is too far away to tell')
    expect(describeHail(storm('A1', 50, { details: null }), false)).toBe('Hail: no data for this scan')
  })
})

describe('what is said about a storm, in the full and in the simple view', () => {
  const alone: Storm = { id: 'Rotation 1', alone: true, lat: 35, lon: -97, movement: null, forecast: [], details: null }
  const strong = storm('A1', 52, {}, { hail, vil: 45, topKft: 38.4, topAtLeast: true })
  const turning = { ...spin('A1', 7), lowLevel: true }
  const all = status([strong, storm('B2', 40), storm('C3', 60, {}, { tvs: true }), alone, storm('D4', 0, { details: null })], [turning, spin('Rotation 1', 3, true)])
  /** Radar terms that the simple view must not use: units and names of products, the rank, and the radar's codes for storms. */
  const TERMS = /dBZ|VIL|TVS|kg\/m|strength|of 25|\b[A-Z]\d\b|echo|[Ss]evere|base/
  const everything = (simple: boolean): string[] => [
    ...STORM_PARTS.map((p) => partName(p.part, simple)),
    ...all.storms.flatMap((s) => {
      const row = stormRow(s, all, all.rotations, simple)
      return [stormName(s, all, simple), row.title, row.movement, ...row.extra, ...stormFacts(s, all, simple), describeGone(s.id, simple), stormLabel(s, { tvs: true, hail: s.details?.hail != null }, simple)]
    }),
    tvsCaution(simple),
  ]

  it('stays as it was in the full view', () => {
    expect(STORM_PARTS.map((p) => partName(p.part, false))).toEqual(['Storm tracks', 'Weaker storms, under 45 dBZ', 'Hail, 50% chance or more', 'Rotation, strength 5 or more, and TVS', 'Weaker rotation'])
    expect(stormName(strong, all, false)).toBe('Storm A1')
    expect(stormName(alone, all, false)).toBe('Rotation 1')
    expect(stormRow(strong, all, all.rotations, false)).toEqual({ title: 'A1, 52 dBZ', movement: 'Moving northeast at 46 mph', extra: ['Rotation strength 7', 'Hail 80%'] })
    expect(stormRow(all.storms[2]!, all, all.rotations, false)).toEqual({ title: 'C3, 60 dBZ', movement: 'Moving northeast at 46 mph', extra: ['Tornado signature'] })
    expect(stormRow(alone, all, all.rotations, false)).toEqual({ title: 'Rotation 1', movement: 'Not part of a tracked storm', extra: ['Tornado signature', 'Rotation strength 3'] })
    expect(stormRow(all.storms[4]!, all, all.rotations, false).title).toBe('D4')
    expect(stormFacts(strong, all, false)).toEqual([
      'Moving northeast at 46 mph', 'Strongest echo: 52 dBZ', 'Top: at least 38,400 ft', 'Water in the storm (VIL): 45 kg/m²',
      'Hail: 80% chance, up to 1.25 in. Severe hail: 30%', 'Rotation: strength 7 of 25, near the ground, up to 46 mph, base 5,000 ft',
    ])
    expect(stormFacts(alone, all, false)).toEqual(['Not part of a storm that the radar tracks', 'Rotation: strength 3 of 25, up to 46 mph, base 5,000 ft'])
    expect(tvsCaution(false)).toBe('Tornado signature (TVS): the radar sees tight rotation. This is not proof of a tornado, and tornadoes also happen without it.')
    expect(describeGone('A1', false)).toBe('Storm A1 is not in the newest scan.')
    expect(describeGone('Rotation 1', false)).toBe('Rotation 1 is not in the newest scan.')
    expect(describeRotation({ ...turning, baseUnder: true })).toBe('Rotation: strength 7 of 25, near the ground, up to 46 mph, base under 5,000 ft')
  })

  it('uses plain words in the simple view, with none of the radar\'s codes, units or ranks', () => {
    expect(STORM_PARTS.map((p) => partName(p.part, true))).toEqual(['Storms and their paths', 'Weaker storms', 'Hail, 50% chance or more', 'Strong rotation, and possible tornado rotation', 'Weaker rotation'])
    expect(stormRow(strong, all, all.rotations, true)).toEqual({ title: 'Strong storm', movement: 'Moving northeast at 46 mph', extra: ['Strong rotation seen by the radar', 'Hail 80% chance'] })
    expect(stormRow(all.storms[2]!, all, all.rotations, true)).toEqual({ title: 'Strong storm', movement: 'Moving northeast at 46 mph', extra: ['Possible tornado rotation, as flagged by the radar\'s software'] })
    // A tornado signature is rotation too, so the row names it once.
    expect(stormRow(alone, all, all.rotations, true)).toEqual({ title: 'Rotation', movement: 'Not part of a tracked storm', extra: [PLAIN_TVS] })
    expect(stormFacts(strong, all, true)).toEqual(['Moving northeast at 46 mph', 'Top: at least 38,400 ft', 'Hail: 80% chance, up to 1.25 in', 'Strong rotation seen by the radar, near the ground, spinning at up to 46 mph'])
    expect(stormFacts(alone, all, true)).toEqual(['Not part of a storm that the radar tracks', 'Possible tornado rotation, spinning at up to 46 mph'])
    expect(describeGone('A1', true)).toBe('That storm is not in the newest scan.')
    expect(describeGone('Rotation 1', true)).toBe('That rotation is not in the newest scan.')
    for (const text of everything(true)) expect(text).not.toMatch(TERMS)
    // The check itself works: the full view does use those terms.
    expect(everything(false).filter((text) => TERMS.test(text)).length).toBeGreaterThan(10)
  })

  it('speaks in the list only of rotation that the switches show, in both views', () => {
    const START = STORM_PARTS.filter((p) => p.on).map((p) => p.part)
    /** What the list says under each storm, with these switches on. */
    const said = (s: StormStatus, parts: StormPart[], simple: boolean): Record<string, string[]> => {
      const now = visibleStorms(s, on(...parts))
      return Object.fromEntries(now.storms.map((x) => [x.id, stormRow(x, s, now.rotations, simple).extra]))
    }
    // "Weaker rotation" starts off: nothing marks A1's rotation on the map, so the list is silent about it too.
    const two = status([storm('A1', 52), storm('B2', 50)], [spin('A1', 2), spin('B2', 9)])
    expect(visibleStorms(two, on(...START)).rotations.map((r) => r.storm)).toEqual(['B2'])
    expect(said(two, START, false)).toEqual({ A1: [], B2: ['Rotation strength 9'] })
    expect(said(two, START, true)).toEqual({ A1: [], B2: ['Strong rotation seen by the radar'] })
    expect(said(two, [...START, 'weakRotation'], false)).toEqual({ A1: ['Rotation strength 2'], B2: ['Rotation strength 9'] })
    expect(said(two, [...START, 'weakRotation'], true)).toEqual({ A1: ['Weaker rotation seen by the radar'], B2: ['Strong rotation seen by the radar'] })
    // With "Rotation" off, a rotation with a tornado signature is off the map, and so is the red edge of its row.
    const flagged = status([storm('A1', 52)], [spin('A1', 12, true)])
    for (const simple of [false, true]) expect(said(flagged, ['tracks', 'hail'], simple)).toEqual({ A1: [] })
    expect(said(flagged, START, false)).toEqual({ A1: ['Tornado signature', 'Rotation strength 12'] })
    expect(said(flagged, START, true)).toEqual({ A1: [PLAIN_TVS] })
    // The storm keeps its name: how strong it is does not depend on the switches.
    const row = stormRow(flagged.storms[0]!, flagged, [], true)
    expect(row.title).toBe('Strong storm')
  })

  it('tells strong rotation from weaker in the simple view, by the limit between the two switches', () => {
    // The simple view leaves out the rank, so without these words a rank of 2 would read like one of 20.
    const ranks = [1, 2, 4, 5, 9, 20, 25]
    const one = status(ranks.map((rank) => storm(`S${rank}`, 50)), ranks.map((rank) => spin(`S${rank}`, rank)))
    const word = (text: string) => /^(Strong|Weaker) rotation seen by the radar/.exec(text)?.[1]
    const rows = one.storms.map((s) => word(stormRow(s, one, one.rotations, true).extra[0]!))
    expect(rows).toEqual(['Weaker', 'Weaker', 'Weaker', 'Strong', 'Strong', 'Strong', 'Strong'])
    expect(one.rotations.map((r) => word(describeRotation(r, true)))).toEqual(rows)
    // The same split as the switches make.
    expect(visibleStorms(one, on('rotation')).rotations.map((r) => r.rank)).toEqual(ranks.filter((_, i) => rows[i] === 'Strong'))
    expect(visibleStorms(one, on('weakRotation')).rotations.map((r) => r.rank)).toEqual(ranks.filter((_, i) => rows[i] === 'Weaker'))
    // A storm goes by its strongest rotation that is on the map.
    const both = status([storm('A1', 50)], [spin('A1', 3), spin('A1', 8)])
    expect(stormRow(both.storms[0]!, both, both.rotations, true).extra).toEqual(['Strong rotation seen by the radar'])
    expect(stormRow(both.storms[0]!, both, visibleStorms(both, on('tracks', 'weakRotation')).rotations, true).extra).toEqual(['Weaker rotation seen by the radar'])
    // The rotation that carries a tornado signature says that, whatever its rank, under the caution.
    const flagged = { ...spin('A1', 2, true), lowLevel: true }
    expect(describeRotation(flagged, true)).toBe('Possible tornado rotation, near the ground, spinning at up to 46 mph')
    expect(describeRotation(flagged)).toBe('Rotation: strength 2 of 25, near the ground, up to 46 mph, base 5,000 ft')
  })

  it('names a storm in the simple view by the limit that hides the weaker ones, and claims nothing it does not know', () => {
    const names = (s: typeof all) => s.storms.map((x) => stormName(x, s, true))
    expect(names(all)).toEqual(['Strong storm', 'Weaker storm', 'Strong storm', 'Rotation', 'Weaker storm'])
    // Without the radar's details nothing says how strong a storm is.
    expect(names({ ...all, detailed: false })[4]).toBe('Storm')
    const unknown = status([storm('E5', 0, { details: null })], [spin('E5', 6)])
    expect(stormName(unknown.storms[0]!, { ...unknown, detailed: false }, true)).toBe('Strong storm') // Strong rotation says so.
    // The same storms as the switch "Weaker storms" hides.
    expect(visibleStorms(all, on('weak')).storms.map((x) => stormName(x, all, true))).toEqual(['Weaker storm', 'Weaker storm'])
    expect(visibleStorms(all, on('tracks')).storms.filter((x) => !x.alone).map((x) => stormName(x, all, true))).toEqual(['Strong storm', 'Strong storm'])
  })

  it('keeps the caution about a tornado signature in both views, and says whose finding it is', () => {
    for (const simple of [false, true]) expect(tvsCaution(simple)).toContain('This is not proof of a tornado, and tornadoes also happen without it.')
    expect(tvsCaution(true)).toBe('Possible tornado rotation, as flagged by the radar\'s software. This is not proof of a tornado, and tornadoes also happen without it.')
    expect(PLAIN_TVS).toContain('the radar\'s software')
  })

  it('writes the code beside a storm on the map only in the full view, and hail and a tornado signature in both', () => {
    const none = { tvs: false, hail: false }
    expect(stormLabel(strong, none, false)).toBe('A1')
    expect(stormLabel(strong, none, true)).toBe('')
    expect(stormLabel(strong, { tvs: true, hail: true }, false)).toBe('A1\nTVS\nHail 1.25 in')
    expect(stormLabel(strong, { tvs: true, hail: true }, true)).toBe('Possible tornado rotation\nHail 1.25 in')
    expect(stormLabel(strong, { tvs: false, hail: true }, true)).toBe('Hail 1.25 in')
    const small = storm('B2', 50, {}, { hail: { chance: 60, severeChance: 0, maxInches: 0.5, under: true } })
    expect(stormLabel(small, { tvs: false, hail: true }, true)).toBe('Hail under 0.50 in') // A limit, not a size.
    expect(stormLabel(alone, { tvs: true, hail: false }, false)).toBe('Rotation 1\nTVS')
    expect(stormLabel(alone, { tvs: true, hail: false }, true)).toBe('Possible tornado rotation')
  })
})
