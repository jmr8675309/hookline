/** Only the part of seek-bzip 2.0.0 (CommonJS, no bundled types) used here. */
declare module 'seek-bzip' {
  interface ByteSource {
    /** Next byte, 0 to 255. */
    readByte(): number
    /** Fills `into` from `offset`; returns the number of bytes read. */
    read(into: Uint8Array, offset: number, length: number): number
  }
  interface ByteSink {
    writeByte(byte: number): void
  }
  const Bunzip: {
    /** With a sink the bytes go there and nothing is returned. */
    decode(input: ByteSource, output: ByteSink): void
  }
  export = Bunzip
}
