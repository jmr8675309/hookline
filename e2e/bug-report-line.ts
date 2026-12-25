import { isSoftwareRenderer } from '../src/core/system'

// What the test of the finished app takes from About's line for bug reports. The app writes that
// line with bugReport in src/core/system.ts, and tests/finished-app.test.ts holds this to its words.

/** Other words may join the line. These few say that it is the right one: it always ends with what is known of the map's speed. */
export const isBugReportLine = (line: string): boolean => /For bug reports/.test(line) && /map speed: /.test(line)

/**
 * Why the lines that were read do not show that a graphics card draws the map. Empty when they do.
 * No line at all is a reason too: then nothing is known, which is not the same as nothing wrong.
 */
export function graphicsDoubts(about: readonly string[]): string[] {
  if (about.length === 0) return ['No line for bug reports could be read, so it is not known what draws the map.']
  return about.flatMap((line) => {
    const driver = /graphics: ([^·]*)/.exec(line)?.[1]?.trim()
    if (!driver || driver === 'not named') return [`The app could not name what draws the map: ${line}`]
    if (isSoftwareRenderer(driver) || /no graphics card/i.test(line)) return [`The processor draws the map, not a graphics card: ${line}`]
    return []
  })
}

/** True when the line tells of a move of the map and not "not measured yet": a rate, or how few pictures came when no two came in a row. */
export const hasSpeed = (line: string): boolean => /frames a second|pictures? in [\d.]+ seconds of moving/.test(line)

/**
 * Says so when the speed of a reading can be an older one. `before` is the line as it was before the
 * map was moved for this reading. The app's meter keeps the last move in which the map was drawn until the next one
 * (FrameMeter in src/core/system.ts), so a speed that was there before stays when the map then does
 * not move. Null when the speed is this reading's own, or when there is none.
 */
export function olderSpeedNote(before: string, after: string): string | null {
  return hasSpeed(before) && hasSpeed(after) ? 'The map had already moved before this reading, so this speed can be the one from then.' : null
}
