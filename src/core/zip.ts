/**
 * The files in a small ZIP archive. Source: PKWARE, .ZIP File Format Specification (APPNOTE.TXT) 6.3.10:
 * section 4.3.16 for the end record, 4.3.12 for the directory and 4.3.7 for the header of each file.
 */

const END = 0x06054b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const END_BYTES = 22
const MAX_COMMENT = 0xffff
const MAX_FILES = 100

/** `inflate` undoes raw deflate and must refuse to give more than `size` bytes. `wanted`: files that are left out when it says no. */
export function readZip(zip: Uint8Array, inflate: (packed: Uint8Array, size: number) => Uint8Array, wanted: (name: string) => boolean, maxBytes: number): Map<string, Uint8Array> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let end = zip.length - END_BYTES
  while (end >= 0 && end >= zip.length - END_BYTES - MAX_COMMENT && view.getUint32(end, true) !== END) end--
  if (end < 0 || view.getUint32(end, true) !== END) throw new Error('Not a whole ZIP file')
  const count = view.getUint16(end + 10, true)
  if (count > MAX_FILES) throw new Error('Too many files in the ZIP file')
  const files = new Map<string, Uint8Array>()
  let left = maxBytes
  let at = view.getUint32(end + 16, true)
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== ENTRY) throw new Error('The ZIP file has a damaged directory')
    const [method, packedSize, size] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)]
    const [nameSize, extra, comment, header] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)]
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameSize))
    at += 46 + nameSize + extra + comment
    if (!wanted(name)) continue
    left -= size
    if (left < 0) throw new Error('The ZIP file is too large')
    if (view.getUint32(header, true) !== LOCAL) throw new Error('The ZIP file has a damaged file header')
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true)
    const packed = zip.subarray(start, start + packedSize)
    if (method !== 0 && method !== 8) throw new Error('The ZIP file is packed in an unknown way')
    const file = method === 0 ? packed : inflate(packed, size)
    if (file.length !== size) throw new Error('The ZIP file is cut off')
    files.set(name, file)
  }
  return files
}
