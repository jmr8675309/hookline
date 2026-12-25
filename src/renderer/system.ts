import type { Map as MapView } from 'maplibre-gl'
import { bugReport, drawnRatioOf, FrameMeter, isSoftwareRenderer, longFrameWork, onRatioChange, ratioToSet, rendererOf, systemNotices, type LongFrame, type MapSpeed, type SystemInfo } from '../core/system'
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

/** The name under which Chromium tells of the page's long frames (w3c.github.io/long-animation-frames). Other browsers have none. */
const LONG_FRAME = 'long-animation-frame'

/** Measures how fast the map is drawn while it moves, and how long the page itself works in its long frames meanwhile. */
function measure(map: MapView): { speed(nowMs: number): MapSpeed | null } {
  const told = PerformanceObserver.supportedEntryTypes.includes(LONG_FRAME)
  const meter = new FrameMeter(5000, told)
  const hear = (frames: PerformanceEntryList) => {
    for (const frame of frames as unknown as LongFrame[]) meter.longFrame(frame.startTime, frame.duration, longFrameWork(frame))
  }
  const longFrames = new PerformanceObserver((list) => hear(list.getEntries()))
  if (told) longFrames.observe({ type: LONG_FRAME })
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
    meter.start(performance.now())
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
    meter.stop(performance.now())
  })
  return {
    speed(nowMs) {
      // Those the browser has not handed over yet.
      hear(longFrames.takeRecords())
      return meter.speed(nowMs)
    },
  }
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
    // Also back to the screen's own ratio, when a graphics card draws the map again.
    const ratio = ratioToSet(map.getPixelRatio(), isSoftwareRenderer(renderer), devicePixelRatio)
    if (ratio !== null) map.setPixelRatio(ratio)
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
    const canvas = map.getCanvas()
    // What is really drawn on. The map itself answers with the pixel ratio it was asked for, also when it draws with fewer pixels.
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
    const size = { width: gl?.drawingBufferWidth ?? canvas.width, height: gl?.drawingBufferHeight ?? canvas.height }
    line.textContent = `For bug reports: ${bugReport(known, {
      renderer, screenRatio: devicePixelRatio, drawnRatio: drawnRatioOf(size.width, map.getContainer().clientWidth, devicePixelRatio),
      canvas: size, maps: Number(document.body.dataset['panes']) || 1, speed: meter.speed(performance.now()),
    })}`
  }
  const ask = () => info().then((got) => {
    known = got
  }, (error) => console.warn('About this computer:', error))

  look()
  // After the graphics card was reset, the map can be drawn by something else than before.
  map.on('webglcontextrestored', look)
  // The map reads the screen's pixel ratio only when its box changes size. A window that goes to another screen keeps
  // its size on a Mac, so the map would stay blurred there, or keep four times the pixels it needs. It is told here.
  onRatioChange((query) => matchMedia(query), () => devicePixelRatio, () => {
    look()
    map.resize()
    map.triggerRepaint()
  })
  // The heat, the battery, the screen and what Chromium says of its graphics all change while Hookline
  // is open, and the last is not settled at the start. So the main process is asked each time.
  opener.addEventListener('click', () => {
    write()
    void ask().then(write)
  })
  void ask().then(look)
}
