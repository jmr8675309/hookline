import { describe, expect, it } from 'vitest'
import { TruncatedFileError, inflateRecord, splitRecords } from '../src/core/level2/records'

/** 24-byte volume header: AR2V0006.001, day 20812, 71,422,375 ms, KTLX. */
function header(): Uint8Array {
  const h = new Uint8Array(24)
  h.set(new TextEncoder().encode('AR2V0006.001'), 0)
  h.set([0x00, 0x00, 0x51, 0x4c, 0x04, 0x41, 0xd1, 0xa7], 12)
  h.set(new TextEncoder().encode('KTLX'), 20)
  return h
}

/** A record: signed big-endian size word, then the payload. */
function record(declaredSize: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length)
  new DataView(out.buffer).setInt32(0, declaredSize)
  out.set(payload, 4)
  return out
}

function join(...parts: Uint8Array[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts))
}

describe('splitRecords', () => {
  it('reads the site and start time from the volume header', () => {
    const { icao, startMs, records } = splitRecords(header())
    expect(icao).toBe('KTLX')
    expect(new Date(startMs).toISOString()).toBe('2026-12-24T19:50:22.375Z')
    expect(records).toEqual([])
  })

  it('reads a negative record size as its absolute value', () => {
    const a = Uint8Array.of(1, 2, 3)
    const b = Uint8Array.of(4, 5)
    const { records } = splitRecords(join(header(), record(3, a), record(-2, b)))
    expect(records.map((r) => [...r])).toEqual([[1, 2, 3], [4, 5]])
  })

  it('works when the file is a view into a larger buffer', () => {
    const file = join(Uint8Array.of(9, 9, 9), header(), record(1, Uint8Array.of(7)))
    const { icao, records } = splitRecords(file.subarray(3))
    expect(icao).toBe('KTLX')
    expect(records.map((r) => [...r])).toEqual([[7]])
  })

  it('throws TruncatedFileError when a record runs past the end', () => {
    const file = join(header(), record(10, Uint8Array.of(1, 2, 3)))
    expect(() => splitRecords(file)).toThrow(TruncatedFileError)
  })

  it('throws TruncatedFileError for a cut-off size word or header', () => {
    expect(() => splitRecords(join(header(), Uint8Array.of(0, 0)))).toThrow(TruncatedFileError)
    expect(() => splitRecords(header().subarray(0, 20))).toThrow(TruncatedFileError)
  })

  it('rejects a file that is not Level 2', () => {
    const notRadar = new Uint8Array(new TextEncoder().encode('<?xml version="1.0"?><Error/>'))
    expect(() => splitRecords(notRadar)).toThrow(/not a Level 2 file/i)
  })
})

describe('inflateRecord', () => {
  // Output of: printf 'HOOKLINE test record' | bzip2 -9
  const packed = new Uint8Array(Buffer.from('QlpoOTFBWSZTWVElp2sAAAGVgEAAAm2OAJwAIAAxTAABCekNPSPSWJrhJB6mryWrHxdyRThQkFElp2s=', 'base64'))

  it('inflates one bzip2 record', () => {
    expect(new TextDecoder().decode(inflateRecord(packed))).toBe('HOOKLINE test record')
  })

  it('returns a plain array owning its whole buffer, safe to transfer from a worker', () => {
    const out = inflateRecord(packed)
    expect(out.constructor).toBe(Uint8Array)
    expect(out.byteOffset).toBe(0)
    expect(out.buffer.byteLength).toBe(out.length)
  })

  it('throws on damaged data instead of returning wrong bytes', () => {
    const bad = packed.slice()
    bad[bad.length - 12]! ^= 0xff
    expect(() => inflateRecord(bad)).toThrow()
    expect(() => inflateRecord(packed.subarray(0, packed.length - 10))).toThrow()
    expect(() => inflateRecord(Uint8Array.of(1, 2, 3, 4))).toThrow()
  })
})
