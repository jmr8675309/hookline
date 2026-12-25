import { isSoftwareRenderer } from '../src/core/system'

// What the test of the finished app takes from About's line for bug reports. The app writes that
// line with bugReport in src/core/system.ts, and tests/finished-app.test.ts holds this to its words.

/** Other words may join the line. These few say that it is the right one. */
export const isBugReportLine = (line: string): boolean => /For bug reports/.test(line) && /frames a second|not measured/.test(line)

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
