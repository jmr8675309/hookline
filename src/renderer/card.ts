import type { ProductInfo } from '../core/products/catalog'

/** Says what the picture shows and who made it, beneath the list of products. */
export function createCard() {
  const part = (id: string) => document.querySelector<HTMLElement>(`[data-testid="card-${id}"]`)!
  const [help, maker] = [part('help'), part('maker')]
  return (text: string, madeBy: string, by: ProductInfo['by']) => {
    if (help.textContent !== text) help.textContent = text
    if (maker.textContent !== madeBy) maker.textContent = madeBy
    maker.dataset['by'] = by
  }
}
