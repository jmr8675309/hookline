import type { Product } from './types'

/**
 * What can be colored. Products that mean the same thing share one palette, so that
 * velocity never looks different from storm-relative velocity. The last three are the
 * satellite pictures beneath the radar.
 */
export type ColorSet = 'reflectivity' | 'velocity' | 'width' | 'zdr' | 'rho' | 'phi' | 'kdp' | 'shear' | 'rotation' | 'tops' | 'vil' | 'rate' | 'rain' | 'hail' | 'class' | 'debris'
export type Slot = ColorSet | 'sat-IR' | 'sat-VAPOR' | 'sat-VISIBLE'

export const SLOT_OF: Record<Product, ColorSet> = {
  REF: 'reflectivity', CREF: 'reflectivity', VEL: 'velocity', CLEAN: 'velocity', SRV: 'velocity', SW: 'width', ZDR: 'zdr', RHO: 'rho', PHI: 'phi',
  KDP: 'kdp', SHEAR: 'shear', ROTATION: 'rotation', TOPS: 'tops', VIL: 'vil', RATE: 'rate', RAIN1: 'rain', RAINT: 'rain', MESH: 'hail', MESHMAX: 'hail',
  CLASS: 'class', DEBRIS: 'debris',
}

/** A unit that values can be typed and read in. Palettes themselves always hold the slot's first unit. */
export interface Unit {
  name: string
  /** The unit as a word, for a sentence: "inches", where the name is "in". */
  word: string
  /** How color table files spell it, in capitals. */
  pal: readonly string[]
  toNative(v: number): number
  fromNative(v: number): number
}
const scaled = (name: string, word: string, perNative: number, ...pal: string[]): Unit => ({ name, word, pal, toNative: (v) => v / perNative, fromNative: (v) => v * perNative })
const same = (name: string, word: string, ...pal: string[]): Unit => scaled(name, word, 1, ...pal)
/** A value without a unit. */
const PLAIN = 'a plain number'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.
// 1 mile = 1609.344 m, 1 nautical mile = 1852 m, 1 inch = 25.4 mm, 1 foot = 0.3048 m.
const MPH_PER_MS = 3600 / 1609.344
const KT_PER_MS = 3600 / 1852
const MM_PER_INCH = 25.4
const KM_PER_KFT = 0.3048
// NIST SP 811, section 4.2.1.1 and appendix B.8: K = °C + 273.15, °F = °C × 1.8 + 32.
const KELVIN: Unit = { name: 'K', word: 'kelvins', pal: ['K', 'KELVIN'], toNative: (v) => v - 273.15, fromNative: (v) => v + 273.15 }
const FAHRENHEIT: Unit = { name: '°F', word: 'degrees Fahrenheit', pal: ['F', 'DEGF'], toNative: (v) => (v - 32) / 1.8, fromNative: (v) => v * 1.8 + 32 }

const MS = same('m/s', 'meters per second', 'MPS', 'M/S')
const MPH = scaled('mph', 'miles per hour', MPH_PER_MS, 'MPH')
const KT = scaled('kt', 'knots', KT_PER_MS, 'KTS', 'KT', 'KNOTS')
const KPH = scaled('km/h', 'kilometers per hour', 3.6, 'KPH', 'KM/H', 'KM/HR', 'KMH')
const CELSIUS = same('°C', 'degrees Celsius', 'C', 'DEGC', 'CELSIUS')
// A unit of spin: one thousandth per second. "Per second" is the same thing written in full.
const SPIN: readonly Unit[] = [same('/ks', 'thousandths per second'), scaled('per second', 'per second', 0.001)]

/** One named step of the simple view: values from `from` up to the next step. */
export interface Step { from: number; name: string; short: string }

