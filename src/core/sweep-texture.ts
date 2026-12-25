/** Steps around the circle in the azimuth lookup: 0.05 degrees each. */
export const AZIMUTH_BINS = 7200

/** How far past its own edge a beam may reach, as a share of its width. */
const STRETCH = 0.25

/**
 * For each azimuth step, the row of the nearest beam plus one, or 0 where no
 * beam was recorded. The GPU uses this to find a pixel's beam in one read.
 */
export function buildAzimuthIndex(azimuthsDeg: Float32Array, widthDeg: number): Uint16Array {
  const index = new Uint16Array(AZIMUTH_BINS)
  const distance = new Float32Array(AZIMUTH_BINS).fill(Infinity)
  const step = 360 / AZIMUTH_BINS
  const reach = widthDeg * (0.5 + STRETCH)
  azimuthsDeg.forEach((azimuth, row) => {
    const first = Math.ceil((azimuth - reach) / step - 0.5)
    const last = Math.floor((azimuth + reach) / step - 0.5)
    for (let i = first; i <= last; i++) {
      const bin = ((i % AZIMUTH_BINS) + AZIMUTH_BINS) % AZIMUTH_BINS
      const away = Math.abs((i + 0.5) * step - azimuth)
      if (away < distance[bin]!) {
        distance[bin] = away
        index[bin] = row + 1
      }
    }
  })
  return index
}
