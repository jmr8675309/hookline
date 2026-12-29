/**
 * Shapefiles: shapes in a .shp file, and a row of text about each in the .dbf file beside it.
 * Sources: ESRI Shapefile Technical Description (July 1998), pages 3 to 9, for the shapes. For the
 * rows: Library of Congress, Sustainability of Digital Formats, "dBASE Table File Format (DBF)", fdd000325.
 */

export type Line = [lon: number, lat: number][]

const HEADER_BYTES = 100
const FILE_CODE = 9994
const [NOTHING, POINT, POLYLINE, POLYGON] = [0, 1, 3, 5]
const MAX_POINTS = 200_000

/** The parts of each shape, in the order of the file. A point is one part with one place, and an empty shape has no parts. */
export function readShapes(shp: Uint8Array): Line[][] {
  const view = new DataView(shp.buffer, shp.byteOffset, shp.byteLength)
  if (shp.length < HEADER_BYTES || view.getInt32(0) !== FILE_CODE) throw new Error('Not a shapefile')
  // Lengths in the headers are in 16-bit words, and their numbers have the high byte first. The shapes have the low byte first.
  if (view.getInt32(24) * 2 !== shp.length) throw new Error('The shapefile is cut off')
  const shapes: Line[][] = []
  const placeAt = (at: number): [number, number] => {
    const [lon, lat] = [view.getFloat64(at, true), view.getFloat64(at + 8, true)]
    if (!(Math.abs(lon) <= 360) || !(Math.abs(lat) <= 90)) throw new Error('The shapefile has a place that is not on the earth')
    return [lon, lat]
  }
  for (let at = HEADER_BYTES; at < shp.length;) {
    const start = at + 8
    const bytes = view.getInt32(at + 4) * 2
    if (bytes < 4) throw new Error('The shapefile has a damaged shape')
    at = start + bytes
    const type = view.getInt32(start, true)
    if (type === NOTHING) shapes.push([])
    else if (type === POINT) shapes.push([[placeAt(start + 4)]])
    else if (type === POLYLINE || type === POLYGON) {
      const [parts, points] = [view.getInt32(start + 36, true), view.getInt32(start + 40, true)]
      if (parts < 0 || points < 0 || points > MAX_POINTS || 44 + parts * 4 + points * 16 > bytes) throw new Error('The shapefile has a damaged shape')
      const first = Array.from({ length: parts }, (_, i) => view.getInt32(start + 44 + i * 4, true))
      const places = start + 44 + parts * 4
      shapes.push(first.map((from, i) => {
        const to = first[i + 1] ?? points
        if (from < 0 || to < from || to > points) throw new Error('The shapefile has a damaged shape')
        return Array.from({ length: to - from }, (_, k) => placeAt(places + (from + k) * 16))
      }))
    } else throw new Error(`The shapefile has shapes of the unknown kind ${type}`)
  }
  return shapes
}

/** The rows by the names of their columns, all as text without the spaces around it. */
export function readRows(dbf: Uint8Array): Record<string, string>[] {
  const view = new DataView(dbf.buffer, dbf.byteOffset, dbf.byteLength)
  const text = (from: number, bytes: number) => new TextDecoder('latin1').decode(dbf.subarray(from, from + bytes)).replace(/\0.*$/s, '').trim()
  const [count, header, size] = [view.getUint32(4, true), view.getUint16(8, true), view.getUint16(10, true)]
  if (size === 0 || header + count * size > dbf.length) throw new Error('The table of the shapefile is cut off')
  const columns: { name: string; at: number; bytes: number }[] = []
  // The first byte of a row says whether it was deleted.
  let next = 1
  for (let at = 32; at + 32 <= header && dbf[at] !== 0x0d; at += 32) {
    const bytes = dbf[at + 16]!
    columns.push({ name: text(at, 11), at: next, bytes })
    next += bytes
  }
  return Array.from({ length: count }, (_, i) => Object.fromEntries(columns.map((c) => [c.name, text(header + i * size + c.at, c.bytes)])))
}
