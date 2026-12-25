import { PALETTES, type Palette, type Stop } from './colors'
import { slotInfo, type Slot } from './palettes'
import { SATELLITE_PALETTES } from './satellite-colors'

/**
 * The palettes that come with the app. All of them are original to Hookline: none is taken
 * from another program's color files, from an agency's color tables or from a published
 * colormap.
 *
 * How they were made. Every color was chosen for this app as a lightness, a strength and a
 * hue in CIELAB (CIE 15:2004, Colorimetry, 3rd ed., section 8.2.1), turned into the nearest
 * color a screen can show, and then measured: distances between colors with the color
 * difference of 1976 (the same section), and how they look to color-blind viewers with the
 * matrices of Machado, Oliveira and Fernandes (2009), "A physiologically-based model for
 * simulation of color vision deficiency", IEEE Transactions on Visualization and Computer
 * Graphics 15(6). The colors of the kinds of precipitation were found by a search that
 * starts near the usual color of each kind and keeps moving the two closest colors apart.
 * tests/built-in-palettes.test.ts holds every measurement, so a changed color that breaks
 * one fails there.
 *
 * "Traditional" follows only the familiar order of hues: blue and green for light, then
 * yellow, orange and red, then magenta and white. Its values and its colors are our own.
 * Differential reflectivity and correlation do not run from light to intense, so theirs
 * take the families from blue to red out of that order, in our own colors and at values of
 * our own choice: above zero for the first, with gray and violet below it, and above 0.7
 * for the second, with dark blue and violet below it.
 */
export interface BuiltIn {
  /** Kept in saved settings, so it must never change. */
  id: string
  name: string
  /** One short sentence on what it is good for. */
  note: string
  palette: Palette
}

/** What every slot shows until another one is picked. Always the first of its list. */
export const DEFAULT_ID = 'hookline'

const first = (palette: Palette): BuiltIn => ({ id: DEFAULT_ID, name: 'Hookline', note: 'The colors Hookline starts with.', palette })
const traditional = (note: string, palette: Palette): BuiltIn => ({ id: 'traditional', name: 'Traditional', note, palette })
const contrast = (note: string, palette: Palette): BuiltIn => ({ id: 'contrast', name: 'High contrast', note, palette })
const colorblind = (note: string, palette: Palette): BuiltIn => ({ id: 'colorblind', name: 'Color-blind friendly', note, palette })

/** One color, or two: the color then runs from the first to the second and jumps at the next stop. */
type Shade = string | readonly [from: string, to: string]

/** These colors at these values, in order. */
function stopsOf(shades: readonly Shade[], values: readonly number[]): Stop[] {
  return values.map((value, i) => {
    const shade = shades[i]!
    return typeof shade === 'string' ? [value, shade] : [value, shade[0], shade[1]]
  })
}

/** A palette with the unit and the lowest value shown of the one its slot starts with. */
function like(usual: Palette, stops: readonly Stop[], folded?: string): Palette {
  if (usual.kinds) return { unit: usual.unit, kinds: true, stops }
  const palette: Palette = { unit: usual.unit, stops }
  if (usual.hideBelow !== undefined) palette.hideBelow = usual.hideBelow
  if (folded) palette.folded = folded
  return palette
}

// Traditional: one family of color for each step up, lighter where the step begins.

