import { describe, expect, it } from 'vitest'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { MAX_COLOR_FILE_BYTES, colorFileName, decodeColorFile, withEnding } from '../src/core/color-file'
import { MAX_PAL_BYTES, readPal, writePal } from '../src/core/pal-file'

// Every color, value and name in these tests is made up for them.

const utf8 = (text: string) => new TextEncoder().encode(text)
/** UTF-16 by hand: two bytes for each code unit, the low one first or the high one. */
function utf16(text: string, lowFirst: boolean, mark: boolean): Uint8Array {
  const whole = mark ? `\uFEFF${text}` : text
  const bytes = new Uint8Array(whole.length * 2)
  for (let i = 0; i < whole.length; i++) {
    const code = whole.charCodeAt(i)
    bytes.set(lowFirst ? [code & 0xff, code >> 8] : [code >> 8, code & 0xff], i * 2)
  }
  return bytes
}
const joined = (...parts: (Uint8Array | number[])[]) => Uint8Array.from(parts.flatMap((p) => Array.from(p)))
const MARK_UTF8 = [0xef, 0xbb, 0xbf]

/** One byte for each character, for text that windows-1252 and Latin-1 spell alike. */
const oneByteEach = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0))

const TABLE = 'Product: BR\r\nUnits: DBZ\r\nColor: 10 1 2 3\r\nColor: 60 4 5 6 ; 20 °C – over the top\r\n'

describe('decodeColorFile', () => {
  it('reads UTF-8 with and without a byte-order mark, and leaves the mark out', () => {
    expect(decodeColorFile(utf8(TABLE))).toBe(TABLE)
    expect(decodeColorFile(joined(MARK_UTF8, utf8(TABLE)))).toBe(TABLE)
    expect(decodeColorFile(utf8('; 雷达 🌩\n'))).toBe('; 雷达 🌩\n')
  })

  it('reads UTF-16 of either byte order by its mark', () => {
    expect(decodeColorFile(utf16(TABLE, true, true))).toBe(TABLE)
    expect(decodeColorFile(utf16(TABLE, false, true))).toBe(TABLE)
    // With a mark, the first letters can be any, also ones outside the first 65,536.
    expect(decodeColorFile(utf16('; 雷达 🌩\nColor: 1 2 3 4', true, true))).toBe('; 雷达 🌩\nColor: 1 2 3 4')
    expect(decodeColorFile(utf16('; 雷达 🌩\nColor: 1 2 3 4', false, true))).toBe('; 雷达 🌩\nColor: 1 2 3 4')
  })

  it('reads UTF-16 without a mark, when every second byte of the start is zero', () => {
    const plain = 'Product: BR\r\nUnits: DBZ\r\nColor: 10 1 2 3\r\nColor: 60 4 5 6 ; 20 °C\r\n'
    expect(decodeColorFile(utf16(plain, true, false))).toBe(plain)
    expect(decodeColorFile(utf16(plain, false, false))).toBe(plain)
    expect(decodeColorFile(utf16('A', true, false))).toBe('A')
    expect(decodeColorFile(utf16('A', false, false))).toBe('A')
    // Only the first 200 bytes are looked at, so later letters can be any.
    const late = `${'; plain letters\n'.repeat(10)}; 雷达\nColor: 1 2 3 4\n`
    expect(decodeColorFile(utf16(late, true, false))).toBe(late)
    expect(decodeColorFile(utf16(late, false, false))).toBe(late)
  })

  it('reads a long UTF-16 file whole, and leaves out a last byte that has no pair', () => {
    const long = '; a line of a comment\n'.repeat(3000)
    expect(decodeColorFile(utf16(long, true, true))).toBe(long)
    expect(decodeColorFile(utf16(long, false, false))).toBe(long)
    expect(decodeColorFile(joined(utf16('AB', true, true), [0x43]))).toBe('AB')
  })

  it('reads anything else as windows-1252, where a degree sign is one byte', () => {
    expect(decodeColorFile(joined(oneByteEach('Units: '), [0xb0], oneByteEach('/km')))).toBe('Units: °/km')
    expect(decodeColorFile(Uint8Array.of(0x80, 0x96, 0x99, 0xe9, 0xff))).toBe('€–™éÿ')
    // A mark that says UTF-8 before bytes that are not: the mark goes, and the rest is still read.
    expect(decodeColorFile(joined(MARK_UTF8, oneByteEach('; 20 '), [0xb0], oneByteEach('C')))).toBe('; 20 °C')
  })

  it('knows every byte of windows-1252', () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i).filter((b) => b !== 0)
    // Not valid UTF-8, and no zero in it, so it is read as windows-1252.
    const text = decodeColorFile(all)
    expect(text).toHaveLength(255)
    for (let b = 1; b < 256; b++) if (b < 0x80 || b > 0x9f) expect(text.charCodeAt(b - 1)).toBe(b)
    expect(text.slice(0x7f, 0x9f)).toBe('€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ')
    // The same as the system's own table, where the system has one.
    const system = new TextDecoder('windows-1252')
    if (system.decode(Uint8Array.of(0x80)) === '€') expect(text).toBe(system.decode(all))
  })

  it('never throws, whatever the bytes are', () => {
    expect(decodeColorFile(new Uint8Array(0))).toBe('')
    for (const bytes of [[0xff], [0xfe], [0xef, 0xbb], [0xff, 0xfe], [0xfe, 0xff], [0xff, 0xfe, 0x41], [0], [0, 0], [0, 0, 0, 0], [0xc3], [0xed, 0xa0, 0x80], [0xd8, 0x00, 0xd8, 0x00]]) {
      expect(typeof decodeColorFile(Uint8Array.from(bytes))).toBe('string')
    }
    // A fixed made-up sequence of bytes, the same on every run.
    let state = 12345
    const random = Uint8Array.from({ length: 5000 }, () => (state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 24)
    for (let from = 0; from < random.length; from += 37) expect(typeof decodeColorFile(random.subarray(from, from + 61))).toBe('string')
  })

  it('a color table of Hookline\'s own is read the same from every kind of file', () => {
    const palette = BUILT_IN.reflectivity[0]!.palette
    const text = writePal(palette, 'reflectivity', 'Tempête 雷达')
    const kinds = [utf8(text), joined(MARK_UTF8, utf8(text)), utf16(text, true, true), utf16(text, false, true)]
    for (const bytes of kinds) expect(readPal(decodeColorFile(bytes), 'reflectivity')).toEqual({ palette, notes: expect.any(Array), name: 'Tempête 雷达' })
    // Without a mark, UTF-16 is known by plain letters at the start.
    const plain = writePal(palette, 'reflectivity', 'Storm')
    for (const lowFirst of [true, false]) expect(readPal(decodeColorFile(utf16(plain, lowFirst, false)), 'reflectivity')).toHaveProperty('palette', palette)
    // Windows line ends and a degree sign as one byte, as an old program saves them.
    const old = joined(oneByteEach('; 20 '), [0xb0], oneByteEach('C\r\nProduct: BR\r\nColor: 10 1 2 3\r\nColor: 60 4 5 6\r\n'))
    expect(readPal(decodeColorFile(old), 'reflectivity')).toHaveProperty('palette')
  })
})

