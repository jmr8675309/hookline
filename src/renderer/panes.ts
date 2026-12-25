import { make } from './dom'
import type { PaneCount } from './view'

const ACROSS: Record<PaneCount, number> = { 1: 1, 2: 2, 4: 2, 8: 4 }
const GAP = 2

export interface Heading {
  name: string
  /** Says that the picture is too old. Empty when it is not. */
  late: string
  note: string
}

interface Pane {
  root: HTMLElement
  /** Only with several maps. */
  canvas: HTMLCanvasElement | null
  heading: HTMLElement
  legend: HTMLElement
  reading: HTMLElement
  message: HTMLElement
  cross: HTMLElement
}

export interface PanesDeps {
  /** Fills the space for the maps. */
  stage: HTMLElement
  /** Holds the one MapLibre map. With several maps it lies, unseen, over the one under the pointer, so that the mouse works the same in each. */
  view: HTMLElement
  /** Someone clicked a map, or its heading. */
  picked(pane: number): void
  /** The pointer moved, or left. */
  pointed(): void
}

/** The maps side by side: where they lie, their headings, and the place the pointer is at in all of them. */
export function createPanes({ stage, view, picked, pointed }: PanesDeps) {
  let panes: Pane[] = []
  let count: PaneCount = 1
  let size = { width: 0, height: 0 }
  /** The pane that the MapLibre map lies over. */
  let host = 0
  let at: { x: number; y: number } | null = null

  const corner = (i: number) => {
    const across = ACROSS[count]
    return { x: (i % across) * (size.width + GAP), y: Math.floor(i / across) * (size.height + GAP) }
  }

  function place(): void {
    const across = ACROSS[count]
    const down = count / across
    // Whole pixels, so that all maps are exactly the same size.
    size = {
      width: Math.max(1, Math.floor((stage.clientWidth - GAP * (across - 1)) / across)),
      height: Math.max(1, Math.floor((stage.clientHeight - GAP * (down - 1)) / down)),
    }
    for (const [i, { root }] of panes.entries()) {
      const { x, y } = corner(i)
      Object.assign(root.style, { left: `${x}px`, top: `${y}px`, width: `${size.width}px`, height: `${size.height}px` })
    }
    Object.assign(view.style, { width: `${size.width}px`, height: `${size.height}px` })
    moveTo(Math.min(host, count - 1))
  }

  function moveTo(pane: number): void {
    host = pane
    const { x, y } = corner(pane)
    view.style.left = `${x}px`
    view.style.top = `${y}px`
  }

  const paneAt = (e: PointerEvent) => {
    const box = stage.getBoundingClientRect()
    const across = ACROSS[count]
    const [col, row] = [Math.floor((e.clientX - box.left) / (size.width + GAP)), Math.floor((e.clientY - box.top) / (size.height + GAP))]
    return Math.min(Math.max(row, 0), count / across - 1) * across + Math.min(Math.max(col, 0), across - 1)
  }

  function showCross(): void {
    for (const [i, { cross }] of panes.entries()) {
      cross.hidden = !at || i === host
      if (at) cross.style.transform = `translate(${at.x}px, ${at.y}px)`
    }
  }

  // The map's own mouse events pause while it is dragged.
  const follow = (e: PointerEvent) => {
    if (e.buttons === 0 && paneAt(e) !== host) moveTo(paneAt(e))
    const box = stage.getBoundingClientRect()
    const { x, y } = corner(host)
    at = { x: e.clientX - box.left - x, y: e.clientY - box.top - y }
    showCross()
    pointed()
  }
  stage.addEventListener('pointermove', follow)
  stage.addEventListener('pointerdown', (e) => {
    if (count === 1) return
    const pane = paneAt(e)
    if (pane !== host) moveTo(pane) // A finger comes without moving there first.
    picked(pane)
  }, true)
  stage.addEventListener('pointerleave', () => {
    at = null
    showCross()
    pointed()
  })
  new ResizeObserver(place).observe(stage)

  function build(next: PaneCount): void {
    count = next
    host = 0
    at = null
    for (const { root } of panes) root.remove()
    panes = Array.from({ length: count }, (_, i): Pane => {
      const root = make('section', '', `pane-${i}`)
      root.className = 'pane'
      const pane: Pane = {
        root, canvas: null, heading: make(count > 1 ? 'button' : 'div', '', `heading-${i}`),
        legend: document.querySelector<HTMLTemplateElement>('#legend')!.content.firstElementChild!.cloneNode(true) as HTMLElement,
        reading: make('span', '', `reading-${i}`), message: make('p', '', `message-${i}`), cross: make('i'),
      }
      pane.cross.hidden = pane.message.hidden = true
      if (count > 1) {
        pane.canvas = make('canvas')
        pane.heading.addEventListener('click', () => picked(i))
        root.append(pane.canvas, pane.cross)
      }
      pane.heading.className = 'heading'
      const [note, late] = [make('small'), make('strong')]
      late.dataset['level'] = 'stale'
      note.append(late, make('span'))
      pane.heading.append(make('b'), note)
      const base = make('div')
      base.className = 'base'
      base.append(pane.legend, pane.reading)
      root.append(pane.heading, base)
      pane.message.setAttribute('role', 'status')
      root.append(pane.message)
      return pane
    })
    stage.append(...panes.map((p) => p.root))
    document.body.dataset['panes'] = String(count)
    place()
  }
  build(1)

  const write = (node: Element | null | undefined, text: string) => {
    if (node && node.textContent !== text) node.textContent = text
  }

  return {
    build,
    /** Of one map. */
    size: () => size,
    canvases: () => panes.flatMap((p) => (p.canvas ? [p.canvas] : [])),
    /** Where the pointer is, measured from the corner of the map it is on. */
    pointer: () => at,
    /** `active`: the product buttons change this one. */
    head(i: number, { name, late, note }: Heading, active: boolean): void {
      const { root, heading } = panes[i]!
      root.setAttribute('aria-label', name)
      root.classList.toggle('active', count > 1 && active)
      if (count > 1) heading.setAttribute('aria-pressed', String(active))
      heading.title = [name, late, note].filter(Boolean).join('. ')
      write(heading.children[0], name)
      write(heading.querySelector('strong'), late)
      write(heading.querySelector('span'), note)
    },
    legend: (i: number) => panes[i]!.legend,
    read: (i: number, text: string) => write(panes[i]?.reading, text),
    /** A sentence instead of a picture. */
    say(i: number, text: string | null): void {
      const { message } = panes[i]!
      write(message, text ?? '')
      message.hidden = !text
    },
    mark(i: number, drawn: string): void {
      panes[i]!.root.dataset['drawn'] = drawn
    },
  }
}
