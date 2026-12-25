import { MAX_PAL_BYTES } from './pal-file'

/**
 * A color table file on its way from and to the disk: which letters its bytes are, and what
 * the file may be called. Nothing here touches the disk, so that all of it can be tested.
 */

/**
 * The most bytes that a file readPal would still take can have. One character of the text
 * (a UTF-16 code unit) is at most three bytes in UTF-8 and two in UTF-16, and a byte-order
 * mark is at most three bytes more. The Unicode Standard, version 15.0, section 3.9,
 * table 3-6 and definition D92.
 */
export const MAX_COLOR_FILE_BYTES = 3 * MAX_PAL_BYTES + 3

/** How many of the first bytes are looked at to tell UTF-16 that has no mark. */
const LOOKED_AT = 200

/**
 * Bytes 80 to 9F of windows-1252, which are the only ones that differ from the Unicode
 * character with the same number. Five of them have no letter and stay as they are.
 * WHATWG Encoding Standard, "index windows-1252", https://encoding.spec.whatwg.org/index-windows-1252.txt
 */
const WINDOWS_1252 = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
]

/** Text from character codes. In pieces, since a function takes only so many arguments at once. */
function fromCodes(codes: Uint16Array): string {
  let text = ''
  for (let i = 0; i < codes.length; i += 8192) text += String.fromCharCode(...codes.subarray(i, i + 8192))
  return text
}

/** UTF-16: two bytes a code unit, the low one first or the high one. A last byte without its pair is left out. */
function utf16(bytes: Uint8Array, lowFirst: boolean): string {
  const codes = new Uint16Array(bytes.length >> 1)
  for (let i = 0; i < codes.length; i++) codes[i] = lowFirst ? bytes[2 * i]! | (bytes[2 * i + 1]! << 8) : (bytes[2 * i]! << 8) | bytes[2 * i + 1]!
  return fromCodes(codes)
}

function windows1252(bytes: Uint8Array): string {
  return fromCodes(Uint16Array.from(bytes, (b) => (b >= 0x80 && b <= 0x9f ? WINDOWS_1252[b - 0x80]! : b)))
}

/**
 * Whether bytes without a mark are UTF-16: plain letters in UTF-16 have a zero for every
 * second byte, and no other text has a zero anywhere. Hookline's own rule, which looks at
 * the first bytes only, since a color table begins with plain letters.
 */
function unmarkedUtf16(bytes: Uint8Array): 'low first' | 'high first' | null {
  const first = bytes.subarray(0, Math.min(LOOKED_AT, bytes.length & ~1))
  if (first.length < 2) return null
  const zeros = (start: 0 | 1) => first.every((b, i) => (i % 2 === start) === (b === 0))
  return zeros(1) ? 'low first' : zeros(0) ? 'high first' : null
}

/**
 * The text of a color table file, whichever way a program saved it: UTF-16 of either byte
 * order with a byte-order mark (the Unicode Standard, version 15.0, section 23.8) or
 * without one, UTF-8 with or without a mark, and otherwise windows-1252, since old files
 * hold a degree sign as one byte. The mark itself is not part of the text. Never throws.
 */
export function decodeColorFile(bytes: Uint8Array): string {
  const [a, b, c] = bytes
  if (a === 0xff && b === 0xfe) return utf16(bytes.subarray(2), true)
  if (a === 0xfe && b === 0xff) return utf16(bytes.subarray(2), false)
  const unmarked = unmarkedUtf16(bytes)
  if (unmarked) return utf16(bytes, unmarked === 'low first')
  const rest = a === 0xef && b === 0xbb && c === 0xbf ? bytes.subarray(3) : bytes
  try {
    // "ignoreBOM" keeps the decoder from taking away a second mark, which would be part of the text.
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(rest)
  } catch {
    return windows1252(rest)
  }
}

/** The ending of a color table file. */
const ENDING = '.pal'
/** Hookline's own limit on a whole file name, ending included. Every file system takes far more. */
const LONGEST_NAME = 80
/**
 * Names that Windows keeps for devices, with any ending. Microsoft, "Naming Files, Paths,
 * and Namespaces", https://learn.microsoft.com/windows/win32/fileio/naming-a-file
 */
const KEPT_BY_WINDOWS = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

/** No palette's name comes near this. Nothing past it is looked at, so that a text of any length takes no time. */
const LONGEST_GIVEN = 400
/** Dots and spaces at either end of a name: they hide a file on some systems and are not allowed on others. */
const AT_THE_ENDS = /^[ .]+|[ .]+$/g

/**
 * A safe file name for a palette's name. It keeps the letters and digits of any language
 * with their accents, spaces, dashes, underscores and dots. Everything else goes, and with
 * it whatever could lead out of a folder. It always ends in ".pal", has at most 80
 * characters, and is "colors.pal" when nothing is left before the ending.
 */
export function colorFileName(name: string): string {
  // Composed letters, so that an accent is not cut from its letter more often than it must be. Unicode Standard Annex #15.
  const kept = name.slice(0, LONGEST_GIVEN).normalize('NFC').replace(/\s+/g, ' ').replace(/[^\p{L}\p{M}\p{N} ._-]/gu, '').replace(/ +/g, ' ').trim()
  const stem = (kept.toLowerCase().endsWith(ENDING) ? kept.slice(0, -ENDING.length) : kept).replace(AT_THE_ENDS, '')
  // By whole characters, so that one outside the first 65,536 is never cut in half.
  const short = Array.from(stem).slice(0, LONGEST_NAME - ENDING.length).join('').replace(AT_THE_ENDS, '')
  return `${short && !KEPT_BY_WINDOWS.test(short) ? short : 'colors'}${ENDING}`
}

/**
 * The file name to save under, from the one that was typed into a save dialog: with ".pal"
 * added when it has no ending, as some systems leave it. Any other ending is the user's
 * own choice. Hookline's own rule for what an ending is: a dot that is not the first
 * character, then up to ten letters and digits with a letter among them. So "v1.5" and
 * "storms. new" have none.
 */
export function withEnding(fileName: string): string {
  return /.\.(?=\p{N}*\p{L})[\p{L}\p{N}]{1,10}$/su.test(fileName) ? fileName : `${fileName.replace(/[ .]+$/, '')}${ENDING}`
}
