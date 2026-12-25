import { describe, expect, it } from 'vitest'
import { AVERAGE, averageMotion, chosenMotion, describeChoice, describeLost, describeNone, describeTaken, followedBack, isOver, MAX_TYPED_KNOTS, maxTyped, motionOf, readTyped, scanMotion, typedIn, type MotionChoice } from '../src/core/products/motion'
import { stormRelative } from '../src/core/products/derive'
import type { Movement } from '../src/core/level3/storms'
import type { MomentSweep } from '../src/core/types'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m. A knot is a nautical mile, 1852 m, per hour.
const M_PER_MILE = 1609.344

/** Three storms that move alike, and one that turns right of them and is slower: the one an expert looks at. */
const LEFT: Movement = { fromDeg: 225, knots: 40 }
const RIGHT: Movement = { fromDeg: 260, knots: 25 }
const IDS = ['A1', 'B2', 'C3', 'R9', 'N0']
const scan = scanMotion([LEFT, LEFT, LEFT, RIGHT, null], IDS)!
const storm = (id: string): MotionChoice => ({ by: 'storm', id })

describe('whose movement is taken out', () => {
  it('keeps each storm beside the average, and leaves out a storm without a movement', () => {
    expect(scan).toMatchObject(averageMotion([LEFT, LEFT, LEFT, RIGHT])!)
    expect(Object.keys(scan.storms)).toEqual(['A1', 'B2', 'C3', 'R9'])
    expect(scan.storms['R9']).toEqual(motionOf(RIGHT))
    expect(scanMotion([null], ['N0'])).toBeNull()
    expect(scanMotion([LEFT])!.storms).toEqual({})
  })

  it('takes out the chosen storm and not the average, which is off by many knots for the one that turns right', () => {
    expect(chosenMotion(AVERAGE, scan)).toBe(scan)
    const own = chosenMotion(storm('R9'), scan)!
    expect(own).toEqual(motionOf(RIGHT))
    const arrow = ({ fromDeg, ms }: { fromDeg: number; ms: number }) => [Math.sin((fromDeg * Math.PI) / 180) * ms, Math.cos((fromDeg * Math.PI) / 180) * ms]
    const [a, b] = [arrow(scan), arrow(own)]
    expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!)).toBeGreaterThan(5) // Meters per second left in the picture of that storm.
  })

  it('changes the picture: wind along the chosen storm\'s own movement comes out as zero', () => {
    const own = chosenMotion(storm('R9'), scan)!
    // One beam that looks the way the storm goes, and wind that is exactly its movement.
    const toDeg = (RIGHT.fromDeg + 180) % 360
    const code = (ms: number) => Math.round(ms * 100 + 22_500)
    const sweep: MomentSweep = {
      moment: 'VEL', elevationDeg: 0, startMs: 0, azWidthDeg: 1, azimuthsDeg: Float32Array.of(toDeg), gateCount: 1, firstGateKm: 10, gateKm: 0.25,
      scale: 100, offset: 22_500, raw: Uint16Array.of(code(own.ms)),
    }
    const left = (by: { fromDeg: number; ms: number }) => {
      const out = stormRelative(sweep, by)
      return (out.raw[0]! - out.offset) / out.scale
    }
    expect(Math.abs(left(own))).toBeLessThan(0.06) // The picture has steps of 0.1 m/s.
    expect(Math.abs(left(scan))).toBeGreaterThan(2.5) // With the average, that storm keeps wind that is only its movement.
  })

  it('never lets another movement stand in for a chosen storm that has none', () => {
    expect(chosenMotion(storm('N0'), scan)).toBeNull()
    expect(chosenMotion(storm('Z9'), scan)).toBeNull()
    expect(chosenMotion(storm('toString'), scan)).toBeNull()
    expect(chosenMotion(storm('A1'), null)).toBeNull()
    expect(chosenMotion(AVERAGE, null)).toBeNull()
    // A scan from a feed that names no storms still has its average.
    const bare = { fromDeg: 270, ms: 10 } as unknown as typeof scan
    expect(chosenMotion(AVERAGE, bare)).toBe(bare)
    expect(chosenMotion(storm('A1'), bare)).toBeNull()
  })

  it('uses a typed movement for every scan, with or without storms', () => {
    const typed: MotionChoice = { by: 'typed', motion: { fromDeg: 250, ms: 12 } }
    expect(chosenMotion(typed, scan)).toBe(typed.motion)
    expect(chosenMotion(typed, null)).toBe(typed.motion)
  })
})

