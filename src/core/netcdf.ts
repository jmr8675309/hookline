import { File, ready } from 'h5wasm'
import { BLOCK_BYTES, type Answer, type Blocks } from './goes-job'

const PATH = '/file.nc'
const IO_ERROR = 29

interface Stream { read(stream: unknown, into: Uint8Array, offset: number, length: number, position: number): number }
/** The part of Emscripten's file system used here (emscripten.org, File System API). */
interface FileSystem {
  writeFile(path: string, data: Uint8Array): void
  unlink(path: string): void
  lookupPath(path: string): { node: { usedBytes: number; stream_ops: Stream } }
  ErrnoError: new (code: number) => Error
}

/**
 * Reads a NetCDF-4 file, which is an HDF5 file, of which only some blocks are here.
 * Gives the blocks that are missing when `read` wanted to look at others.
 */
export async function readBlocks<T>(size: number, blocks: Blocks, read: (file: File) => T): Promise<Answer<T>> {
  const module = await ready
  // Without this, a part that cannot be read quietly comes out as zeros.
  module.activate_throwing_error_handler()
  const FS = module.FS as unknown as FileSystem
  const need = new Set<number>()
  FS.writeFile(PATH, new Uint8Array(0))
  const { node } = FS.lookupPath(PATH)
  node.usedBytes = size
  node.stream_ops = {
    ...node.stream_ops,
    read(_stream, into, offset, length, position) {
      const end = Math.min(size, position + length)
      if (end <= position) return 0
      const missing = need.size
      for (let n = Math.floor(position / BLOCK_BYTES); n * BLOCK_BYTES < end; n++) {
        const block = blocks.get(n)
        const start = n * BLOCK_BYTES
        if (!block) need.add(n)
        else into.set(block.subarray(Math.max(0, position - start), end - start), offset + Math.max(0, start - position))
      }
      if (need.size > missing) throw new FS.ErrnoError(IO_ERROR)
      return end - position
    },
  }
  let file: File | undefined
  try {
    file = new File(PATH, 'r')
    const value = read(file)
    if (need.size === 0) return { value }
  } catch (error) {
    if (need.size === 0) throw error
  } finally {
    file?.close()
    FS.unlink(PATH)
  }
  return { need: [...need].sort((a, b) => a - b) }
}
