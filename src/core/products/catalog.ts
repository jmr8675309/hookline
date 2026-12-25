import { PALETTES } from '../colors'
import type { Reading } from '../sample'
import type { Product } from '../types'

export interface ProductInfo {
  id: Product
  /** The name a meteorologist knows. */
  name: string
  /** What a newcomer would call it. */
  plain: string
  /** One or two short sentences for someone who has never read a radar. */
  help: string
  group: 'Main' | 'Storms' | 'Rain and snow' | 'Fine detail'
  /** One picture per beam angle, one for the whole scan, or a cut from the national map. */
  per: 'tilt' | 'scan' | 'grid'
  /** Who worked it out. Shown in the app, so that our own estimates never look official. */
  by: 'measured' | 'hookline' | 'radar' | 'mrms'
}
export const MAKERS: Record<ProductInfo['by'], string> = {
  measured: 'Measured by the radar',
  hookline: 'Hookline\'s own estimate, not official',
  radar: 'From the radar\'s own software',
  mrms: 'Estimated from many radars (NOAA MRMS)',
}

export const CATALOG: readonly ProductInfo[] = [
  { id: 'REF', name: 'Reflectivity', plain: 'Rain and snow', group: 'Main', per: 'tilt', by: 'measured', help: 'How strongly rain, snow or hail echoes back. Yellow is heavy, red and purple are very heavy or hail.' },
  { id: 'CLEAN', name: 'Velocity', plain: 'Wind', group: 'Main', per: 'tilt', by: 'hookline', help: 'Wind along the beam. Blue blows toward the radar, orange blows away from it. Bright blue right beside bright orange can mean rotation.' },
  { id: 'SRV', name: 'Storm-relative velocity', plain: 'Wind inside storms', group: 'Main', per: 'tilt', by: 'hookline', help: 'Wind with the average movement of the storms taken out, so that rotation stands out. For a past scan, that is their movement at that time.' },
  { id: 'RHO', name: 'Correlation (CC)', plain: 'Same or mixed', group: 'Main', per: 'tilt', by: 'measured', help: 'How alike the things in the air are. Plain rain or snow is near 1. Low spots inside a storm can be hail, melting snow or debris.' },
  { id: 'ZDR', name: 'Differential reflectivity (ZDR)', plain: 'Drop shape', group: 'Main', per: 'tilt', by: 'measured', help: 'How flat the drops are. Big raindrops are flat and read high. Hail tumbles and reads near 0.' },
  { id: 'CREF', name: 'Composite reflectivity', plain: 'Strongest at any height', group: 'Storms', per: 'scan', by: 'hookline', help: 'The strongest echo at any height above each spot.' },
  { id: 'TOPS', name: 'Echo tops', plain: 'Storm height', group: 'Storms', per: 'scan', by: 'radar', help: 'How high the storm reaches above sea level. Taller usually means stronger.' },
  { id: 'VIL', name: 'VIL', plain: 'Water in the storm', group: 'Storms', per: 'scan', by: 'radar', help: 'All the water in the column above each spot. High values often come with hail.' },
  { id: 'MESH', name: 'Hail size now (MESH)', plain: 'Hail', group: 'Storms', per: 'grid', by: 'mrms', help: 'The largest hail expected, estimated from many radars. It can fall short of or go past the real size.' },
  { id: 'MESHMAX', name: 'Hail swath, last hour', plain: 'Hail, last hour', group: 'Storms', per: 'grid', by: 'mrms', help: 'The largest hail estimated at each spot over the last hour.' },
  { id: 'SHEAR', name: 'Azimuthal shear', plain: 'Spin', group: 'Storms', per: 'tilt', by: 'hookline', help: 'How quickly the wind changes from one beam to the next. Yellow to pink turns counterclockwise, like most tornadic storms. Only shown inside rain or stronger echo.' },
  { id: 'ROTATION', name: 'Rotation tracks, last hour', plain: 'Spin, last hour', group: 'Storms', per: 'grid', by: 'mrms', help: 'Where the air has been turning over the last hour. A long narrow streak is the path of a rotating storm. Places that no radar covers also look empty.' },
  { id: 'DEBRIS', name: 'Possible debris', plain: 'Possible debris', group: 'Storms', per: 'tilt', by: 'hookline', help: 'Spots that look like debris lofted by a tornado. A hint only. It can be wrong, and most tornadoes never show it. At the lowest angles it works between 3 and 80 miles from the radar. Higher angles reach less far.' },
  { id: 'CLASS', name: 'Precipitation type', plain: 'What is falling', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'The radar\'s best guess: rain, snow, hail and more. It sees the air above the ground, so rain at your house can still show as snow.' },
  { id: 'RATE', name: 'Rain rate', plain: 'How hard it rains', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'Rain per hour at this moment.' },
  { id: 'RAIN1', name: 'Rain, last hour', plain: 'Rain, last hour', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'How much rain fell in the last hour, estimated by the radar. Snow counts as the water it melts to.' },
  { id: 'RAINT', name: 'Rain, storm total', plain: 'Rain so far', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'How much has fallen since this rain began, estimated by the radar. Snow counts as the water it melts to.' },
  { id: 'KDP', name: 'Specific phase (KDP)', plain: 'Heavy rain signal', group: 'Fine detail', per: 'tilt', by: 'radar', help: 'Rises with the amount of liquid rain, and hail hardly affects it.' },
  { id: 'PHI', name: 'Differential phase', plain: 'Phase', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'The raw signal that KDP is made from.' },
  { id: 'SW', name: 'Spectrum width', plain: 'Turbulence', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'How mixed the wind speeds are within one spot. High values mean turbulence.' },
  { id: 'VEL', name: 'Velocity, raw', plain: 'Wind, raw', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'Velocity exactly as measured. Wind above the radar\'s limit wraps around and shows the wrong way.' },
]
export const PRODUCTS: readonly Product[] = CATALOG.map((p) => p.id)
export const infoOf = (id: Product): ProductInfo => CATALOG.find((p) => p.id === id)!
/** What the simple view offers. */
export const SIMPLE: readonly Product[] = ['REF', 'CLASS', 'CLEAN', 'ROTATION', 'MESHMAX', 'RAINT']

