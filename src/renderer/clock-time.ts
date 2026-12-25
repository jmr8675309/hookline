const TIME = { hour: 'numeric', minute: '2-digit' } as const
const DATE_AND_TIME = { month: 'short', day: 'numeric', ...TIME } as const

/** Making a formatter takes far longer than using one, and every heading needs two times, so the pair is kept. */
let kept: { offset: number; time: Intl.DateTimeFormat; dateAndTime: Intl.DateTimeFormat } | null = null

/**
 * A time of day as this PC writes it, with the date when that is not today. Nothing for a
 * time that is not known.
 */
export function clockTime(ms: number, nowMs: number): string {
  if (!Number.isFinite(ms)) return ''
  const [then, now] = [new Date(ms), new Date(nowMs)]
  // A formatter keeps the time zone it was made in, so a new pair is made when the PC's zone changes.
  const offset = now.getTimezoneOffset()
  if (kept?.offset !== offset) kept = { offset, time: new Intl.DateTimeFormat([], TIME), dateAndTime: new Intl.DateTimeFormat([], DATE_AND_TIME) }
  return (then.toDateString() === now.toDateString() ? kept.time : kept.dateAndTime).format(then)
}