describe('what is said about it', () => {
  const own = chosenMotion(storm('R9'), scan)!

  it('names whose movement a map took out, in the full view as the radar reports it', () => {
    expect(describeTaken(AVERAGE, scan, scan, false)).toBe('from 231° at 41 mph, average of 4 storms')
    expect(describeTaken(AVERAGE, scan, scan, false, 'kt')).toBe('from 231° at 35 kt, average of 4 storms')
    expect(describeTaken(AVERAGE, scan, { fromDeg: 1, ms: 1 } as unknown as typeof scan, false)).toMatch(/average of all storms$/)
    expect(describeTaken(storm('R9'), own, scan, false)).toBe('storm R9, from 260° at 29 mph')
    expect(describeTaken(storm('R9'), own, scan, false, 'kt')).toBe('storm R9, from 260° at 25 kt')
    expect(describeTaken(storm('R9'), own, scan, false, 'm/s')).toBe('storm R9, from 260° at 12.9 m/s')
    expect(describeTaken({ by: 'typed', motion: own }, own, null, false)).toBe('typed by you, from 260° at 29 mph')
    expect(describeTaken({ by: 'typed', motion: own }, own, null, false, 'kt')).toBe('typed by you, from 260° at 25 kt')
  })

  it('keeps plain words and miles per hour in the simple view, whatever unit the full view has', () => {
    for (const unit of ['mph', 'kt', 'm/s'] as const) {
      expect(describeTaken(AVERAGE, scan, scan, true, unit)).toBe('northeast at 41 mph, average of 4 storms')
      expect(describeTaken(AVERAGE, scanMotion([LEFT], ['A1'])!, scanMotion([LEFT], ['A1']), true, unit)).toBe('northeast at 46 mph, average of 1 storm')
      expect(describeTaken(storm('R9'), own, scan, true, unit)).toBe('the storm you chose, east at 29 mph')
      expect(describeChoice(AVERAGE, scan, { name: 'Wind inside storms', simple: true, past: false, unit })).toBe('Wind inside storms takes out the average movement of 4 storms, northeast at 41 mph.')
    }
  })

  it('leaves the radar\'s code for a storm out of the simple view', () => {
    const said = [
      describeTaken(storm('R9'), own, scan, true), describeNone(storm('R9'), true, false),
      describeChoice(storm('R9'), scan, { name: 'Wind inside storms', simple: true, past: false }),
    ]
    for (const text of said) {
      expect(text).toContain('the storm you chose')
      expect(text).not.toMatch(/\b[A-Z]\d\b/)
    }
  })

  it('says in the panel what is taken out now, and that a past scan has its own', () => {
    const at = { name: 'Storm-relative velocity', simple: false, past: false }
    expect(describeChoice(AVERAGE, scan, at)).toBe('Storm-relative velocity takes out the average movement of 4 storms, from 231° at 41 mph.')
    expect(describeChoice(AVERAGE, scan, { ...at, unit: 'kt' })).toBe('Storm-relative velocity takes out the average movement of 4 storms, from 231° at 35 kt.')
    expect(describeChoice(AVERAGE, null, at)).toBe('Storm-relative velocity takes out the average movement of all storms. The radar gives none right now.')
    expect(describeChoice(storm('R9'), scan, at)).toBe('Storm-relative velocity takes out the movement of storm R9, from 260° at 29 mph.')
    expect(describeChoice(storm('R9'), scan, { ...at, unit: 'kt' })).toBe('Storm-relative velocity takes out the movement of storm R9, from 260° at 25 kt.')
    expect(describeChoice(storm('N0'), scan, at)).toBe('Storm-relative velocity takes out the movement of storm N0. The radar gives none for it right now.')
    expect(describeChoice(storm('R9'), scan, { ...at, past: true })).toBe('Storm-relative velocity takes out the movement of storm R9, as it was at the time of each scan.')
    expect(describeChoice(AVERAGE, scan, { ...at, past: true })).toBe('Storm-relative velocity takes out the average movement of all storms, as it was at the time of each scan.')
    expect(describeChoice({ by: 'typed', motion: own }, null, { ...at, past: true })).toBe('Storm-relative velocity takes out the movement you typed, from 260° at 29 mph.')
    expect(describeChoice({ by: 'typed', motion: own }, null, { ...at, past: true, unit: 'm/s' })).toBe('Storm-relative velocity takes out the movement you typed, from 260° at 12.9 m/s.')
  })

  it('says on the map that the chosen storm has no movement in a scan, and where to go back', () => {
    expect(describeNone(storm('R9'), false, false)).toBe('The radar gave no movement for storm R9 at this scan, so this picture cannot be made. Under Storms you can take out the average instead.')
    expect(describeNone(storm('R9'), false, true)).toContain('gives no movement for storm R9 right now')
  })
})