/** Kinds of precipitation, numbered as in the radar's own files, divided by ten. */
export const CLASSES: Record<number, string> = {
  1: 'Birds or insects', 2: 'Ground or false echo', 3: 'Ice crystals', 4: 'Dry snow', 5: 'Wet snow', 6: 'Rain', 7: 'Heavy rain',
  8: 'Big drops', 9: 'Graupel (soft hail)', 10: 'Hail with rain', 11: 'Large hail', 12: 'Giant hail', 14: 'Unknown',
}

/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MPH = 2.236936
const MM_PER_INCH = 25.4

const UNCOVERED_TEXT = 'No radar covers this place'

/** The value under the cursor, in the units people use. */
export function describeReading(product: Product, reading: Reading): string {
  if (reading.kind === 'folded') return 'Range folded'
  if (reading.kind === 'uncovered') return UNCOVERED_TEXT
  // Where no radar looked, the hail maps say so. The rotation map cannot tell.
  if (reading.kind === 'none' && (product === 'MESH' || product === 'MESHMAX')) return 'No hail found'
  if (reading.kind !== 'value') return 'No data'
  const { value: v } = reading
  const least = reading.atLeast ? 'at least ' : ''
  switch (product) {
    case 'REF': case 'CREF': return `${v.toFixed(1)} dBZ`
    case 'VEL': case 'CLEAN': case 'SRV': return `${Math.abs(v * MPH).toFixed(0)} mph${v < 0 ? ' toward' : v > 0 ? ' away' : ''} (${v.toFixed(1)} m/s)`
    case 'SW': return `${(v * MPH).toFixed(0)} mph (${v.toFixed(1)} m/s)`
    case 'ZDR': return `${v.toFixed(2)} dB`
    case 'RHO': return v.toFixed(3)
    case 'PHI': return `${v.toFixed(0)}°`
    case 'KDP': return `${v.toFixed(2)} °/km`
    case 'CLASS': return CLASSES[Math.round(v)] ?? 'Unknown'
    case 'TOPS': return `${least}${Math.round(v * 1000).toLocaleString('en-US')} ft`
    case 'VIL': return v >= 79.4 ? '80 kg/m² or more' : `${v.toFixed(1)} kg/m²`
    case 'RATE': return `${v.toFixed(2)} in/h`
    case 'RAIN1': case 'RAINT': return `${v.toFixed(2)} in`
    case 'MESH': case 'MESHMAX': return `${(v / MM_PER_INCH).toFixed(2)} in hail (${v.toFixed(0)} mm)`
    case 'SHEAR': case 'ROTATION': return `${(v / 1000).toFixed(4)} per second`
    case 'DEBRIS': return v >= 2 ? 'Strong signs of debris' : 'Possible debris, worth a look'
  }
}

