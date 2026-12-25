import { parentPort } from 'node:worker_threads'
import { unpackGrid, type GridJob } from './feeds/mrms'
import { failureOf } from './feeds/unreadable'

parentPort!.on('message', async ({ job }: { job: GridJob }) => {
  try {
    const value = await unpackGrid(job)
    parentPort!.postMessage({ value }, value ? [value.raw.buffer as ArrayBuffer] : [])
  } catch (error) {
    parentPort!.postMessage(failureOf(error))
  }
})