export interface SlotInfo {
  slot: Slot
  /** The name a meteorologist knows, and what a newcomer would call it. */
  name: string
  plain: string
  /** The first one is what palettes hold. */
  units: readonly Unit[]
  /** Index of the unit that the legend and the readout lead with. */
  shown: number
  /** Values along the legend, in the shown unit, evenly spaced on the bar whatever their distance. Empty for kinds. */
  ticks: readonly number[]
  /** Words for the two ends of the legend, where the numbers alone do not say what they mean. */
  ends?: readonly [low: string, high: string]
  /**
   * The simple view's names, lowest first. The first one starts below every value. Where
   * `named`, these are the very words of the cursor reading (see `describeSimply`).
   */
  steps?: readonly Step[]
  named?: true
  /** Range folding happens in this kind of picture. */
  folds?: true
  /** The names of the kinds, for palettes of kinds. */
  kinds?: Readonly<Record<number, string>>
  /** Product codes of color table files (.pal) that hold this. The first is the one written. Empty: no such files. */
  pal: readonly string[]
  /**
   * Index of the unit that the Gibson Ridge programs hold this in, which is what a color
   * table's Scale and Offset convert from. The first unit when left out. Null when no
   * document or default table that we could read names it: a file then has to name its
   * unit itself, and its Scale and Offset cannot be used. See pal-file.ts.
   *
   * Kilometers for echo tops and millimeters for rain are not in the Gibson Ridge
   * documents. They come from the header comments of the default color tables that ship
   * with GRLevel3: "Internal units are in kilometers (KM)", with a Scale of 3.281, in
   * default_ET.pal, and "Internal units are in millimeters (MM)", with a Scale of 0.03937,
   * in default_STP.pal and default_OHP.pal. These were read on 2026-12-25 from a copy on
   * someone's own web page, https://www.qsl.net/kc9njw/GRLevelX/GRLevel3_2/ColorTables/,
   * and not from a Gibson Ridge page. Millimeters for the other rain products (DAA, DTA,
   * PTA, NTP) is our inference from those two tables: no default table for them was found.
   */
  palUnit?: number | null
}

/** Kinds of precipitation, numbered as in the radar's own files, divided by ten. */
export const CLASSES: Record<number, string> = {
  1: 'Birds or insects', 2: 'Ground or false echo', 3: 'Ice crystals', 4: 'Dry snow', 5: 'Wet snow', 6: 'Rain', 7: 'Heavy rain',
  8: 'Big drops', 9: 'Graupel (soft hail)', 10: 'Hail with rain', 11: 'Large hail', 12: 'Giant hail', 14: 'Unknown',
}
export const DEBRIS_KINDS: Record<number, string> = { 1: 'Worth a look', 2: 'Strong signs' }

// The steps are Hookline's own choice. The echo alone does not tell rain from snow, and the
// weakest echo is often no weather at all: insects, dust, smoke or the ground.
const ECHO_STEPS: readonly Step[] = [
  { from: -Infinity, name: 'Very weak echo: drizzle, flurries, or not weather at all', short: 'Very weak' }, { from: 20, name: 'Light rain or snow', short: 'Light' },
  { from: 35, name: 'Steady rain or snow', short: 'Steady' }, { from: 45, name: 'Heavy rain or snow', short: 'Heavy' },
  { from: 55, name: 'Very heavy rain, maybe hail', short: 'Very heavy' }, { from: 65, name: 'Hail likely', short: 'Hail likely' },
]
// The limits are Hookline's own choice.
const SPIN_STEPS: readonly Step[] = [
  { from: -Infinity, name: 'Little or no spin', short: 'Little' }, { from: 6, name: 'Some spin', short: 'Some' },
  { from: 10, name: 'Clear spin', short: 'Clear' }, { from: 16, name: 'Strong spin', short: 'Strong' },
]
// Each name starts at the size of the thing it names, as given in the National Weather
// Service's hail size comparison chart ("Estimating Hail Size", weather.gov/boi/hailsize, read on
// 2026-12-25): pea 1/4 inch, penny 3/4 inch, quarter 1 inch, golf ball 1 3/4 inches and baseball
// 2 3/4 inches across. Which of the chart's sizes get a step is Hookline's own choice.
// Palettes hold millimeters. Every one of these sizes is a whole number of hundredths of a
// millimeter, so rounding to those only takes away the error of the multiplication.
const hailMm = (inches: number): number => Math.round(inches * MM_PER_INCH * 100) / 100
const HAIL_STEPS: readonly Step[] = [
  { from: -Infinity, name: 'Tiny hail at most', short: 'Tiny' }, { from: hailMm(0.25), name: 'Pea-size hail possible', short: 'Pea' },
  { from: hailMm(0.75), name: 'Penny-size hail possible', short: 'Penny' }, { from: hailMm(1), name: 'Quarter-size hail possible', short: 'Quarter' },
  { from: hailMm(1.75), name: 'Golf-ball-size hail possible', short: 'Golf ball' }, { from: hailMm(2.75), name: 'Baseball-size hail possible', short: 'Baseball' },
]
// The limits, 30 and 60 mph, are Hookline's own choice. They are the same whatever unit the steps
// are named in: only the names are written in that unit, as speeds are written everywhere (see
// `speed` in format.ts), in whole miles per hour and knots and to a tenth of a meter per second.
// 30 and 60 mph are 26.07 and 52.14 knots, 13.41 and 26.82 m/s (by the definitions above), so the
// names say 26 and 52 kt, 13.4 and 26.8 m/s.
function windSteps(unit: Unit): readonly Step[] {
  const [low, high] = [30, 60].map((mph) => tidy(unit.fromNative(mph / MPH_PER_MS), unit.name === 'm/s' ? 1 : 0))
  const slow = { name: `Up to ${low} ${unit.name}`, short: `to ${low}` }
  const mid = { name: `${low} to ${high} ${unit.name}`, short: `${low} to ${high}` }
  const fast = { name: `Over ${high} ${unit.name}`, short: `${high}+` }
  const step = (from: number, { name, short }: { name: string; short: string }, way: string): Step => ({ from, name: `${name} ${way}`, short })
  return [
    step(-Infinity, fast, 'toward the radar'), step(-60 / MPH_PER_MS, mid, 'toward the radar'), step(-30 / MPH_PER_MS, slow, 'toward the radar'),
    step(0, slow, 'away from the radar'), step(30 / MPH_PER_MS, mid, 'away from the radar'), step(60 / MPH_PER_MS, fast, 'away from the radar'),
  ]
}
const WIND_STEPS = windSteps(MPH)
const RAIN_STEPS: readonly Step[] = [
  { from: -Infinity, name: 'Under a tenth of an inch', short: 'under 0.1' }, { from: 0.1, name: 'A tenth to half an inch', short: '0.1 to 0.5' },
  { from: 0.5, name: 'Half an inch to 1 inch', short: '0.5 to 1' }, { from: 1, name: '1 to 2 inches', short: '1 to 2' },
  { from: 2, name: '2 to 4 inches', short: '2 to 4' }, { from: 4, name: 'Over 4 inches', short: 'over 4' },
]

