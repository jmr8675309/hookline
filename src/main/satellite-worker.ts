import { parentPort } from 'node:worker_threads'
import { answer } from '../core/goes-files'
import type { Question } from '../core/goes-job'
import { failureOf } from './feeds/unreadable'

parentPort!.on('message', async (question: Question) => {
  try {
    const reply = await answer(question)
    const image = 'value' in reply && reply.value && 'raw' in reply.value ? reply.value : null
    parentPort!.postMessage(reply, image ? [image.raw.buffer as ArrayBuffer] : [])
  } catch (error) {
    parentPort!.postMessage(failureOf(error))
  }
})
