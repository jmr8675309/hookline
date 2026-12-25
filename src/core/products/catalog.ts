import { hiddenAt, type Palette } from '../colors'
import { feet, speed, UNIT_WORDS, type DistanceUnit, type SpeedUnit } from '../format'
import { CLASSES, SLOT_OF, slotInfo, stepAt, type ColorSet } from '../palettes'
import type { Reading } from '../sample'
import type { Product } from '../types'

export interface ProductInfo {
  id: Product
  /** The name a meteorologist knows. */
  name: string
  /** What a newcomer would call it. */
  plain: string
  /** One or two short sentences for someone who has never read a radar. Where it names colors, a test holds them to the palette and to the steps of the reading. */
  help: string
  /** The same for when someone has picked other colors, where `help` names the colors Hookline starts with. */
  helpOtherColors?: string
  /** `help` with its distances in another unit, where it names a distance that Hookline works with. The full view asks for it: `help` itself has miles, as the simple view always does. */
  helpIn?: (distance: DistanceUnit) => string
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

/**
 * How far from the radar debris is looked for at the lowest angles: from 5 to 130 km (MIN_KM and
 * MAX_KM in debris.ts). In miles that is 3.1 to 80.8, and in nautical miles 2.7 to 70.2: a mile
 * is 1609.344 m and a nautical mile 1852 m, exactly (NIST Special Publication 811 (2008),
 * appendix B.8). The help gives whole numbers, and never a far end beyond the real one.
 */
const DEBRIS_REACH: Record<DistanceUnit, readonly [near: number, far: number]> = { mi: [3, 80], km: [5, 130], nmi: [3, 70] }
const debrisHelp = (distance: DistanceUnit): string =>
  `Spots that look like debris lofted by a tornado. A hint only. It can be wrong, and most tornadoes never show it. At the lowest angles it works between ${DEBRIS_REACH[distance][0]} and ${DEBRIS_REACH[distance][1]} ${UNIT_WORDS[distance]} from the radar. Higher angles reach less far.`

export const CATALOG: readonly ProductInfo[] = [
  { id: 'REF', name: 'Reflectivity', plain: 'Rain and snow', group: 'Main', per: 'tilt', by: 'measured', help: 'How strongly rain, snow or hail echoes back. Green is light, yellow is steady, orange is heavy, red is very heavy, purple is likely hail.', helpOtherColors: 'How strongly rain, snow or hail echoes back. The colors are your own choice: the bar at the bottom of the map shows which is which.' },
  { id: 'CLEAN', name: 'Velocity', plain: 'Wind', group: 'Main', per: 'tilt', by: 'hookline', help: 'Wind along the beam. Blue blows toward the radar, orange blows away from it. Wind blowing across the beam does not show, so the real wind can be stronger. Bright blue right beside bright orange can mean rotation.', helpOtherColors: 'Wind along the beam, toward the radar or away from it. Wind blowing across the beam does not show, so the real wind can be stronger. The colors are your own choice: the bar at the bottom of the map shows which is which. Strong wind toward the radar right beside strong wind away from it can mean rotation.' },
  { id: 'SRV', name: 'Storm-relative velocity', plain: 'Wind inside storms', group: 'Main', per: 'tilt', by: 'hookline', help: 'Wind with the movement of storms taken out, so that rotation stands out: their average, unless you choose or type one under Storms. Wind blowing across the beam does not show, so the real wind can be stronger.' },
  { id: 'RHO', name: 'Correlation (CC)', plain: 'Same or mixed', group: 'Main', per: 'tilt', by: 'measured', help: 'How alike the things in the air are. Plain rain or snow is near 1. Low spots inside a storm can be hail, melting snow or debris.' },
  { id: 'ZDR', name: 'Differential reflectivity (ZDR)', plain: 'Drop shape', group: 'Main', per: 'tilt', by: 'measured', help: 'How flat the drops are. Big raindrops are flat and read high. Hail tumbles and reads near 0.' },
  { id: 'CREF', name: 'Composite reflectivity', plain: 'Strongest at any height', group: 'Storms', per: 'scan', by: 'hookline', help: 'The strongest echo at any height above each spot.' },
  { id: 'TOPS', name: 'Echo tops', plain: 'Storm height', group: 'Storms', per: 'scan', by: 'radar', help: 'How high the storm reaches above sea level. Taller usually means stronger.' },
  { id: 'VIL', name: 'VIL', plain: 'Water in the storm', group: 'Storms', per: 'scan', by: 'radar', help: 'All the water in the column above each spot. High values often come with hail.' },
  { id: 'MESH', name: 'Hail size now (MESH)', plain: 'Hail', group: 'Storms', per: 'grid', by: 'mrms', help: 'The largest hail expected, estimated from many radars. It can fall short of or go past the real size.' },
  { id: 'MESHMAX', name: 'Hail swath, last hour', plain: 'Hail, last hour', group: 'Storms', per: 'grid', by: 'mrms', help: 'The largest hail estimated at each spot over the last hour.' },
  { id: 'SHEAR', name: 'Azimuthal shear', plain: 'Spin', group: 'Storms', per: 'tilt', by: 'hookline', help: 'How quickly the wind changes from one beam to the next. Yellow to pink turns counterclockwise, like most tornadic storms. Only shown inside rain or stronger echo.', helpOtherColors: 'How quickly the wind changes from one beam to the next. Most tornadic storms turn counterclockwise. The colors are your own choice: the bar at the bottom of the map shows which way each one turns. Only shown inside rain or stronger echo.' },
  { id: 'ROTATION', name: 'Rotation tracks, last hour', plain: 'Spin, last hour', group: 'Storms', per: 'grid', by: 'mrms', help: 'Where the air has been turning over the last hour. A long narrow streak is the path of a rotating storm. Places that no radar covers also look empty.' },
  { id: 'DEBRIS', name: 'Possible debris', plain: 'Possible debris', group: 'Storms', per: 'tilt', by: 'hookline', help: debrisHelp('mi'), helpIn: debrisHelp },
  { id: 'CLASS', name: 'Precipitation type', plain: 'What is falling', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'The radar\'s best guess: rain, snow, hail and more. It sees the air above the ground, so rain at your house can still show as snow.' },
  { id: 'RATE', name: 'Rain rate', plain: 'How hard it rains', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'Rain per hour at this moment.' },
  { id: 'RAIN1', name: 'Rain, last hour', plain: 'Rain, last hour', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'How much rain fell in the last hour, estimated by the radar. Snow counts as the water it melts to.' },
  { id: 'RAINT', name: 'Rain, storm total', plain: 'Rain so far', group: 'Rain and snow', per: 'scan', by: 'radar', help: 'How much has fallen since this rain began, estimated by the radar. Snow counts as the water it melts to.' },
  { id: 'KDP', name: 'Specific phase (KDP)', plain: 'Heavy rain signal', group: 'Fine detail', per: 'tilt', by: 'radar', help: 'Rises with the amount of liquid rain, and hail hardly affects it.' },
  { id: 'PHI', name: 'Differential phase', plain: 'Phase', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'The raw signal that KDP is made from.' },
  { id: 'SW', name: 'Spectrum width', plain: 'Turbulence', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'How mixed the wind speeds are within one spot. High values mean turbulence.' },
  { id: 'VEL', name: 'Velocity, raw', plain: 'Wind, raw', group: 'Fine detail', per: 'tilt', by: 'measured', help: 'Velocity exactly as measured. Wind above the radar\'s limit wraps around and shows the wrong way. Wind blowing across the beam does not show, so the real wind can be stronger.' },
]
export const PRODUCTS: readonly Product[] = CATALOG.map((p) => p.id)
export const infoOf = (id: Product): ProductInfo => CATALOG.find((p) => p.id === id)!
/** What the simple view offers. */
export const SIMPLE: readonly Product[] = ['REF', 'CLASS', 'CLEAN', 'ROTATION', 'MESHMAX', 'RAINT']

export { CLASSES }

/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MM_PER_INCH = 25.4

const UNCOVERED_TEXT = 'No radar covers this place'

/**
 * What the simple view calls a value under the lowest one that is drawn, by what a lower
 * value means there. Wind, drop shape and the like are left out: a low value is not a weak
 * one, since wind toward the radar is below zero.
 */
const TOO: Partial<Record<ColorSet, string>> = { reflectivity: 'weak', rotation: 'weak', hail: 'small', rain: 'little', rate: 'little', vil: 'little', width: 'little', tops: 'low' }

/**
 * The value under the cursor, in the units people use. `palette`: the one on that map. Where
 * it leaves the map clear, because the value is under the lowest one it shows or because its
 * color there is fully see-through, the reading says that the value is not drawn. `unit`: the
 * one that speeds are given in.
 */
export function describeReading(product: Product, reading: Reading, palette?: Palette, unit: SpeedUnit = 'mph'): string {
  const text = inUnits(product, reading, unit)
  if (reading.kind !== 'value' || !palette || !hiddenAt(palette, reading.value)) return text
  return text.endsWith(')') ? `${text}, not drawn` : `${text} (not drawn)`
}

/** The fastest wind that the beam under the cursor can measure before it wraps around, for raw velocity. */
export const describeLimit = (limitMs: number, unit: SpeedUnit = 'mph'): string => `limit ${measured(limitMs, unit)}`

/** A speed that the radar measured, with the measured meters per second in brackets behind any other unit: "45 mph (20.0 m/s)". `way`: toward or away. */
const measured = (ms: number, unit: SpeedUnit, way = ''): string => `${speed(Math.abs(ms), unit)}${way}${unit === 'm/s' ? '' : ` (${ms.toFixed(1)} m/s)`}`

function inUnits(product: Product, reading: Reading, unit: SpeedUnit): string {
  if (reading.kind === 'folded') return 'Range folded'
  if (reading.kind === 'uncovered') return UNCOVERED_TEXT
  // Where no radar looked, the hail maps say so. The rotation map cannot tell.
  if (reading.kind === 'none' && (product === 'MESH' || product === 'MESHMAX')) return 'No hail found'
  if (reading.kind !== 'value') return 'No data'
  const { value: v } = reading
  const least = reading.atLeast ? 'at least ' : ''
  switch (product) {
    case 'REF': case 'CREF': return `${v.toFixed(1)} dBZ`
    case 'VEL': case 'CLEAN': case 'SRV': return measured(v, unit, v < 0 ? ' toward' : v > 0 ? ' away' : '')
    case 'SW': return measured(v, unit)
    case 'ZDR': return `${v.toFixed(2)} dB`
    case 'RHO': return v.toFixed(3)
    case 'PHI': return `${v.toFixed(0)}°`
    case 'KDP': return `${v.toFixed(2)} °/km`
    case 'CLASS': return CLASSES[Math.round(v)] ?? 'Unknown'
    case 'TOPS': return `${least}${feet(v * 1000)}`
    case 'VIL': return v >= 79.4 ? '80 kg/m² or more' : `${v.toFixed(1)} kg/m²`
    case 'RATE': return `${v.toFixed(2)} in/h`
    case 'RAIN1': case 'RAINT': return `${v.toFixed(2)} in`
    // An estimate from the echo aloft, not a measured stone: a tenth of an inch is as fine as it can honestly be given.
    case 'MESH': case 'MESHMAX': return `about ${(v / MM_PER_INCH).toFixed(1)} in hail (${v.toFixed(0)} mm)`
    case 'SHEAR': case 'ROTATION': return `${(v / 1000).toFixed(4)} per second`
    case 'DEBRIS': return v >= 2 ? 'Strong signs of debris' : 'Possible debris, worth a look'
  }
}

/** The same in everyday words. A value that is not drawn is never given the name of something falling. */
export function describeSimply(product: Product, reading: Reading, palette?: Palette): string {
  if (reading.kind === 'folded') return 'Cannot tell'
  if (reading.kind === 'uncovered') return UNCOVERED_TEXT
  if (reading.kind !== 'value') return 'Nothing here'
  const { value: v } = reading
  const hidden = palette && hiddenAt(palette, v)
  if (hidden) {
    // Only what is under the lowest value shown is too weak. A see-through color can lie anywhere.
    const too = hidden === 'below' ? TOO[SLOT_OF[product]] : undefined
    return too ? `Too ${too} to be drawn` : 'Not drawn in these colors'
  }
  // The same steps that the Colors panel names, so that a color and a reading mean one thing.
  const step = (slot: 'reflectivity' | 'rotation' | 'hail') => stepAt(slotInfo(slot).steps!, v).name
  switch (product) {
    case 'REF': case 'CREF':
      return step('reflectivity')
    case 'VEL': case 'CLEAN': case 'SRV': {
      // The radar only measures the part of the movement along its beam, so this is never called the wind speed.
      const mph = speed(Math.abs(v), 'mph')
      return mph === '0 mph' ? 'No movement toward or away from the radar' : `Moving ${v < 0 ? 'toward' : 'away from'} the radar at ${mph}`
    }
    case 'ROTATION': case 'SHEAR': return step('rotation')
    case 'MESH': case 'MESHMAX': return step('hail')
    case 'RAINT': case 'RAIN1': return `${v.toFixed(2)} inches of water (rain or melted snow)`
    default: return describeReading(product, reading)
  }
}

