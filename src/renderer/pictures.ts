import { infoOf } from '../core/products/catalog'
import type { Asked } from '../core/types'
import type { Answer } from '../shared/api'
import { retryWait } from './retry'

/** Official products and grids can become newer without a new scan. */
const LOOK_AGAIN_MS = 60_000

export interface PictureDeps {
  ask(scanId: string, tilt: number, product: Asked): Promise<Answer | null>
  got(product: Asked): void
  /** It is asked for again in a moment. */
  failed(product: Asked): void
  /** The main process no longer holds that scan. */
  gone(scanId: string): void
}

interface Entry {
  /** What the newest question was about. An answer to any other question is too late. */
  key: string
  scanId: string
  tilt: number
  asking: number | null
  /** How many times in a row asking has failed, which decides how soon it is tried again. */
  failures: number
  answer: { key: string; value: Answer } | null
  timer?: ReturnType<typeof setTimeout>
}

/** The pictures of the newest scan. Asks once for each product, however many maps show it. */
export class LivePictures {
  private readonly entries = new Map<Asked, Entry>()
  private questions = 0

  constructor(private readonly deps: PictureDeps) {}

  /** Says what is on screen now. Everything else is dropped. */
  want(scanId: string, tilt: number, products: readonly Asked[]): void {
    for (const [product, entry] of this.entries) {
      if (products.includes(product)) continue
      clearTimeout(entry.timer)
      this.entries.delete(product)
    }
    for (const product of new Set(products)) {
      const key = infoOf(product).per === 'tilt' ? `${scanId}|${tilt}` : scanId
      const entry = this.entries.get(product) ?? { key: '', scanId, tilt, asking: null, failures: 0, answer: null }
      this.entries.set(product, entry)
      Object.assign(entry, { scanId, tilt })
      if (entry.key === key) continue
      entry.key = key
      this.ask(product, entry)
    }
  }

  /** Null while the answer for the scan and tilt that were asked for last is still on its way. */
  answer(product: Asked): Answer | null {
    const entry = this.entries.get(product)
    return entry?.answer?.key === entry?.key ? (entry?.answer?.value ?? null) : null
  }

  /** The PC has its connection back. What failed is asked for again now, and its waits start short again. */
  online(): void {
    for (const [product, entry] of this.entries) {
      if (entry.failures === 0) continue
      entry.failures = 0
      if (entry.asking === null) this.ask(product, entry)
    }
  }

  private ask(product: Asked, entry: Entry): void {
    clearTimeout(entry.timer)
    const { key, scanId } = entry
    const mine = (entry.asking = ++this.questions)
    const isLate = () => this.entries.get(product) !== entry || entry.asking !== mine
    const again = (ms: number) => { entry.timer = setTimeout(() => this.ask(product, entry), ms) }
    this.deps.ask(scanId, entry.tilt, product).then((value) => {
      if (isLate()) return
      entry.asking = null
      if (!value) {
        this.entries.delete(product)
        this.deps.gone(scanId)
        return
      }
      entry.failures = 0
      entry.answer = { key, value }
      if (['radar', 'mrms'].includes(infoOf(product).by)) again(LOOK_AGAIN_MS)
      this.deps.got(product)
    }, (error) => {
      if (isLate()) return
      console.warn('Picture:', error)
      entry.asking = null
      again(retryWait(++entry.failures))
      this.deps.failed(product)
    })
  }
}