/** The same in everyday words. */
export function describeSimply(product: Product, reading: Reading): string {
  if (reading.kind === 'folded') return 'Cannot tell'
  if (reading.kind === 'uncovered') return UNCOVERED_TEXT
  if (reading.kind !== 'value') return 'Nothing here'
  const { value: v } = reading
  const pick = (steps: [number, string][], low: string) => steps.findLast(([from]) => v >= from)?.[1] ?? low
  switch (product) {
    case 'REF': case 'CREF':
      // The steps are Hookline's own choice. The echo alone does not tell rain from snow.
      return pick([[20, 'Light rain or snow'], [35, 'Steady rain or snow'], [45, 'Heavy rain or snow'], [55, 'Very heavy rain, maybe hail'], [65, 'Hail likely']], 'Very light, may not reach the ground')
    case 'VEL': case 'CLEAN': case 'SRV': return `Wind ${Math.abs(v * MPH).toFixed(0)} mph ${v < 0 ? 'toward' : 'away from'} the radar`
    case 'ROTATION': case 'SHEAR': return pick([[6, 'Some spin'], [10, 'Clear spin'], [16, 'Strong spin']], 'Little or no spin')
    case 'MESH': case 'MESHMAX': return pick([[6, 'Pea-size hail possible'], [19, 'Penny-size hail possible'], [25, 'Quarter-size hail possible'], [44, 'Golf-ball-size hail possible'], [70, 'Baseball-size hail possible']], 'Tiny hail at most')
    case 'RAINT': case 'RAIN1': return `${v.toFixed(2)} inches of water (rain or melted snow)`
    default: return describeReading(product, reading)
  }
}

/** Text for the two ends of a product's color bar, in the unit the readout leads with. */
export function legendEnds(product: Product): [low: string, high: string] {
  const { stops, unit } = PALETTES[product]
  const [low, high] = [stops[0]![0], stops.at(-1)![0]]
  const mph = (v: number) => Math.abs(v * MPH).toFixed(0)
  switch (product) {
    case 'VEL': case 'CLEAN': case 'SRV': return [`${mph(low)} mph toward`, `${mph(high)} mph away`]
    case 'SW': return [mph(low), `${mph(high)} mph`]
    case 'PHI': return [String(low), `${high}°`]
    case 'MESH': case 'MESHMAX': return [(low / MM_PER_INCH).toFixed(1), `${(high / MM_PER_INCH).toFixed(0)} in`]
    case 'TOPS': return ['1,000', `${high},000 ft`]
    case 'SHEAR': return ['clockwise', 'counterclockwise']
    case 'ROTATION': return ['weak', 'strong spin']
    default: return [String(low), `${high} ${unit}`.trim()]
  }
}