describe('a chosen storm in older scans', () => {
  // The radar has a letter and a digit for a storm, and gives a code that is free again to a new storm.
  const having = (...ids: string[]) => scanMotion(ids.map(() => LEFT), ids)!

  it('is the same storm only as far back as its code has a movement in every scan', () => {
    // Newest first. The storm that is A1 now was new in the fourth scan, where the radar gave it no movement yet. Before that, A1 was another storm.
    const back = [having('A1', 'B2'), having('A1', 'B2'), having('A1'), having('B2'), having('A1', 'B2'), having('A1')]
    for (const scans of [0, 1, 2, 3]) expect(followedBack('A1', back.slice(0, scans)), String(scans)).toBe(true)
    for (const scans of [4, 5, 6]) expect(followedBack('A1', back.slice(0, scans)), String(scans)).toBe(false)
    expect(followedBack('B2', back.slice(0, 2))).toBe(true)
    expect(followedBack('B2', back)).toBe(false)
    expect(followedBack('toString', back.slice(0, 1))).toBe(false)
  })

  it('does not follow a storm through a scan that has no movement at all', () => {
    // Null is what a scan has when the radar gave no movement, and also when its file of storm tracks is missing.
    expect(followedBack('A1', [having('A1'), null, having('A1')])).toBe(false)
    // A feed that names no storms cannot say whose code it was.
    expect(followedBack('A1', [having('A1'), { fromDeg: 270, ms: 10 } as unknown as typeof scan])).toBe(false)
  })

  it('does not say either way while a scan in between is not known yet, unless a newer one already shows the gap', () => {
    expect(followedBack('A1', [having('A1'), undefined, having('A1')])).toBeUndefined()
    expect(followedBack('A1', [having('A1'), undefined, having('B2')])).toBeUndefined()
    expect(followedBack('A1', [having('B2'), undefined, having('A1')])).toBe(false)
  })

  it('says on the map that the storm cannot be followed that far back, and where to go back to the average', () => {
    expect(describeLost(storm('R9'), false)).toBe('Storm R9 cannot be followed back to this scan, so this picture cannot be made. Under Storms you can take out the average instead.')
    expect(describeLost(storm('R9'), true)).toBe('The storm you chose cannot be followed back to this scan, so this picture cannot be made. Under Storms you can take out the average instead.')
  })

  it('does not say that the radar lost the storm, which a missing file of storm tracks would make untrue', () => {
    for (const simple of [false, true]) expect(describeLost(storm('R9'), simple), String(simple)).not.toMatch(/radar|track/i)
  })
})

describe('a chosen storm that is over', () => {
  const status = (ids: string[], more: object = {}) => ({ loading: false, problem: null, storms: ids.map((id) => ({ id })), ...more })

  it('is over when the radar has reported and no longer tracks it', () => {
    expect(isOver(storm('A1'), status(['B2']))).toBe(true)
    expect(isOver(storm('A1'), status([]))).toBe(true)
    expect(isOver(storm('A1'), status(['A1', 'B2']))).toBe(false)
  })
  it('is not over while nothing is known, or while its data may only be late', () => {
    expect(isOver(storm('A1'), status([], { loading: true }))).toBe(false)
    expect(isOver(storm('A1'), status(['B2'], { problem: 'Storm tracks could not be updated. Trying again.' }))).toBe(false)
  })
  it('never ends the average or a typed movement', () => {
    expect(isOver(AVERAGE, status([]))).toBe(false)
    expect(isOver({ by: 'typed', motion: { fromDeg: 0, ms: 1 } }, status([]))).toBe(false)
  })
})

