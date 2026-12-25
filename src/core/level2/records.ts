/**
 * Level 2 file container: a 24-byte volume header followed by independent
 * bzip2 records. Layout from the NWS WSR-88D interface control document for
 * the Archive II / user format (2620010). All fields are big-endian.
 *
 * Splitting is cheap and inflating is not, and no record depends on another,
 * so a worker pool can call `inflateRecord` on the records in parallel.
 */
import Bunzip from 'seek-bzip'

const HEADER_BYTES = 24
const SIZE_WORD_BYTES = 4
const MS_PER_DAY = 86_400_000

/** The file ends before the data it promises. Skip the scan. */
export class TruncatedFileError extends Error {
  override name = 'TruncatedFileError'
}

/** NEXRAD dates count days with 1970-01-01 as day 1. */
export function nexradTimeMs(day: number, msOfDay: number): number {
  return (day - 1) * MS_PER_DAY + msOfDay
}

export function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length))
}

export function splitRecords(file: Uint8Array): {
  icao: string
  startMs: number
  records: Uint8Array[]
} {
  if (file.length >= 4 && ascii(file, 0, 4) !== 'AR2V') {
    throw new Error('Not a Level 2 file: it does not start with AR2V')
  }
  if (file.length < HEADER_BYTES) {
    throw new TruncatedFileError(`Volume header needs ${HEADER_BYTES} bytes, file has ${file.length}`)
  }
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const startMs = nexradTimeMs(view.getUint32(12), view.getUint32(16))
  const icao = ascii(file, 20, 4)

  const records: Uint8Array[] = []
  let pos = HEADER_BYTES
  while (pos < file.length) {
    if (pos + SIZE_WORD_BYTES > file.length) {
      throw new TruncatedFileError(`Record ${records.length} has a cut-off size word`)
    }
    // The sign only marks the last record of a group.
    const size = Math.abs(view.getInt32(pos))
    const start = pos + SIZE_WORD_BYTES
    if (start + size > file.length) {
      throw new TruncatedFileError(
        `Record ${records.length} needs ${size} bytes, only ${file.length - start} remain`,
      )
    }
    records.push(file.subarray(start, start + size))
    pos = start + size
  }
  return { icao, startMs, records }
}

/**
 * Inflates one record. The result owns its whole buffer, so a worker can
 * transfer it without copying. Damaged or cut-off data throws.
 */
export function inflateRecord(rec: Uint8Array): Uint8Array {
  let readPos = 0
  // The library's own reader treats running out of input as a normal end and
  // would hand back a partial record, so this one throws instead.
  const readByte = (): number => {
    const byte = rec[readPos++]
    if (byte === undefined) throw new TruncatedFileError('bzip2 record ends early')
    return byte
  }
  const source = {
    readByte,
    read(into: Uint8Array, offset: number, length: number): number {
      for (let i = 0; i < length; i++) into[offset + i] = readByte()
      return length
    },
  }

  let out = new Uint8Array(Math.max(1024, rec.length * 8))
  let written = 0
  const sink = {
    writeByte(byte: number): void {
      if (written === out.length) {
        const bigger = new Uint8Array(out.length * 2)
        bigger.set(out)
        out = bigger
      }
      out[written++] = byte
    },
  }

  Bunzip.decode(source, sink)
  return out.slice(0, written)
}