describe('MAX_COLOR_FILE_BYTES', () => {
  it('has room for the longest text that readPal takes, however it is saved', () => {
    // Three bytes each in UTF-8, the most that one character of the text can take.
    const widest = '€'.repeat(MAX_PAL_BYTES)
    expect(utf8(widest).length + MARK_UTF8.length).toBeLessThanOrEqual(MAX_COLOR_FILE_BYTES)
    expect(utf16(widest, true, true).length).toBeLessThanOrEqual(MAX_COLOR_FILE_BYTES)
    // Two characters of the text and four bytes for each.
    expect(utf8('🌩'.repeat(MAX_PAL_BYTES / 2)).length + MARK_UTF8.length).toBeLessThanOrEqual(MAX_COLOR_FILE_BYTES)
    expect(MAX_COLOR_FILE_BYTES).toBeLessThan(4 * MAX_PAL_BYTES)
  })
})

describe('colorFileName', () => {
  it.each([
    ['Storm', 'Storm.pal'],
    ['My storm 2_b-c', 'My storm 2_b-c.pal'],
    ['Tempête', 'Tempête.pal'],
    ['Grêle été', 'Grêle été.pal'],
    ['Ünïcödé 2', 'Ünïcödé 2.pal'],
    ['雷达', '雷达.pal'],
    ['Шторм', 'Шторм.pal'],
    ['तूफ़ान', 'तूफ़ान.pal'],
    ['عاصفة ٣', 'عاصفة ٣.pal'],
  ])('keeps the letters and digits of any language: %s', (name, expected) => {
    expect(colorFileName(name)).toBe(expected)
    expect(colorFileName(`${name}.pal`)).toBe(expected)
  })

  it('keeps an accent with its letter, however it was typed', () => {
    expect(colorFileName('Tempe\u0302te')).toBe('Tempête.pal')
  })

  it.each([
    ['', 'colors.pal'],
    ['.pal', 'colors.pal'],
    ['.PAL', 'colors.pal'],
    ['   ', 'colors.pal'],
    [' . .pal', 'colors.pal'],
    ['...', 'colors.pal'],
    ['///', 'colors.pal'],
    ['⛈🌩', 'colors.pal'],
    ['?*<>|":', 'colors.pal'],
  ])('is colors.pal when nothing is left before the ending: "%s"', (name, expected) => {
    expect(colorFileName(name)).toBe(expected)
  })

  it('always ends in .pal, once', () => {
    expect(colorFileName('storm.PAL')).toBe('storm.pal')
    expect(colorFileName('storm.Pal')).toBe('storm.pal')
    expect(colorFileName('storm.txt')).toBe('storm.txt.pal')
    expect(colorFileName('storm .pal')).toBe('storm.pal')
    expect(colorFileName('v1.5')).toBe('v1.5.pal')
  })

  it('takes away whatever could lead out of the folder, or is not allowed in a file name', () => {
    expect(colorFileName('../../etc/passwd')).toBe('etcpasswd.pal')
    expect(colorFileName('..\\..\\Windows\\win.ini')).toBe('Windowswin.ini.pal')
    expect(colorFileName('C:\\Users\\me\\storm.pal')).toBe('CUsersmestorm.pal')
    expect(colorFileName('/tmp/storm.pal')).toBe('tmpstorm.pal')
    expect(colorFileName('..')).toBe('colors.pal')
    expect(colorFileName('.hidden')).toBe('hidden.pal')
    expect(colorFileName('a\u0000b\u0007c\u007fd\u2028e')).toBe('abcd e.pal')
    expect(colorFileName('one\r\n\ttwo')).toBe('one two.pal')
    expect(colorFileName('rain: heavy? <yes> "ok" | 100%*')).toBe('rain heavy yes ok 100.pal')
    expect(colorFileName('storm. .pal')).toBe('storm.pal')
  })

  it('never gives a name that Windows keeps for a device', () => {
    for (const name of ['CON', 'con', 'Nul', 'PRN.pal', 'aux', 'COM1', 'lpt9']) expect(colorFileName(name)).toBe('colors.pal')
    expect(colorFileName('Console')).toBe('Console.pal')
    expect(colorFileName('COM10')).toBe('COM10.pal')
  })

  it('has at most 80 characters, and never half of one', () => {
    const long = colorFileName('a'.repeat(200))
    expect(long).toBe(`${'a'.repeat(76)}.pal`)
    expect(colorFileName(`${'a'.repeat(75)} bcd`)).toBe(`${'a'.repeat(75)}.pal`)
    // Letters outside the first 65,536 are two code units each.
    const wide = colorFileName('𝒜'.repeat(200))
    expect(Array.from(wide)).toHaveLength(80)
    expect(wide.isWellFormed()).toBe(true)
    expect(wide.endsWith('.pal')).toBe(true)
  })

  it('is safe and quick for any text', () => {
    const started = performance.now()
    const odd = ['.'.repeat(1_000_000), `${' .'.repeat(500_000)}x`, `${'a'.repeat(1_000_000)}/../x`, '\u0000'.repeat(100_000), '\ud800\udc00\ud800', '\\'.repeat(1000), '%00..%2f', 'a/b\\c:d']
    for (const name of odd) {
      const safe = colorFileName(name)
      expect(safe).toMatch(/^[\p{L}\p{M}\p{N}_-]([\p{L}\p{M}\p{N} ._-]*[\p{L}\p{M}\p{N}_-])?\.pal$/u)
      expect(Array.from(safe).length).toBeLessThanOrEqual(80)
    }
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('withEnding', () => {
  it.each([
    ['storm', 'storm.pal'],
    ['storm.', 'storm.pal'],
    ['storm ', 'storm.pal'],
    ['雷达', '雷达.pal'],
    ['v1.5', 'v1.5.pal'],
    ['storms. new', 'storms. new.pal'],
    ['.hidden', '.hidden.pal'],
    ['a.b.123', 'a.b.123.pal'],
  ])('adds .pal to a name without an ending: "%s"', (typed, expected) => {
    expect(withEnding(typed)).toBe(expected)
  })

  it.each(['storm.pal', 'storm.PAL', 'table.txt', 'a.b', 'storm.v2.pal', 'old.pal3', '雷达.pal', '.hidden.pal'])('leaves a name that has an ending as it is: "%s"', (typed) => {
    expect(withEnding(typed)).toBe(typed)
  })
})
