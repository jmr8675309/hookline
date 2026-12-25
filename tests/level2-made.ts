/** Makes Level 2 messages for tests, byte by byte, in the layout that `src/core/level2/messages.ts` reads. */
export interface Block {
  name: string
  gates: number[]
  wordSize?: 8 | 16
  scale?: number
  offset?: number
  firstGateM?: number
  gateM?: number
}
export interface Radial {
  azimuth?: number
  elevation?: number
  elevationNumber?: number
  /** 1 = 0.5 degree, 2 = 1 degree. */
  spacing?: 1 | 2
  day?: number
  ms?: number
  /** 4 marks the last radial of a finished scan. */
  status?: number
  blocks?: Block[]
}

export const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)
export const join = (...parts: Uint8Array[]): Uint8Array => new Uint8Array(Buffer.concat(parts))

function momentBlock(b: Block): Uint8Array {
  const wordSize = b.wordSize ?? 8
  const out = new Uint8Array(28 + (b.gates.length * wordSize) / 8)
  const v = new DataView(out.buffer)
  out.set(ascii('D' + b.name.padEnd(3)), 0)
  v.setUint16(8, b.gates.length)
  v.setUint16(10, b.firstGateM ?? 2125)
  v.setUint16(12, b.gateM ?? 250)
  v.setUint8(19, wordSize)
  v.setFloat32(20, b.scale ?? 2)
  v.setFloat32(24, b.offset ?? 66)
  b.gates.forEach((g, i) => (wordSize === 16 ? v.setUint16(28 + 2 * i, g) : v.setUint8(28 + i, g)))
  return out
}

/** A 12-byte prefix, 16-byte message header, then the type 31 body. */
export function radial(r: Radial = {}): Uint8Array {
  // A volume block always comes first and is not a moment.
  const volume = new Uint8Array(44)
  volume.set(ascii('RVOL'), 0)
  const blocks = [volume, ...(r.blocks ?? []).map(momentBlock)]

  const bodyHeader = new Uint8Array(32 + 4 * blocks.length)
  const v = new DataView(bodyHeader.buffer)
  bodyHeader.set(ascii('KTLX'), 0)
  v.setUint32(4, r.ms ?? 71_422_375)
  v.setUint16(8, r.day ?? 20_812)
  v.setFloat32(12, r.azimuth ?? 0)
  v.setUint8(20, r.spacing ?? 1)
  v.setUint8(21, r.status ?? 1)
  v.setUint8(22, r.elevationNumber ?? 1)
  v.setFloat32(24, r.elevation ?? 0.5)
  v.setUint16(30, blocks.length)
  let pointer = bodyHeader.length
  blocks.forEach((b, i) => {
    v.setUint32(32 + 4 * i, pointer)
    pointer += b.length
  })

  let body = join(bodyHeader, ...blocks)
  if (body.length % 2) body = join(body, new Uint8Array(1))
  const head = new Uint8Array(28)
  const h = new DataView(head.buffer)
  h.setUint16(12, (16 + body.length) / 2) // halfwords, without the 12-byte prefix
  h.setUint8(15, 31)
  return join(head, body)
}

/** Any other message sits in a fixed 2432-byte frame, whatever its size says. */
export function otherFrame(type: number, halfwords: number): Uint8Array {
  const out = new Uint8Array(2432).fill(0xee)
  const v = new DataView(out.buffer)
  v.setUint16(12, halfwords)
  v.setUint8(15, type)
  return out
}

/** Message 5: the scan's planned angles, one per elevation number. */
export function planFrame(anglesDeg: number[], count = anglesDeg.length): Uint8Array {
  const out = otherFrame(5, 287)
  const v = new DataView(out.buffer)
  v.setUint16(28 + 6, count)
  anglesDeg.forEach((a, i) => v.setInt16(28 + 22 + 46 * i, Math.round((a * 65536) / 360)))
  return out
}
