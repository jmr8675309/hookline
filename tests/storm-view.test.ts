import { describe, expect, it } from 'vitest'
import { columnHelp, countParts, describeGone, describeHail, describeMovement, describeRotation, describeSort, nextSort, partName, PLAIN_TVS, sortTable, STORM_COLUMNS, STORM_PARTS, stormFacts, stormLabel, stormName, stormRow, stormTable, tvsCaution, visibleStorms, type StormColumn, type StormPart, hailSize } from '../src/core/storm-view'
import type { Units } from '../src/core/format'
import { destination } from '../src/core/geometry'
import type { Rotation, Storm, StormStatus } from '../src/shared/api'

const storm = (id: string, maxDbz: number, more: Partial<Storm> = {}, details: Partial<NonNullable<Storm['details']>> = {}): Storm => ({
  id, lat: 35, lon: -97, movement: { fromDeg: 225, knots: 40 }, forecast: [],
  details: { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz, topKft: 30, ...details }, ...more,
})
const spin = (id: string, rank: number, tvs = false): Rotation => ({ lat: 35, lon: -97, rank, number: 1, lowLevel: false, storm: id, lowKnots: 30, maxKnots: 40, baseKft: 5, tvs })
const status = (storms: Storm[], rotations: Rotation[] = []): StormStatus => ({ site: 'KTLX', timeMs: 1, nowMs: 2, loading: false, detailed: true, rotationLoaded: true, storms, rotations, problem: null })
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

  it('keeps the radar\'s codes and numbers in the full view, with movement as the radar reports it', () => {
    expect(STORM_PARTS.map((p) => partName(p.part, false))).toEqual(['Storm tracks', 'Weaker storms, under 45 dBZ', 'Hail, 50% chance or more', 'Rotation, strength 5 or more, and TVS', 'Weaker rotation'])
    expect(stormName(strong, all, false)).toBe('Storm A1')
    expect(stormName(alone, all, false)).toBe('Rotation 1')
    expect(stormRow(strong, all, all.rotations, false)).toEqual({ title: 'A1, 52 dBZ', movement: 'Moving from 225° at 46 mph', extra: ['Rotation strength 7', 'Hail 80%'] })
    expect(stormRow(all.storms[2]!, all, all.rotations, false)).toEqual({ title: 'C3, 60 dBZ', movement: 'Moving from 225° at 46 mph', extra: ['Tornado signature'] })
    expect(stormRow(alone, all, all.rotations, false)).toEqual({ title: 'Rotation 1', movement: 'Not part of a tracked storm', extra: ['Tornado signature', 'Rotation strength 3'] })
    expect(stormRow(all.storms[4]!, all, all.rotations, false).title).toBe('D4')
    expect(stormFacts(strong, all, false)).toEqual([
      'Moving from 225° at 46 mph', 'Strongest echo: 52 dBZ', 'Top: at least 38,400 ft', 'Water in the storm (VIL): 45 kg/m²',
      'Hail: 80% chance, up to 1.25 in. Severe hail: 30%', 'Rotation: strength 7 of 25, near the ground, up to 46 mph, base 5,000 ft',
    ])
    expect(stormFacts(alone, all, false)).toEqual(['Not part of a storm that the radar tracks', 'Rotation: strength 3 of 25, up to 46 mph, base 5,000 ft'])
    expect(tvsCaution(false)).toBe('Tornado signature (TVS): the radar sees tight rotation. This is not proof of a tornado, and tornadoes also happen without it.')
    expect(describeGone('A1', false)).toBe('Storm A1 is not in the newest scan.')
    expect(describeGone('Rotation 1', false)).toBe('Rotation 1 is not in the newest scan.')
    expect(describeRotation({ ...turning, baseUnder: true })).toBe('Rotation: strength 7 of 25, near the ground, up to 46 mph, base under 5,000 ft')
  })

  it('gives speeds in the unit that was chosen for the full view, and the simple view keeps its plain words and mph', () => {
    // The radar reports movement in degrees and knots, and rotation in knots: 40 of them here.
    expect(stormRow(strong, all, all.rotations, false, 'kt').movement).toBe('Moving from 225° at 40 kt')
    expect(stormRow(strong, all, all.rotations, false, 'm/s').movement).toBe('Moving from 225° at 20.6 m/s')
    expect(stormRow(strong, all, all.rotations, false, 'mph').movement).toBe('Moving from 225° at 46 mph')
    expect(stormFacts(strong, all, false, 'kt')).toEqual([
      'Moving from 225° at 40 kt', 'Strongest echo: 52 dBZ', 'Top: at least 38,400 ft', 'Water in the storm (VIL): 45 kg/m²',
      'Hail: 80% chance, up to 1.25 in. Severe hail: 30%', 'Rotation: strength 7 of 25, near the ground, up to 40 kt, base 5,000 ft',
    ])
    expect(stormFacts(alone, all, false, 'm/s')).toEqual(['Not part of a storm that the radar tracks', 'Rotation: strength 3 of 25, up to 20.6 m/s, base 5,000 ft'])
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 250, knots: 35 } }), 'kt')).toBe('Moving from 250° at 35 kt')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 359.6, knots: 35 } }), 'kt')).toBe('Moving from 0° at 35 kt')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 183, knots: 0 } }), 'kt')).toBe('Not moving')
    expect(describeMovement(storm('A1', 50, { movement: null }), 'kt')).toBe('Movement not known yet')
    for (const unit of ['mph', 'kt', 'm/s'] as const) {
      expect(stormRow(strong, all, all.rotations, true, unit).movement).toBe('Moving northeast at 46 mph')
      expect(stormFacts(strong, all, true, unit)).toEqual(stormFacts(strong, all, true))
      expect(stormFacts(strong, all, true, unit).join()).not.toMatch(/°| kt|m\/s/)
    }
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