const RAIN_TICKS = [0.01, 0.1, 0.25, 0.5, 1, 2, 3, 5, 8, 12]
const INCHES = [same('in', 'inches', 'IN', 'INCH', 'INCHES', 'IN.'), scaled('mm', 'millimeters', MM_PER_INCH, 'MM'), scaled('cm', 'centimeters', MM_PER_INCH / 10, 'CM')]
// "kft" means thousands of feet, so one of them is 1000 feet, exactly.
const FT_PER_KFT = 1000

export const SLOTS: readonly SlotInfo[] = [
  { slot: 'reflectivity', name: 'Reflectivity', plain: 'Rain and snow', units: [same('dBZ', 'dBZ', 'DBZ')], shown: 0, ticks: [0, 10, 20, 30, 40, 50, 60, 70, 80], steps: ECHO_STEPS, named: true, pal: ['BR', 'DR', 'CR'] },
  { slot: 'velocity', name: 'Velocity', plain: 'Wind', units: [MS, MPH, KT, KPH], shown: 1, ticks: [-135, -90, -45, 0, 45, 90, 135], ends: ['toward', 'away'], steps: WIND_STEPS, folds: true, pal: ['BV', 'DV', 'SRV'] },
  { slot: 'width', name: 'Spectrum width', plain: 'Turbulence', units: [MS, MPH, KT, KPH], shown: 1, ticks: [0, 10, 20, 30, 40, 50, 60], folds: true, pal: ['SW'] },
  { slot: 'zdr', name: 'Differential reflectivity (ZDR)', plain: 'Drop shape', units: [same('dB', 'decibels', 'DB')], shown: 0, ticks: [-4, -2, 0, 2, 4, 6, 8], pal: ['ZDR'] },
  { slot: 'rho', name: 'Correlation (CC)', plain: 'Same or mixed', units: [same('', PLAIN, 'NONE'), scaled('%', 'percent', 100, '%', 'PERCENT', 'PCT')], shown: 0, ticks: [0.2, 0.5, 0.7, 0.8, 0.9, 0.95, 1, 1.05], pal: ['CC'] },
  { slot: 'phi', name: 'Differential phase', plain: 'Phase', units: [same('°', 'degrees', 'DEG', 'DEGREES')], shown: 0, ticks: [0, 60, 120, 180, 240, 300, 360], pal: ['PHI'] },
  { slot: 'kdp', name: 'Specific phase (KDP)', plain: 'Heavy rain signal', units: [same('°/km', 'degrees per kilometer', 'DEG/KM', '°/KM')], shown: 0, ticks: [-2, 0, 1, 2, 3, 4, 6, 8], pal: ['KDP'] },
  { slot: 'shear', name: 'Azimuthal shear', plain: 'Spin', units: SPIN, shown: 1, ticks: [-0.02, -0.01, 0, 0.01, 0.02, 0.03, 0.04], ends: ['clockwise', 'counterclockwise'], steps: SPIN_STEPS, named: true, pal: [] },
  { slot: 'rotation', name: 'Rotation tracks', plain: 'Spin, last hour', units: SPIN, shown: 1, ticks: [0, 0.005, 0.01, 0.015, 0.02, 0.025, 0.03], ends: ['weak', 'strong spin'], steps: SPIN_STEPS, named: true, pal: [] },
  { slot: 'tops', name: 'Echo tops', plain: 'Storm height', units: [same('kft', 'thousands of feet', 'KFT'), scaled('km', 'kilometers', KM_PER_KFT, 'KM'), scaled('ft', 'feet', FT_PER_KFT, 'FT', 'FEET')], shown: 0, ticks: [0, 10, 20, 30, 40, 50, 60, 70], pal: ['ET', 'EET'], palUnit: 1 },
  { slot: 'vil', name: 'VIL', plain: 'Water in the storm', units: [same('kg/m²', 'kilograms per square meter', 'KG/M^2', 'KG/M2', 'KG/M²')], shown: 0, ticks: [0, 10, 20, 30, 40, 50, 60, 70, 80], pal: ['VIL', 'DVL'] },
  { slot: 'rate', name: 'Rain rate', plain: 'How hard it rains', units: [same('in/h', 'inches per hour', 'IN/HR', 'IN/H'), scaled('mm/h', 'millimeters per hour', MM_PER_INCH, 'MM/HR', 'MM/H')], shown: 0, ticks: RAIN_TICKS, pal: [] },
  { slot: 'rain', name: 'Rain totals', plain: 'Rain amounts', units: INCHES, shown: 0, ticks: RAIN_TICKS, steps: RAIN_STEPS, pal: ['STP', 'OHP', 'DAA', 'DTA', 'PTA', 'NTP'], palUnit: 1 },
  { slot: 'hail', name: 'Hail size (MESH)', plain: 'Hail', units: [same('mm', 'millimeters', 'MM'), scaled('in', 'inches', 1 / MM_PER_INCH, 'IN', 'INCH', 'INCHES', 'IN.')], shown: 1, ticks: [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4], steps: HAIL_STEPS, named: true, pal: ['MEHS', 'MESH'], palUnit: null },
  { slot: 'class', name: 'Precipitation type', plain: 'What is falling', units: [same('', PLAIN)], shown: 0, ticks: [], kinds: CLASSES, pal: [] },
  { slot: 'debris', name: 'Possible debris', plain: 'Possible debris', units: [same('', PLAIN)], shown: 0, ticks: [], kinds: DEBRIS_KINDS, pal: [] },
  { slot: 'sat-IR', name: 'Infrared satellite', plain: 'Clouds, day and night', units: [CELSIUS, KELVIN, FAHRENHEIT], shown: 0, ticks: [-90, -70, -50, -30, -10, 10, 40], pal: [] },
  { slot: 'sat-VAPOR', name: 'Water vapor satellite', plain: 'Moist and dry air high up', units: [CELSIUS, KELVIN, FAHRENHEIT], shown: 0, ticks: [-75, -60, -45, -30, -15, -5], pal: [] },
  { slot: 'sat-VISIBLE', name: 'Visible satellite', plain: 'Clouds by daylight', units: [same('', PLAIN), scaled('%', 'percent', 100)], shown: 1, ticks: [0, 10, 30, 60, 100], pal: [] },
]
export const slotInfo = (slot: Slot): SlotInfo => SLOTS.find((s) => s.slot === slot)!
export const isSlot = (slot: unknown): slot is Slot => SLOTS.some((s) => s.slot === slot)
/** The products that a slot colors, for saying so. */
export const productsOf = (slot: Slot): Product[] => (Object.keys(SLOT_OF) as Product[]).filter((p) => SLOT_OF[p] === slot)

