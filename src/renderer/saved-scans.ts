import type { SavedScans } from '../shared/api'

export interface SavedScansParts {
  use(): Promise<SavedScans>
  clear(): Promise<SavedScans>
  /** Says how much is saved. Written anew whenever `opener` opens the window it is in. */
  line: HTMLElement
  button: HTMLButtonElement
  opener: HTMLElement
}

/** Megabytes as on a disk's label: a million bytes each. */
const megabytes = (bytes: number): string => (bytes < 1_000_000 ? 'less than 1 MB' : `${Math.round(bytes / 1_000_000).toLocaleString('en-US')} MB`)
const count = (scans: number): string => `${scans.toLocaleString('en-US')} ${scans === 1 ? 'scan' : 'scans'}`

/** How much is saved right now, in words. */
export function savedText({ bytes, scans }: SavedScans): string {
  return bytes === 0 ? 'Nothing is saved right now.' : `Saved right now: ${megabytes(bytes)} in ${count(scans)}.`
}

/** What a press on the button did. */
export function clearedText(removed: SavedScans, left: SavedScans): string {
  const done = removed.bytes === 0 ? 'There was nothing to remove.' : `Removed ${megabytes(removed.bytes)}.`
  // A scan can have been saved meanwhile, so what is left is only counted, not explained.
  return left.bytes === 0 ? done : `${done} ${savedText(left)}`
}

/** Shows how much room the saved scans take, and removes them when asked to. */
export function watchSavedScans({ use, clear, line, button, opener }: SavedScansParts): void {
  const failed = (error: unknown) => {
    console.warn('Saved scans:', error)
    line.textContent = 'The saved scans could not be looked at.'
    return null
  }
  const show = async () => {
    const saved = await use().catch(failed)
    if (!saved) return
    line.textContent = savedText(saved)
    button.disabled = saved.bytes === 0
  }
  opener.addEventListener('click', () => void show())
  button.addEventListener('click', async () => {
    button.disabled = true
    try {
      const removed = await clear()
      const left = await use()
      line.textContent = clearedText(removed, left)
      button.disabled = left.bytes === 0
    } catch (error) {
      console.warn('Saved scans:', error)
      line.textContent = 'The saved scans could not be removed.'
      button.disabled = false
    }
  })
}