describe('the storms as a table', () => {
  const RADAR = { lat: 35.33305, lon: -97.27775 }
  /** A storm at a bearing and a distance from the radar. */
  const at = (id: string, azDeg: number, km: number, maxDbz: number, more: Partial<Storm> = {}, details: Partial<NonNullable<Storm['details']>> = {}): Storm =>
    storm(id, maxDbz, { ...destination(RADAR.lat, RADAR.lon, azDeg, km), ...more }, details)
  const small = { chance: 60, severeChance: 10, maxInches: 0.5, under: true }
  const half = { chance: 70, severeChance: 20, maxInches: 0.5, under: false }
  const storms = [
    at('A1', 225, 100, 52, { movement: { fromDeg: 229.6, knots: 40.4 } }, { hail, vil: 45, topKft: 41.2, topAtLeast: true }),
    at('B2', 90, 30, 60, { movement: { fromDeg: 270, knots: 25 } }, { hail: small, vil: 30, topKft: 35 }),
    at('C3', 359.7, 200, 48, { movement: null }, { hail: null, vil: 12, topKft: 28 }),
    at('D4', 180, 60, 0, { movement: { fromDeg: 10, knots: 0 }, details: null }),
    at('E5', 300, 150, 55, {}, { hail: half, vil: 20, topKft: 41.2 }),
  ]
  const shown = [spin('A1', 7), spin('A1', 3), spin('E5', 12, true)]
  const view = { storms, rotations: shown }
  const rows = stormTable(view, RADAR)
  const row = (id: string) => rows.find((r) => r.storm.id === id)!
  const texts = (id: string) => STORM_COLUMNS.map((c) => row(id).cells[c.key].text)
  const order = (column: StormColumn, down: boolean) => sortTable(rows, { column, down }).map((r) => r.storm.id).join(' ')

  it('has the columns an expert compares storms by, in this order', () => {
    expect(STORM_COLUMNS.map((c) => c.name)).toEqual(['ID', 'Bearing', 'Distance', 'Max dBZ', 'Top', 'VIL', 'Hail', 'Severe hail', 'Hail size', 'Moves from', 'Rotation'])
  })

  it('gives each storm a row with the radar\'s numbers, and the bearing and distance from the radar', () => {
    expect(rows.map((r) => r.storm.id)).toEqual(['A1', 'B2', 'C3', 'D4', 'E5']) // The order they came in, which is the list's.
    expect(texts('A1')).toEqual(['A1', '225°', '62 mi', '52', '41,200+ ft', '45', '80%', '30%', '1.25 in', '230° 46 mph', '7'])
    expect(texts('E5')).toEqual(['E5', '300°', '93 mi', '55', '41,200 ft', '20', '70%', '20%', '0.50 in', '225° 46 mph', '12 TVS'])
    expect(row('E5').tvs).toBe(true)
    expect(row('A1').tvs).toBe(false)
    expect(row('C3').cells.bearing.text).toBe('0°') // Never 360.
  })

  it('writes the distance and the speed in the units that were chosen, and nothing else differently', () => {
    const inUnits = (units: Units) => stormTable(view, RADAR, units)
    const said = (units: Units, id: string) => { const { cells } = inUnits(units).find((r) => r.storm.id === id)!; return [cells.distance.text, cells.movement.text] }
    // 100 km is 62 miles and 54 nautical miles. 40.4 knots are 46 mph and 20.8 m/s.
    expect(said({ speed: 'kt', distance: 'nmi' }, 'A1')).toEqual(['54 nmi', '230° 40 kt'])
    expect(said({ speed: 'm/s', distance: 'km' }, 'A1')).toEqual(['100 km', '230° 20.8 m/s'])
    expect(said({ speed: 'mph', distance: 'mi' }, 'A1')).toEqual(['62 mi', '230° 46 mph'])
    expect(said({ speed: 'kt', distance: 'km' }, 'D4')).toEqual(['60 km', 'not moving'])
    expect(said({ speed: 'kt', distance: 'km' }, 'C3')).toEqual(['200 km', 'no data'])
    // The bearing has no unit to choose, and heights stay in feet, hail in inches.
    const others = (units: Units) => inUnits(units).map((r) => STORM_COLUMNS.filter((c) => c.key !== 'distance' && c.key !== 'movement').map((c) => r.cells[c.key].text))
    expect(others({ speed: 'm/s', distance: 'km' })).toEqual(others({ speed: 'mph', distance: 'mi' }))
  })

  it('sorts by the number that the radar gave, whatever unit the cell says it in', () => {
    // As text, "9 mph" would come after "46 mph", and "100 km" before "30 km".
    const slow = [...storms, at('F6', 45, 9, 50, { movement: { fromDeg: 200, knots: 8 } }), at('G7', 45, 1200, 50, { movement: { fromDeg: 200, knots: 105 } })]
    for (const units of [{ speed: 'mph', distance: 'mi' }, { speed: 'kt', distance: 'nmi' }, { speed: 'm/s', distance: 'km' }] as const) {
      const table = stormTable({ storms: slow, rotations: shown }, RADAR, units)
      const ids = (column: StormColumn, down: boolean) => sortTable(table, { column, down }).map((r) => r.storm.id).join(' ')
      expect(ids('distance', false), units.distance).toBe('F6 B2 D4 A1 E5 C3 G7')
      expect(ids('distance', true), units.distance).toBe('G7 C3 E5 A1 D4 B2 F6')
      expect(ids('movement', true), units.speed).toBe('G7 A1 E5 B2 F6 D4 C3')
      expect(ids('movement', false), units.speed).toBe('D4 F6 B2 E5 A1 G7 C3')
      // What a cell is sorted by is the same number in every unit.
      expect(table.map((r) => [r.cells.distance.value, r.cells.movement.value])).toEqual(stormTable({ storms: slow, rotations: shown }, RADAR).map((r) => [r.cells.distance.value, r.cells.movement.value]))
    }
  })

  it('names the unit of a column in full where the pointer rests on its heading', () => {
    expect(columnHelp('movement')).toBe('Where it comes from, as with wind, and its speed in miles per hour. Sorted by speed.')
    expect(columnHelp('movement', { speed: 'kt', distance: 'mi' })).toBe('Where it comes from, as with wind, and its speed in knots. Sorted by speed.')
    expect(columnHelp('movement', { speed: 'm/s', distance: 'mi' })).toContain('its speed in meters per second')
    expect(columnHelp('distance', { speed: 'kt', distance: 'nmi' })).toBe('From the radar, over the ground, in nautical miles')
    expect(columnHelp('distance', { speed: 'kt', distance: 'km' })).toBe('From the radar, over the ground, in kilometers')
    expect(columnHelp('dbz', { speed: 'kt', distance: 'km' })).toBe('Strongest echo')
  })

  it('keeps "under" with a hail size that is only a limit, and says none where no hail is expected', () => {
    expect(row('B2').cells.size.text).toBe('under 0.50 in')
    const calm = stormTable({ storms: [storm('Z9', 40)], rotations: [] }, RADAR)[0]!
    expect([calm.cells.hail.text, calm.cells.severe.text, calm.cells.size.text]).toEqual(['0%', '0%', 'none'])
  })

  it('says "no data" where the radar gives nothing, and never a made-up number', () => {
    expect(texts('D4')).toEqual(['D4', '180°', '37 mi', 'no data', 'no data', 'no data', 'no data', 'no data', 'no data', 'not moving', 'none'])
    expect(texts('C3').slice(6, 10)).toEqual(['no data', 'no data', 'no data', 'no data']) // Too far away for hail, and no movement yet.
    const nowhere = stormTable(view, null)[0]!
    expect([nowhere.cells.bearing, nowhere.cells.distance]).toEqual([{ text: 'no data', value: null }, { text: 'no data', value: null }])
  })

  it('gives the strength only of rotation that the map shows, as the list does', () => {
    expect(stormTable({ storms, rotations: [spin('A1', 7)] }, RADAR, undefined, shown).map((r) => r.cells.rotation.text)).toEqual(['7', 'none', 'none', 'none', 'not shown'])
    const table = stormTable({ storms: [storm('T1', 50, {}, { tvs: true })], rotations: [] }, RADAR)[0]!
    expect(table.cells.rotation.text).toBe('TVS') // From the storm table, without a rotation of its own.
    expect(table.tvs).toBe(true)
  })

  it('says "none" under rotation only when the radar gave none: not for one that is switched off, and not while its rotation has not arrived', () => {
    const rotation = (view: Rotation[], all: Rotation[] | null) => stormTable({ storms, rotations: view }, RADAR, undefined, all).map((r) => r.cells.rotation)
    // The radar's rotation was loaded, and it has none for these storms.
    expect(rotation([], []).map((c) => c.text)).toEqual(['none', 'none', 'none', 'none', 'none'])
    // "Weaker rotation" is off, as it starts: B2 has a rotation of strength 4, which the details of the storm give.
    const weak = spin('B2', 4)
    const hidden = stormTable({ storms, rotations: [] }, RADAR, undefined, [weak])
    expect(hidden.map((r) => r.cells.rotation.text)).toEqual(['none', 'not shown', 'none', 'none', 'none'])
    expect(stormFacts(storms[1]!, status(storms, [weak]), false)).toContain('Rotation: strength 4 of 25, up to 46 mph, base 5,000 ft')
    // It is still rotation, so it comes before the storms without any, and after every strength on the map.
    expect(sortTable(stormTable({ storms, rotations: [spin('E5', 1)] }, RADAR, undefined, [weak, spin('E5', 1)]), { column: 'rotation', down: true }).map((r) => r.storm.id).join(' ')).toBe('E5 B2 A1 C3 D4')
    // The rotation has not arrived: nothing is known, which is not "none". Such rows go last either way.
    expect(rotation([], null)).toEqual(Array(5).fill({ text: 'no data', value: null }))
    const late = stormTable({ storms: [storms[0]!, storm('T1', 50, {}, { tvs: true }), storms[1]!], rotations: [] }, RADAR, undefined, null)
    expect(late.map((r) => r.cells.rotation.text)).toEqual(['no data', 'TVS', 'no data']) // The storm table still gives its tornado signature.
    for (const down of [true, false]) expect(sortTable(late, { column: 'rotation', down }).map((r) => r.storm.id)).toEqual(['T1', 'A1', 'B2'])
    // Left out, the map shows all there is.
    expect(stormTable({ storms, rotations: [] }, RADAR).map((r) => r.cells.rotation.text)).toEqual(['none', 'none', 'none', 'none', 'none'])
  })

  it('says under the rotation heading what "not shown" means', () => {
    expect(columnHelp('rotation')).toBe('Strength of its strongest rotation on the map, from 1 to 25. TVS marks a tornado signature. "Not shown": it has rotation that is switched off above.')
  })

  it('sorts by any column, both ways, with rows without a value last either way', () => {
    expect(order('id', false)).toBe('A1 B2 C3 D4 E5')
    expect(order('id', true)).toBe('E5 D4 C3 B2 A1')
    expect(order('distance', false)).toBe('B2 D4 A1 E5 C3')
    expect(order('bearing', false)).toBe('C3 B2 D4 A1 E5')
    expect(order('dbz', true)).toBe('B2 E5 A1 C3 D4')
    expect(order('dbz', false)).toBe('C3 A1 E5 B2 D4')
    expect(order('vil', true)).toBe('A1 B2 E5 C3 D4')
    expect(order('hail', true)).toBe('A1 E5 B2 C3 D4')
    expect(order('severe', false)).toBe('B2 E5 A1 C3 D4')
    expect(order('movement', true)).toBe('A1 E5 B2 D4 C3')
    expect(order('movement', false)).toBe('D4 B2 E5 A1 C3')
    expect(order('rotation', true)).toBe('E5 A1 B2 C3 D4') // A tornado signature before any rank.
  })

  it('sorts a limit just below the size it names, and a top that is "at least" just above', () => {
    expect(order('size', true)).toBe('A1 E5 B2 C3 D4') // 1.25 in, 0.50 in, under 0.50 in.
    expect(order('size', false)).toBe('B2 E5 A1 C3 D4')
    expect(order('top', true)).toBe('A1 E5 B2 C3 D4') // 41,200+ ft before 41,200 ft.
  })

  it('leaves equal rows in the order of the list, and the rows it was given untouched', () => {
    const same = stormTable({ storms: [storm('B2', 50), storm('A1', 50), storm('C3', 60)], rotations: [] }, RADAR)
    expect(sortTable(same, { column: 'dbz', down: true }).map((r) => r.storm.id)).toEqual(['C3', 'B2', 'A1'])
    expect(sortTable(same, { column: 'dbz', down: false }).map((r) => r.storm.id)).toEqual(['B2', 'A1', 'C3'])
    expect(sortTable(same, null).map((r) => r.storm.id)).toEqual(['B2', 'A1', 'C3'])
    expect(same.map((r) => r.storm.id)).toEqual(['B2', 'A1', 'C3'])
  })

  it('goes from a heading\'s usual order to the other way round, and then back to the most dangerous first', () => {
    const first = nextSort(null, 'dbz')
    expect(first).toEqual({ column: 'dbz', down: true })
    const second = nextSort(first, 'dbz')
    expect(second).toEqual({ column: 'dbz', down: false })
    expect(nextSort(second, 'dbz')).toBeNull()
    expect(nextSort(first, 'distance')).toEqual({ column: 'distance', down: false }) // Another heading starts anew: nearest first.
    expect(nextSort(nextSort(null, 'id'), 'id')).toEqual({ column: 'id', down: true })
  })

  it('says how the table is sorted', () => {
    expect(describeSort(null)).toBe('Most dangerous first, as in the list. Click a heading to sort by it.')
    expect(describeSort({ column: 'dbz', down: true })).toBe('Sorted by max dBZ, highest first.')
    expect(describeSort({ column: 'distance', down: false })).toBe('Sorted by distance, nearest first.')
    expect(describeSort({ column: 'id', down: false })).toBe('Sorted by ID, A to Z.')
    expect(describeSort({ column: 'movement', down: true })).toBe('Sorted by speed, fastest first.')
    expect(describeSort({ column: 'size', down: false })).toBe('Sorted by hail size, smallest first.')
  })
})
