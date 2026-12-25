/** Replaces what a panel holds. Keeps the scroll position and what the keyboard was on. */
export function refill(panel: HTMLElement, content: HTMLElement[]): void {
  const { scrollTop } = panel
  const held = panel.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset : null
  const [testid, key] = [held?.['testid'], held?.['key']]
  panel.replaceChildren(...content)
  panel.scrollTop = scrollTop
  if (!testid) return
  const same = [...panel.querySelectorAll<HTMLElement>(`[data-testid="${testid}"]`)].find((e) => e.dataset['key'] === key)
  ;(same ?? panel.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true })
}

/** Text only. What a feed says never becomes markup. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, text = '', testid = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  e.textContent = text
  if (testid) e.dataset['testid'] = testid
  return e
}
