import type { Map as MapView } from 'maplibre-gl'
import { bugReport, drawnRatioFor, FrameMeter, isSoftwareRenderer, rendererOf, systemNotices, type SystemInfo } from '../core/system'
import { make } from './dom'

export interface SystemParts {
  /** What the main process knows about this copy and this computer. */
  info(): Promise<SystemInfo>
  /** Shown over the map, with a button to put it away. */
  notice: HTMLElement
  /** The line for bug reports, written anew whenever this button opens the window it is in. */
  line: HTMLElement
  opener: HTMLElement
}

/** Measures how fast the map is drawn while it moves. */
function measure(map: MapView): FrameMeter {
  const meter = new FrameMeter()
  let rendered = false
  let ticking = 0
  // The screen has turned once more. When the map was not drawn meanwhile, nothing had to be: a pause, not a slow frame.
  const tick = () => {
    if (!rendered) meter.pause()
    rendered = false
    ticking = requestAnimationFrame(tick)
  }
  map.on('movestart', () => {
    cancelAnimationFrame(ticking)
    meter.pause()
    rendered = false
    ticking = requestAnimationFrame(tick)
  })
  map.on('render', () => {
    if (!map.isMoving()) return
    meter.frame(performance.now())
    rendered = true
  })
  map.on('moveend', () => {
    cancelAnimationFrame(ticking)
    meter.pause()
  })
  return meter
}

/**
 * Says so when this computer is known to be slow with Hookline: the Intel version on an Apple
 * chip, or a map drawn without a graphics card, which is then drawn with fewer pixels. Keeps
 * a line for bug reports that says how this copy runs and how fast the map moves.
 */
export function watchSystem(map: MapView, { info, notice, line, opener }: SystemParts): void {
  const meter = measure(map)
  let known: SystemInfo | null = null
  let renderer: string | null = null
  /** The notice that was put away. It comes back when it has something else to say. */
  let hidden = ''

  const look = () => {
    const canvas = map.getCanvas()
    // The map's own context: a canvas hands out the one it has.
    renderer = rendererOf(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
    const ratio = drawnRatioFor(isSoftwareRenderer(renderer), devicePixelRatio)
    // Otherwise the map follows the screen by itself, also when the window moves to another screen.
    if (ratio !== devicePixelRatio && map.getPixelRatio() !== ratio) map.setPixelRatio(ratio)
    const text = known ? systemNotices(known, renderer, devicePixelRatio).join(' ') : ''
    if (notice.dataset['text'] !== text) {
      notice.dataset['text'] = text
      const hide = make('button', 'Hide', 'system-notice-hide')
      hide.addEventListener('click', () => {
        hidden = text
        notice.hidden = true
      })
      notice.replaceChildren(text, hide)
    }
    notice.hidden = text === '' || text === hidden
  }
  const write = () => {
    line.textContent = `For bug reports: ${bugReport(known, { renderer, screenRatio: devicePixelRatio, drawnRatio: map.getPixelRatio(), framesPerSecond: meter.rate() })}`
  }

  look()
  // After the graphics card was reset, the map can be drawn by something else than before.
  map.on('webglcontextrestored', look)
  opener.addEventListener('click', write)
  info().then((got) => {
    known = got
    look()
  }, (error) => console.warn('About this computer:', error))
}