const BLUE: Shade = ['#4fc4e1', '#0062bd']
const GREEN: Shade = ['#6cde6b', '#1e722e']
const YELLOW: Shade = ['#f3e73a', '#d9aa17']
const ORANGE: Shade = ['#fc870e', '#ea5b12']
const DARK_RED = '#91161c'
const RED: Shade = ['#f1261c', DARK_RED]
const TRADITIONAL: readonly Shade[] = ['#4b6872', BLUE, GREEN, YELLOW, ORANGE, RED, ['#e83fdd', '#6e45bc'], '#d9bbf0', '#ffffff']
const TRADITIONAL_NOTE = 'The order of colors that television maps have long used: blue and green for light, yellow and red for heavy, magenta and white for the most intense.'
/** What the reds fade into at the top of the two palettes below. */
const PALE_PINK = '#f8acbd'
// The values at which the families begin in these two are Hookline's own choice.
const TRADITIONAL_ZDR = stopsOf(
  ['#4b4b7b', ['#676e73', '#a0a7ac'], BLUE, GREEN, YELLOW, ORANGE, RED, PALE_PINK, '#ffffff'], [-4, -2, 0, 1, 2.5, 3.5, 4.5, 6, 8],
)
const TRADITIONAL_ZDR_NOTE = 'Gray below zero, then blue, green, yellow, orange and red as the value rises and white at the top.'
// Red does not jump to another color at 1: it fades from there, so that rain close to 1 has no speckle of two colors.
const TRADITIONAL_RHO = stopsOf(
  [['#374c6a', '#647a8a'], ['#a098e3', '#4442a9'], BLUE, GREEN, YELLOW, ORANGE, RED, DARK_RED, PALE_PINK], [0.2, 0.5, 0.7, 0.8, 0.9, 0.95, 0.97, 1, 1.05],
)
const TRADITIONAL_RHO_NOTE = 'Dark blue and violet for low values, then green, yellow and orange, and red for values near 1, which is ordinary rain here and not heavy rain as on a reflectivity map.'

// High contrast: bright colors that are far from each other and from the dark map.

const K = {
  slate: '#607a8d', gray: '#676e73', violet: '#5e41da', blue: '#0074e9', cyan: '#04e2e7', mint: '#b0ffce', green: '#31cb43',
  yellow: '#f6f229', orange: '#ff8e25', red: '#f9001c', magenta: '#ff42dd', white: '#ffffff',
}
const CONTRAST_9 = [K.slate, K.blue, K.cyan, K.green, K.yellow, K.orange, K.red, K.magenta, K.white]
const CONTRAST_10 = [K.slate, K.blue, K.cyan, K.green, K.yellow, K.orange, K.red, K.magenta, K.violet, K.white]
const CONTRAST_NOTE = 'A clearly different bright color at every value on the legend, for a bright room or a quick look.'
const CONTRAST_SIDES_NOTE = 'A clearly different bright color at every value on the legend, cool colors on one side of zero and warm ones on the other.'
/** Dark purple. The usual color of folded gates is too close to the gray that the high-contrast palettes have at zero. */
const CONTRAST_FOLDED = '#5a2a66'

// Color-blind friendly: lightness alone carries the amount. It rises in even steps.

const RISING = ['#442a73', '#2247a4', '#0065b3', '#0082b8', '#069fb8', '#7fb58c', '#c2c766', '#f1db5b', '#fff3cd']
const RISING_NOTE = 'Gets steadily lighter as the amount grows, so it reads the same with any kind of color blindness and in gray.'
/** Away from zero: blue below it, orange and yellow above. Lighter means further from zero on both sides. */
const ZERO = '#262a2e'
const BELOW = ['#004590', '#0073ad', '#00aed9', '#a5e8f4']
const ABOVE = ['#753314', '#b15112', '#de8f1a', '#f5dd72']
const SIDES_NOTE = 'Blue on one side of zero and orange on the other, colors that stay apart with any kind of color blindness, lighter the further from zero.'

/** Miles per hour, which the legend of wind counts in, as the meters per second that palettes hold. */
const mph = slotInfo('velocity').units.find((u) => u.name === 'mph')!.toNative

/** Where the names of the reading change, so that the Traditional colors change there too: green is light, yellow steady, orange heavy, red very heavy, magenta likely hail. */
const ECHO_NAMES = slotInfo('reflectivity').steps!.slice(1).map((s) => s.from)
/** The sizes at which the simple view's names for hail begin, in millimeters: 6.35, 19.05, 25.4, 44.45 and 69.85. */
const [PEA, PENNY, QUARTER, GOLF_BALL, BASEBALL] = slotInfo('hail').steps!.slice(1).map((s) => s.from) as [number, number, number, number, number]