/**
 * The legend's values when a slot is shown in another of its units than the one it leads with,
 * as round numbers of that unit. Those of velocity end close to where the usual ones do: 135 mph
 * is 60 m/s and 117 knots. Those of spectrum width go on to where its usual palette ends, at
 * 30 m/s, which is 58 knots.
 */
const OTHER_TICKS: Partial<Record<Slot, Readonly<Record<string, readonly number[]>>>> = {
  velocity: { 'm/s': [-60, -40, -20, 0, 20, 40, 60], kt: [-120, -80, -40, 0, 40, 80, 120] },
  width: { 'm/s': [0, 5, 10, 15, 20, 25, 30], kt: [0, 10, 20, 30, 40, 50, 60] },
}
const others = new Map<string, SlotInfo>()

/**
 * A slot as it is shown in another of its units, by the name of that unit: the legend then has
 * that unit and round values of it, and the steps of wind are named in it, at the limits they
 * always have. The slots themselves stay as they are, and so does what palettes hold. The slot
 * itself comes back when it leads with that unit already, or has no values for it. The same ask
 * always gives the same object, so a caller can tell that nothing changed.
 */
export function slotIn(info: SlotInfo, unit: string): SlotInfo {
  const shown = info.units.findIndex((u) => u.name === unit)
  const ticks = OTHER_TICKS[info.slot]?.[unit]
  if (shown < 0 || shown === info.shown || !ticks) return info
  const key = `${info.slot}|${unit}`
  let other = others.get(key)
  if (!other) others.set(key, other = { ...info, shown, ticks, ...(info.steps === WIND_STEPS ? { steps: windSteps(info.units[shown]!) } : {}) })
  return other
}

