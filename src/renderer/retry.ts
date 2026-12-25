const FIRST_MS = 5000
const MOST_MS = 60_000

/**
 * How long to wait before asking again for something that has failed this many times in a
 * row: 5 seconds, then twice as long each time, a minute at most. With the feed out of reach
 * a loop would otherwise ask for every missing picture every few seconds for as long as it is open.
 */
export const retryWait = (failures: number): number => Math.min(FIRST_MS * 2 ** Math.max(0, failures - 1), MOST_MS)