/** Rain totals and rain rate differ only in their unit. */
const rainSets = (usual: Palette): BuiltIn[] => [
  first(usual),
  traditional(TRADITIONAL_NOTE, like(usual, stopsOf(TRADITIONAL, [0.01, 0.05, 0.1, 0.5, 1, 2, 4, 8, 12]))),
  contrast(CONTRAST_NOTE, like(usual, stopsOf(CONTRAST_10, [0.01, 0.1, 0.25, 0.5, 1, 2, 3, 5, 8, 12]))),
  colorblind(RISING_NOTE, like(usual, stopsOf(RISING, [0.01, 0.1, 0.25, 0.5, 1, 2, 4, 8, 12]))),
]

export const BUILT_IN: Record<Slot, readonly BuiltIn[]> = {
  reflectivity: [
    first(PALETTES.REF),
    traditional(TRADITIONAL_NOTE, like(PALETTES.REF, stopsOf(TRADITIONAL, [5, 10, ...ECHO_NAMES, 72, 80]))),
    contrast(CONTRAST_NOTE, like(PALETTES.REF, stopsOf(CONTRAST_9, [5, 10, 20, 30, 40, 50, 60, 70, 80]))),
    colorblind(RISING_NOTE, like(PALETTES.REF, stopsOf(RISING, [5, 15, 25, 35, 45, 55, 65, 72, 80]))),
  ],
  velocity: [
    first(PALETTES.VEL),
    {
      id: 'greenred', name: 'Green and red',
      note: 'Green toward the radar and red away from it, as many radar programs draw wind, but hard to tell apart with red-green color blindness.',
      palette: like(PALETTES.VEL, [
        [-60, '#bcf7b6'], [-40, '#56db5b'], [-20, '#179835'], [-6, '#0c5723'], [0, '#222724'],
        [6, '#871f22'], [20, '#dd2328'], [40, '#ff7577'], [60, '#ffd2d5'],
      ]),
    },
    contrast(CONTRAST_SIDES_NOTE, like(PALETTES.VEL, [
      [-mph(135), K.mint], [-mph(90), K.cyan], [-mph(45), K.blue], [0, K.gray], [mph(45), K.red], [mph(90), K.orange], [mph(135), K.yellow],
    ], CONTRAST_FOLDED)),
    colorblind(SIDES_NOTE, like(PALETTES.VEL, [
      [-60, BELOW[3]!], [-40, BELOW[2]!], [-20, BELOW[1]!], [-6, BELOW[0]!], [0, ZERO],
      [6, ABOVE[0]!], [20, ABOVE[1]!], [40, ABOVE[2]!], [60, ABOVE[3]!],
    ])),
  ],
  width: [
    first(PALETTES.SW),
    contrast(CONTRAST_NOTE, like(PALETTES.SW, stopsOf(
      [K.slate, K.blue, K.cyan, K.green, K.yellow, K.orange, K.red, K.magenta], [0, mph(10), mph(20), mph(30), mph(40), mph(50), mph(60), 30],
    ), CONTRAST_FOLDED)),
    colorblind(RISING_NOTE, like(PALETTES.SW, stopsOf(RISING, [0, 3, 6, 9, 12, 16, 20, 25, 30]))),
  ],
  zdr: [
    first(PALETTES.ZDR),
    traditional(TRADITIONAL_ZDR_NOTE, like(PALETTES.ZDR, TRADITIONAL_ZDR)),
    contrast(CONTRAST_SIDES_NOTE, like(PALETTES.ZDR, stopsOf([K.violet, K.blue, K.gray, K.green, K.yellow, K.orange, K.red], [-4, -2, 0, 2, 4, 6, 8]))),
    colorblind(SIDES_NOTE, like(PALETTES.ZDR, [
      [-4, BELOW[2]!], [-2, BELOW[1]!], [-0.6, BELOW[0]!], [0, ZERO], [0.6, ABOVE[0]!], [2, ABOVE[1]!], [4, ABOVE[2]!], [8, ABOVE[3]!],
    ])),
  ],
  rho: [
    first(PALETTES.RHO),
    traditional(TRADITIONAL_RHO_NOTE, like(PALETTES.RHO, TRADITIONAL_RHO)),
    contrast(CONTRAST_NOTE, like(PALETTES.RHO, stopsOf(
      [K.slate, K.blue, K.cyan, K.green, K.yellow, K.orange, K.red, K.magenta], [0.2, 0.5, 0.7, 0.8, 0.9, 0.95, 1, 1.05],
    ))),
    colorblind(RISING_NOTE, like(PALETTES.RHO, stopsOf(RISING, [0.2, 0.45, 0.65, 0.8, 0.88, 0.93, 0.97, 1, 1.05]))),
    {
      id: 'lowstands', name: 'Low values stand out',
      note: 'Plain rain and snow stay dark blue-gray, and lower values get brighter and warmer, so that spots that may be hail, melting snow or debris draw the eye.',
      // The other way round from the rest: quiet where the value is near 1, as it is in plain rain and snow, and
      // lighter and warmer the lower it goes, from violet and pink through orange to pale yellow. Lightness alone
      // carries it too. Correlation is near 1 in rain and in snow, and lower where kinds are mixed, in hail and in
      // debris: Kumjian (2013), "Principles and applications of dual-polarization weather radar. Part I:
      // Description of the polarimetric radar variables", Journal of Operational Meteorology 1(19), 226-242.
      // Where the quiet colors end, 0.97, and where the bright ones begin, 0.95, is Hookline's own choice.
      palette: like(PALETTES.RHO, [
        [0.2, '#fbf5ca'], [0.5, '#f2dd78'], [0.7, '#feb879'], [0.8, '#fe9885'], [0.9, '#ed7bae'], [0.95, '#b383bb'],
        [0.97, '#486178'], [1, '#445a6b'], [1.05, '#415261'],
      ]),
    },
  ],
  phi: [
    first(PALETTES.PHI),
    contrast(CONTRAST_NOTE, like(PALETTES.PHI, stopsOf([K.slate, K.blue, K.cyan, K.green, K.yellow, K.orange, K.red], [0, 60, 120, 180, 240, 300, 360]))),
    colorblind(RISING_NOTE, like(PALETTES.PHI, stopsOf(RISING, [0, 45, 90, 135, 180, 225, 270, 315, 360]))),
  ],
  kdp: [
    first(PALETTES.KDP),
    contrast(CONTRAST_SIDES_NOTE, like(PALETTES.KDP, stopsOf(
      [K.blue, K.gray, K.cyan, K.green, K.yellow, K.orange, K.red, K.magenta], [-2, 0, 1, 2, 3, 4, 6, 8],
    ))),
    colorblind(SIDES_NOTE, like(PALETTES.KDP, [
      [-2, BELOW[1]!], [-0.3, BELOW[0]!], [0, ZERO], [0.3, ABOVE[0]!], [2, ABOVE[1]!], [4, ABOVE[2]!], [8, ABOVE[3]!],
    ])),
  ],
  shear: [
    first(PALETTES.SHEAR),
    contrast(CONTRAST_SIDES_NOTE, like(PALETTES.SHEAR, stopsOf([K.cyan, K.blue, K.gray, K.yellow, K.orange, K.red, K.magenta], [-20, -10, 0, 10, 20, 30, 40]))),
    colorblind(SIDES_NOTE, like(PALETTES.SHEAR, [
      [-20, BELOW[2]!], [-10, BELOW[1]!], [-3, BELOW[0]!], [0, ZERO], [3, ABOVE[0]!], [10, ABOVE[1]!], [20, ABOVE[2]!], [40, ABOVE[3]!],
    ])),
  ],
  rotation: [
    first(PALETTES.ROTATION),
    contrast(CONTRAST_NOTE, like(PALETTES.ROTATION, stopsOf([K.slate, K.blue, K.green, K.yellow, K.orange, K.red, K.white], [3, 5, 10, 15, 20, 25, 30]))),
    colorblind(RISING_NOTE, like(PALETTES.ROTATION, stopsOf(RISING, [3, 5, 7, 9, 12, 15, 19, 24, 30]))),
  ],
  tops: [
    first(PALETTES.TOPS),
    traditional(TRADITIONAL_NOTE, like(PALETTES.TOPS, stopsOf(TRADITIONAL, [1, 8, 15, 30, 40, 45, 55, 62, 70]))),
    contrast(CONTRAST_NOTE, like(PALETTES.TOPS, stopsOf(
      [K.slate, K.blue, K.green, K.yellow, K.orange, K.red, K.magenta, K.white], [1, 10, 20, 30, 40, 50, 60, 70],
    ))),
    colorblind(RISING_NOTE, like(PALETTES.TOPS, stopsOf(RISING, [1, 10, 20, 30, 40, 50, 60, 65, 70]))),
  ],
  vil: [
    first(PALETTES.VIL),
    traditional(TRADITIONAL_NOTE, like(PALETTES.VIL, stopsOf(TRADITIONAL, [1, 5, 10, 25, 35, 45, 60, 70, 80]))),
    contrast(CONTRAST_NOTE, like(PALETTES.VIL, stopsOf(CONTRAST_9, [1, 10, 20, 30, 40, 50, 60, 70, 80]))),
    colorblind(RISING_NOTE, like(PALETTES.VIL, stopsOf(RISING, [1, 10, 20, 30, 40, 50, 60, 70, 80]))),
  ],
  rate: rainSets(PALETTES.RATE),
  rain: rainSets(PALETTES.RAIN1),
  hail: [
    first(PALETTES.MESH),
    // Green, yellow, orange, magenta and pale violet each begin at a size that the simple view names, taken from its
    // steps so that color and name change at the same value. Where red begins, 32 mm, is Hookline's own choice.
    traditional(TRADITIONAL_NOTE, like(PALETTES.MESH, stopsOf(TRADITIONAL, [3, 4.5, PEA, PENNY, QUARTER, 32, GOLF_BALL, BASEBALL, 102]))),
    // The legend's quarter, half and whole inches, in millimeters.
    contrast(CONTRAST_NOTE, like(PALETTES.MESH, stopsOf(CONTRAST_9, [3, 6.35, 12.7, 19.05, 25.4, 38.1, 50.8, 76.2, 102]))),
    colorblind(RISING_NOTE, like(PALETTES.MESH, stopsOf(RISING, [3, 6, 13, 19, 25, 38, 51, 76, 102]))),
  ],
  class: [
    first(PALETTES.CLASS),
    contrast('Every kind in a bright color that is far from all the others.', like(PALETTES.CLASS, [
      [1, '#8c6100'], [2, '#416b62'], [3, '#3bfeff'], [4, '#00abff'], [5, '#0262ff'], [6, '#1b8203'], [7, '#86ff00'],
      [8, '#ffe225'], [9, '#f132fb'], [10, '#ff4f00'], [11, '#ff066e'], [12, '#fa9fed'], [14, '#ffe9c3'],
    ])),
    colorblind('Colors picked so that no two kinds look alike with any kind of color blindness.', like(PALETTES.CLASS, [
      [1, '#90453f'], [2, '#644063'], [3, '#7bfeff'], [4, '#004d9d'], [5, '#7700ec'], [6, '#bdf7c2'], [7, '#fef90e'],
      [8, '#c8a900'], [9, '#bc61ff'], [10, '#fa8b69'], [11, '#b13700'], [12, '#a99fe6'], [14, '#5da69f'],
    ])),
  ],
  debris: [
    first(PALETTES.DEBRIS),
    contrast('The two brightest colors that are far from each other and from the dark map.', like(PALETTES.DEBRIS, [[1, K.yellow], [2, K.magenta]])),
    colorblind('Blue and orange-red, which stay far apart with any kind of color blindness.', like(PALETTES.DEBRIS, [[1, '#046fee'], [2, '#f84d07']])),
  ],
  'sat-IR': [
    first(SATELLITE_PALETTES.IR),
    contrast('A clearly different color every 20 degrees, with the ground in brown so that it does not vanish into the map.', like(SATELLITE_PALETTES.IR, [
      [-90, '#fc34d9'], [-70, '#f3e73a'], [-50, '#00a0e1'], [-30, '#eff4f9'], [-10, '#97a2aa'], [10, '#816a3a'], [40, '#6b2913'],
    ])),
    colorblind('Gets steadily lighter as cloud tops get colder, from dark blue ground to pale yellow storm tops.', like(SATELLITE_PALETTES.IR, [
      [-90, '#fefae6'], [-70, '#f1e183'], [-50, '#c7bb93'], [-30, '#8d949a'], [-10, '#587083'], [10, '#1d4a6b'], [40, '#03192d'],
    ])),
    {
      id: 'gray', name: 'Plain gray', note: 'Like a black and white photo: cold cloud is white and warm ground is black.',
      palette: like(SATELLITE_PALETTES.IR, [[-90, '#f5f5f5'], [40, '#0a0a0a']]),
    },
    {
      id: 'enhanced', name: 'Cold tops in color',
      note: 'Gray down to -50 °C, then a new color every 7 degrees, so that the coldest and tallest storm tops stand out.',
      // The steps are Hookline's own choice. Each color holds until the next one.
      palette: like(SATELLITE_PALETTES.IR, [
        [-90, '#fef3fc', '#fef3fc'], [-85, '#ff43dc', '#ff43dc'], [-78, '#f82e21', '#f82e21'], [-71, '#f3e73a', '#f3e73a'],
        [-64, '#2ddbe0', '#2ddbe0'], [-57, '#0072d3', '#0072d3'], [-50, '#c4c4c4'], [40, '#0c0c0c'],
      ]),
    },
  ],
  'sat-VAPOR': [
    first(SATELLITE_PALETTES.VAPOR),
    contrast('A clearly different color every 15 degrees: orange and brown for dry air, blue and purple for the moistest.', like(SATELLITE_PALETTES.VAPOR, [
      [-75, '#c95bec'], [-60, '#00a6e2'], [-45, '#daeef6'], [-30, '#6b7983'], [-15, '#7a2e1e'], [-5, '#f4820d'],
    ])),
    colorblind('Gets steadily lighter as the air gets moister, from dark brown for dry to pale blue for moist.', like(SATELLITE_PALETTES.VAPOR, [
      [-75, '#e3f7ff'], [-60, '#8bd0ef'], [-45, '#6a9cb9'], [-30, '#5f6971'], [-15, '#583923'], [-5, '#361b08'],
    ])),
    {
      id: 'gray', name: 'Plain gray', note: 'Like a black and white photo: moist air and high cloud are white, dry air is black.',
      palette: like(SATELLITE_PALETTES.VAPOR, [[-75, '#f5f5f5'], [-5, '#0a0a0a']]),
    },
  ],
  'sat-VISIBLE': [
    first(SATELLITE_PALETTES.VISIBLE),
    contrast('Bright cloud in full white, and night and shadow in dark blue so that they do not vanish into the map.', like(SATELLITE_PALETTES.VISIBLE, [
      [0, '#00234f'], [0.1, '#265594'], [0.3, '#728c9f'], [0.6, '#cabda1'], [1, '#ffffff'],
    ])),
    colorblind('Gets steadily lighter with more sunlight, from dark blue to a warm white.', like(SATELLITE_PALETTES.VISIBLE, [
      [0, '#091423'], [0.1, '#20496f'], [0.3, '#6c8498'], [0.6, '#c7c1ae'], [1, '#fffae2'],
    ])),
    {
      id: 'gray', name: 'Plain gray', note: 'From black to full white in even steps, brighter than the colors Hookline starts with.',
      palette: like(SATELLITE_PALETTES.VISIBLE, [[0, '#000000'], [1, '#ffffff']]),
    },
  ],
}
