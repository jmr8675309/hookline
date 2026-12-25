import type { Movement } from '../level3/storms'

/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MS_PER_KNOT = 1852 / 3600

/** Where storms come from, and how fast. */
export interface Motion { fromDeg: number; ms: number }

/**
 * The average of all storms, as arrows added up. This is also what the radar's own
 * storm-relative velocity uses: NWS document 2620003, storm relative mean radial velocity.
 */
export function averageMotion(movements: readonly (Movement | null)[]): Motion | null {
  const known = movements.filter((m) => m !== null)
  if (known.length === 0) return null
  const mean = (part: (rad: number) => number) => known.reduce((sum, m) => sum + part((m.fromDeg * Math.PI) / 180) * m.knots, 0) / known.length
  const [east, north] = [mean(Math.sin), mean(Math.cos)]
  return { fromDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360, ms: Math.hypot(east, north) * MS_PER_KNOT }
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MPH = 2.236936

/** Where the storms go, as opposed to where they come from. */
export function describeMotion({ fromDeg, ms }: Motion): string {
  const mph = Math.round(ms * MPH)
  return mph < 1 ? 'hardly moving' : `${POINTS[Math.round(((fromDeg + 180) % 360) / 45) % 8]} at ${mph} mph`
}
