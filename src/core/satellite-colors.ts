import { colorAt, type Palette } from './colors'
import type { Reading } from './sample'
import type { SatelliteBand } from './satellite'

/** Colder than nearly any ground, so what the satellite sees is a cloud top. Colors start here. */
const CLOUD_TOP_C = -40

/**
 * Original palettes for this app. They stay dull and leave out the greens, yellows and
 * reds of the radar, so that a storm on top always stands out.
 */
export const SATELLITE_PALETTES: Record<SatelliteBand, Palette> = {
  IR: {
    unit: '°C',
    stops: [
      [-90, '#c3b8cf'], [-80, '#8a7ca3'], [-70, '#5d5080'], [-60, '#3d3a62'], [-50, '#474d68'],
      [CLOUD_TOP_C, '#7c7f82'], [-20, '#5d6063'], [0, '#3b3d3f'], [20, '#1e1f21'], [40, '#0b0b0c'],
    ],
  },
  VAPOR: {
    unit: '°C',
    stops: [[-75, '#aab4bd'], [-55, '#78848f'], [-40, '#515c67'], [-28, '#33383f'], [-18, '#2a231f'], [-5, '#46352a']],
  },
  /** Dark parts get more room, as on a photo, so that thin cloud over dark ground shows. */
  VISIBLE: { unit: '%', stops: [[0, '#060606'], [0.1, '#303030'], [0.3, '#5c5c5c'], [0.6, '#868686'], [1, '#b0b0b0']] },
}

const SHIFT = 'Satellites look from the side, so high clouds appear shifted away from the point beneath the satellite, for the United States mostly northward. A tall storm is often off by 5 to 15 miles, so cloud and radar echo do not line up exactly.'

export interface BandInfo {
  name: string
  /** What a newcomer would call it. */
  plain: string
  help: string
}
export const BANDS: Record<SatelliteBand, BandInfo> = {
  IR: {
    name: 'Infrared', plain: 'Clouds, day and night',
    help: `How warm the top of what the satellite sees is. Dark gray is warm ground, light gray is cloud, blue and purple are the cold tops of high clouds and storms. A cold top does not always mean rain, and very cold ground can look like cloud. ${SHIFT}`,
  },
  VAPOR: {
    name: 'Water vapor', plain: 'Moist and dry air high up',
    help: `Moisture high in the air, not at the ground. Pale is moist air or high cloud, brown is dry air. ${SHIFT}`,
  },
  VISIBLE: {
    name: 'Visible', plain: 'Clouds by daylight',
    help: `Sunlight reflected back to space, like a black and white photo. It is dark at night and dim when the sun is low. Snow looks white too. ${SHIFT}`,
  },
}
export const FLASH_HELP = 'Lightning seen by the satellite, inside clouds as well as to the ground. Marks fade as they get older. The sensor sees spots about 5 to 9 miles wide, so a mark is not the exact place of a strike.'

/** For the graphics card: the palette in even steps from its lowest to its highest value. */
export const COLOR_STEPS = 1024
export function buildColors(band: SatelliteBand): Uint8Array {
  const palette = SATELLITE_PALETTES[band]
  const [low, high] = valueRange(band)
  const table = new Uint8Array(COLOR_STEPS * 4)
  for (let i = 0; i < COLOR_STEPS; i++) table.set([...colorAt(palette, low + ((high - low) * i) / (COLOR_STEPS - 1)), 255], i * 4)
  return table
}

export function valueRange(band: SatelliteBand): [low: number, high: number] {
  const { stops } = SATELLITE_PALETTES[band]
  return [stops[0]![0], stops.at(-1)![0]]
}

/** Text for the two ends of the color bar. */
export function satelliteEnds(band: SatelliteBand): [low: string, high: string] {
  const [low, high] = valueRange(band)
  return band === 'VISIBLE' ? ['0', '100%'] : [`${low}`, `${high} °C`]
}

export function describeSatellite(band: SatelliteBand, reading: Reading): string {
  if (reading.kind !== 'value') return 'No satellite data'
  if (band === 'VISIBLE') return `Sunlight reflected ${Math.round(reading.value * 100)}%`
  const what = band === 'VAPOR' ? 'Water vapor layer' : reading.value < CLOUD_TOP_C ? 'Cloud top' : 'Ground or cloud'
  return `${what} ${Math.round(reading.value) || 0} °C` // Never "-0".
}
