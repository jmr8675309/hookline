const MIN = 60_000

/** Clocks may differ a little. A scan further ahead than this means one of them is wrong. */
const AHEAD_LIMIT_MS = 2 * MIN

export const ageLevel = (ms: number): 'fresh' | 'aging' | 'stale' | 'unknown' =>
  ms < -AHEAD_LIMIT_MS ? 'unknown' : ms > 20 * MIN ? 'stale' : ms > 10 * MIN ? 'aging' : 'fresh'

export function formatAge(ms: number): string {
  if (ageLevel(ms) === 'unknown') return "age unknown, check this computer's clock"
  const minutes = Math.floor(ms / MIN)
  if (minutes < 1) return 'under 1 min old'
  if (minutes < 60) return `${minutes} min old`
  const hours = Math.floor(minutes / 60)
  if (hours >= 48) return `${Math.floor(hours / 24)} days old`
  return hours < 24 && minutes % 60 ? `${hours} h ${minutes % 60} min old` : `${hours} h old`
}