describe('a typed movement', () => {
  it('reads where it comes from in degrees and its speed in knots', () => {
    expect(readTyped('225', '40')).toEqual(motionOf({ fromDeg: 225, knots: 40 }))
    expect(readTyped(' 7.5 ', '0')).toEqual({ fromDeg: 7.5, ms: 0 })
    expect(readTyped('360', '12')).toMatchObject({ fromDeg: 0 })
  })
  it('refuses what is not a direction or a speed, with a sentence that says what to type', () => {
    for (const from of ['', 'sw', '-10', '361', '1e2', '12abc', 'NaN']) expect(readTyped(from, '30')).toBe('Type the direction it comes from, from 0 to 360 degrees.')
    for (const knots of ['', 'fast', '-1', String(MAX_TYPED_KNOTS + 1), 'Infinity']) expect(readTyped('225', knots)).toBe(`Type its speed, from 0 to ${MAX_TYPED_KNOTS} knots.`)
  })

  it('reads the speed in the unit it was typed in', () => {
    const ms = (read: ReturnType<typeof readTyped>) => (read as { ms: number }).ms
    expect(ms(readTyped('225', '40', 'kt'))).toBe(motionOf({ fromDeg: 225, knots: 40 }).ms)
    expect(ms(readTyped('225', '40', 'mph'))).toBeCloseTo((40 * M_PER_MILE) / 3600, 12)
    expect(ms(readTyped('225', '17.5', 'm/s'))).toBe(17.5)
    // The same 40 is another movement in each unit, and each is said back as it was typed.
    expect(describeTaken({ by: 'typed', motion: readTyped('180', '40', 'mph') as never }, readTyped('180', '40', 'mph') as never, null, false, 'mph')).toBe('typed by you, from 180° at 40 mph')
    expect(describeTaken({ by: 'typed', motion: readTyped('180', '40', 'kt') as never }, readTyped('180', '40', 'kt') as never, null, false, 'mph')).toBe('typed by you, from 180° at 46 mph')
  })

  it('calls a typed movement that would be written as zero "hardly moving", on the map and in the panel', () => {
    // 0.45 knots is just over half a mile per hour, and knots are written whole.
    const typed = readTyped('250', '0.45', 'kt') as { fromDeg: number; ms: number }
    const choice: MotionChoice = { by: 'typed', motion: typed }
    expect(describeTaken(choice, typed, null, false, 'kt')).toBe('typed by you, hardly moving')
    expect(describeChoice(choice, null, { name: 'Storm-relative velocity', simple: false, past: false, unit: 'kt' })).toBe('Storm-relative velocity takes out the movement you typed, hardly moving.')
    expect(describeTaken(choice, typed, null, false, 'mph')).toBe('typed by you, from 250° at 1 mph')
    const half = readTyped('250', '0.5', 'kt') as { fromDeg: number; ms: number }
    expect(describeTaken({ by: 'typed', motion: half }, half, null, false, 'kt')).toBe('typed by you, from 250° at 1 kt')
  })

  it('has the same limit in every unit, and names it in the unit that is typed', () => {
    expect([maxTyped('kt'), maxTyped('mph'), maxTyped('m/s')]).toEqual([200, 230, 102])
    expect(readTyped('225', '230', 'mph')).toMatchObject({ fromDeg: 225 })
    expect(readTyped('225', '231', 'mph')).toBe('Type its speed, from 0 to 230 miles per hour.')
    expect(readTyped('225', '102', 'm/s')).toMatchObject({ fromDeg: 225 })
    expect(readTyped('225', '103', 'm/s')).toBe('Type its speed, from 0 to 102 meters per second.')
    expect(readTyped('225', '201', 'kt')).toBe('Type its speed, from 0 to 200 knots.')
    expect(readTyped('400', '30', 'mph')).toBe('Type the direction it comes from, from 0 to 360 degrees.')
  })

  it('shows a typed speed in another unit when the unit is changed, and leaves what is not a number alone', () => {
    expect(typedIn('35', 'kt', 'mph')).toBe('40.3')
    expect(typedIn('35', 'kt', 'm/s')).toBe('18')
    expect(typedIn('40', 'mph', 'kt')).toBe('34.8')
    expect(typedIn('40', 'mph', 'mph')).toBe('40')
    expect(typedIn(' 40.50 ', 'mph', 'mph')).toBe(' 40.50 ') // The same unit: as it was typed.
    expect(typedIn('0', 'kt', 'mph')).toBe('0')
    for (const text of ['', 'fast', '-1', '1e2']) expect(typedIn(text, 'kt', 'mph')).toBe(text)
    // What the box shows in the other unit is the same speed, to a tenth of that unit.
    const [typed, shown] = [readTyped('250', '35', 'kt'), readTyped('250', typedIn('35', 'kt', 'mph'), 'mph')] as { ms: number }[]
    expect(Math.abs(typed!.ms - shown!.ms)).toBeLessThan(0.05 * (M_PER_MILE / 3600))
  })
})