/** The name of the step that a value falls in. */
export const stepAt = (steps: readonly Step[], value: number): Step => steps.findLast((s) => value >= s.from) ?? steps[0]!

/** A number as short as it can be written, for a legend or a box to type in. */
export function tidy(value: number, digits = 3): string {
  const text = String(Number(value.toFixed(digits)))
  return text === '-0' ? '0' : text
}

/** The legend's values in the unit that palettes hold. */
export function nativeTicks({ ticks, units, shown }: SlotInfo): number[] {
  return ticks.map((t) => units[shown]!.toNative(t))
}

/**
 * Where on the legend a value lies, from 0 to 1, and back. The ticks are spread evenly, so
 * that small amounts of rain get as much room as large ones, and values between two ticks
 * lie in proportion between them.
 */
export function shareOf(ticks: readonly number[], value: number): number {
  const last = ticks.length - 1
  if (value <= ticks[0]!) return 0
  if (value >= ticks[last]!) return 1
  const i = ticks.findLastIndex((t) => t <= value)
  return (i + (value - ticks[i]!) / (ticks[i + 1]! - ticks[i]!)) / last
}
export function valueAtShare(ticks: readonly number[], share: number): number {
  const last = ticks.length - 1
  const at = Math.min(Math.max(share, 0), 1) * last
  const i = Math.min(Math.floor(at), last - 1)
  return ticks[i]! + (ticks[i + 1]! - ticks[i]!) * (at - i)
}

/**
 * The simple view's rows for a slot: its named steps, or the stretches between its legend
 * values. Each runs from `from` up to `to`, in the unit that palettes hold.
 */
export interface Band {
  from: number
  to: number
  name: string
  /**
   * The lowest and the highest named step have no end on that side: the cursor reading
   * gives their name to every value beyond. `from` and `to` still stop at the ends of
   * the legend, for drawing the row. Stretches between legend values have two ends.
   */
  open?: 'below' | 'above'
}
export function bandsOf(info: SlotInfo): Band[] {
  const ticks = nativeTicks(info)
  if (ticks.length < 2) return []
  const [low, high] = [ticks[0]!, ticks.at(-1)!]
  const { steps } = info
  if (steps) {
    const inside = steps.filter((s, i) => (steps[i + 1]?.from ?? Infinity) > low && s.from < high)
    return inside.map((s, i) => {
      const band: Band = { from: Math.max(s.from, low), to: Math.min(inside[i + 1]?.from ?? Infinity, high), name: s.name }
      if (s === steps[0]) band.open = 'below'
      else if (s === steps.at(-1)) band.open = 'above'
      return band
    })
  }
  const unit = info.units[info.shown]!.name
  return ticks.slice(0, -1).map((from, i) => ({ from, to: ticks[i + 1]!, name: `${tidy(info.ticks[i]!)} to ${tidy(info.ticks[i + 1]!)} ${unit}`.trim() }))
}
