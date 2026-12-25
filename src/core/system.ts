// What Hookline can find out about the computer when it is slow there. None of this needs a window, so tests can call it.

/**
 * What Chromium says of each part of drawing, in its own words: `enabled`, `disabled_software`,
 * `unavailable_off` and so on (electronjs.org/docs/latest/api/structures/gpu-feature-status).
 * `not known` for a part that this Chromium does not name.
 */
export interface GraphicsStatus {
  /** What the map is drawn with. */
  webgl: string
  /** Putting the parts of the window together. */
  compositing: string
  /** Drawing the page itself: text, buttons, the color bars. */
  raster: string
  canvas2d: string
  /** Skia Graphite, a newer way for Chromium to draw the page, which is on for some computers and off for others. */
  graphite: string
}

/** What the main process knows about the build and the computer. Nothing in it names the user, the computer or a file. */
export interface SystemInfo {
  version: string
  /** As Node names them: `darwin`, `win32`, `linux`, and `x64` or `arm64`. */
  platform: string
  /** What this build was made for, which need not be what the computer has. */
  arch: string
  /** The computer has an ARM chip and is translating a build made for Intel processors, as Rosetta does on a Mac. */
  translated: boolean
  /** The version of the system as it gives it: of macOS on a Mac, of the kernel on Linux. */
  os: string
  /** The name the processor gives itself. A translated build may be told another name than the chip's own. Null when it gives none. */
  chip: string | null
  /** The screen the window is on: its pixels for each point, and its pictures a second (0 when the system does not say). Null without a window. */
  screen: { scale: number; refreshHz: number } | null
  /** Null when Chromium does not say. */
  gpu: GraphicsStatus | null
  /** How often the process that draws for Chromium has stopped since Hookline was opened. */
  gpuCrashes: number
  /**
   * How hot the computer says it is: `nominal`, `fair`, `serious` or `critical`. A hot computer slows itself down
   * (developer.apple.com/documentation/foundation/processinfo/thermalstate). Only macOS tells: null elsewhere.
   */
  heat: string | null
  /** Null when the system does not say. */
  onBattery: boolean | null
}

/** How fast the map was drawn during the last move in which it was drawn at all. */
export interface MapSpeed {
  /** Over the frames that came one right after the other. Null when no two did. */
  framesPerSecond: number | null
  /** How often the map was drawn during the move, and how long the move took. */
  pictures: number
  seconds: number
  /** The page's own work in its long frames during the move. Null where the browser does not tell of long frames. */
  longFrames: LongFrames | null
}

/**
 * A frame of the page that took 50 ms or more from the start of its first task to the end of its drawing, as Chromium
 * tells of it (w3c.github.io/long-animation-frames, PerformanceLongAnimationFrameTiming). Times are in milliseconds
 * on the page's own clock.
 */
export interface LongFrame {
  startTime: number
  duration: number
  /** When the page began its part of the drawing: the callbacks for the frame, in which the map is drawn, then style and layout. 0 when nothing was drawn. */
  renderStart: number
  /** The scripts that ran for more than 5 ms, each with the time it stood still in a call that waits, as `alert` does. */
  scripts?: readonly { startTime: number; duration: number; pauseDuration?: number }[]
}

/** The page's long frames during one move. */
export interface LongFrames {
  frames: number
  /** How long the page itself worked in one of them: on average, and in the one where it worked longest. 0 without any. */
  workMs: number
  longestMs: number
}

/**
 * How long the page itself worked in a long frame, in milliseconds. A long frame is not all work: it begins with the
 * first task after the frame before it and ends when the page has drawn, so it also holds the wait for the graphics to
 * ask for the next picture ("record task start time" and "record rendering time" in
 * w3c.github.io/long-animation-frames). What is surely the page's work is its part of the drawing, from
 * `renderStart` to the end, and the scripts that ran before it. The first is the "render duration" in the table of
 * timings on developer.chrome.com/docs/web-platform/long-animation-frames. Scripts of 5 ms or less and work before
 * the drawing that is no script are not told, so this is the least the page worked. It is the time of the page's
 * main thread: a script that waits there for the graphics counts as work.
 */
export function longFrameWork(frame: LongFrame): number {
  const drew = frame.renderStart > 0
  const drawing = drew ? Math.max(0, frame.startTime + frame.duration - frame.renderStart) : 0
  const before = (frame.scripts ?? []).filter((script) => !drew || script.startTime < frame.renderStart)
  const scripts = before.reduce((sum, script) => sum + Math.max(0, script.duration - (script.pauseDuration ?? 0)), 0)
  return Math.min(frame.duration, drawing + scripts)
}

/** How the map is drawn, as the page sees it. */
export interface GraphicsInfo {
  /** The name the graphics driver gives itself. Null when it gives none. */
  renderer: string | null
  /** Screen pixels for each CSS pixel, and how many of them the map is really drawn with. */
  screenRatio: number
  drawnRatio: number
  /** The canvas of one map in the screen's pixels, and how many maps are drawn that large for each frame. */
  canvas: { width: number; height: number }
  maps: number
  /** Null when the map has not moved yet. */
  speed: MapSpeed | null
}

/**
 * Drivers that draw with the processor instead of a graphics card, by the names they give
 * themselves: SwiftShader (Chromium's own, chromium.googlesource.com/chromium/src/+/main/docs/gpu/swiftshader.md),
 * llvmpipe and softpipe (Mesa, docs.mesa3d.org/drivers/llvmpipe.html), the Microsoft Basic
 * Render Driver (WARP, learn.microsoft.com/windows/win32/direct3darticles/directx-warp) and
 * Apple's Software Renderer.
 */
const SOFTWARE = /swiftshader|llvmpipe|softpipe|software rasteri[sz]er|software renderer|basic render driver/i

/** The map is drawn without a graphics card. False when the driver does not say what it is. */
export const isSoftwareRenderer = (renderer: string | null): boolean => renderer !== null && SOFTWARE.test(renderer)

type Gl = Pick<WebGLRenderingContext, 'getExtension' | 'getParameter' | 'RENDERER'>

/** The name of the driver behind a WebGL context: the real one where the browser tells it, else the one it shows to everybody. */
export function rendererOf(gl: Gl | null): string | null {
  if (!gl) return null
  // The extension is in the WebGL registry: registry.khronos.org/webgl/extensions/WEBGL_debug_renderer_info/
  const real = gl.getExtension('WEBGL_debug_renderer_info')
  const name: unknown = gl.getParameter(real ? real.UNMASKED_RENDERER_WEBGL : gl.RENDERER)
  return typeof name === 'string' && name.trim() !== '' ? name.trim() : null
}

/** How many screen pixels the map should be drawn with for each CSS pixel. Without a graphics card every pixel is slow, so one is enough. */
export const drawnRatioFor = (software: boolean, screenRatio: number): number => (software ? 1 : screenRatio)

/**
 * The pixel ratio to hand to the map now, or null when it has the right one. `has` is what the map
 * says it has: the screen's own until one was handed to it, and from then on the one it was
 * handed. So a map that was drawn with one pixel for each point gets the screen's ratio back
 * when a graphics card draws it again.
 */
export function ratioToSet(has: number, software: boolean, screenRatio: number): number | null {
  const ratio = drawnRatioFor(software, screenRatio)
  return has === ratio ? null : ratio
}

/** As `matchMedia` of a window: hears once when a question about the screen gets another answer. */
type Media = (query: string) => { addEventListener(type: 'change', heard: () => void, options: { once: true }): void }

/**
 * Calls `then` each time the screen's pixel ratio changes: the window went to a screen of another
 * kind, a monitor was unplugged, or the page was zoomed. A page can only listen to a question
 * about the ratio it has now, so every change asks a new one, as MDN shows
 * (developer.mozilla.org/en-US/docs/Web/API/Window/devicePixelRatio#monitoring_screen_resolution_or_zoom_level_changes).
 */
export function onRatioChange(media: Media, ratio: () => number, then: () => void): void {
  const listen = () => media(`(resolution: ${ratio()}dppx)`).addEventListener('change', () => {
    listen()
    then()
  }, { once: true })
  listen()
}

/**
 * What to tell the user about a computer that Hookline is slow on, most important first. Empty
 * when nothing is known to be wrong. On Windows with an ARM chip there is no other download
 * to name, so nothing is said there.
 */
export function systemNotices(info: SystemInfo, renderer: string | null, screenRatio: number): string[] {
  const notices: string[] = []
  if (info.translated && info.platform === 'darwin') {
    notices.push('This is the Intel version of Hookline, on a Mac with an Apple chip. That makes it slow. Download the file whose name ends in Mac-arm64.dmg and use that one.')
  }
  if (isSoftwareRenderer(renderer)) {
    const less = screenRatio > 1 ? ' Hookline draws the map less sharp to keep up.' : ''
    // A Mac's graphics drivers are part of macOS and only change with it.
    const help = info.platform === 'darwin' ? 'Restarting the Mac or updating macOS may help.' : 'Restarting the computer or updating its graphics driver may help.'
    notices.push(`This computer is drawing the map without its graphics card, which can be slow.${less} ${help}`)
  }
  return notices
}

/**
 * Picks the parts that matter for a map out of what Chromium tells of its graphics. Null when it
 * tells none of them. The names are Chromium's and change with it: Electron 45 has no `webgl2`
 * any more, though its documentation still lists one, and says `webgl` for both.
 */
export function graphicsStatus(raw: unknown): GraphicsStatus | null {
  const all = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const word = (key: string): string => {
    const told = all[key]
    return typeof told === 'string' && told !== '' ? told : 'not known'
  }
  const status = {
    webgl: word('webgl2') === 'not known' ? word('webgl') : word('webgl2'),
    compositing: word('gpu_compositing'), raster: word('rasterization'), canvas2d: word('2d_canvas'), graphite: word('skia_graphite'),
  }
  return Object.values(status).every((w) => w === 'not known') ? null : status
}

/**
 * The most pixels a map's canvas may have each way. This is MapLibre's own default, kept on purpose: it also
 * limits the work for each frame on screens that are more than 4096 pixels wide, such as a 5K screen, where one
 * map is then drawn a little less sharp. See `createMap`.
 */
export const MAP_CANVAS_LIMIT = 4096

/**
 * The pixel ratio a map is really drawn with: its canvas against the box it fills. MapLibre draws
 * with fewer pixels than the screen has when the canvas would pass its largest size, and what
 * it answers when asked is the ratio it was asked for. A canvas within a pixel of the screen's
 * ratio is drawn with the screen's: the rest is rounding.
 */
export function drawnRatioOf(canvasWidth: number, boxWidth: number, screenRatio: number): number {
  if (!(boxWidth > 0) || Math.abs(canvasWidth - boxWidth * screenRatio) <= 1) return screenRatio
  return canvasWidth / boxWidth
}

const tidy = (n: number) => String(Math.round(n * 100) / 100)
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
/** To a tenth while it is small, as a slow map is. */
const short = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n)))

/** `webgl, compositing, raster, 2D canvas enabled; graphite disabled_off`: each of Chromium's words after the parts it has it for. */
function statusWords(gpu: GraphicsStatus | null): string {
  if (!gpu) return 'graphics status not known'
  const named: [string, string][] = [['webgl', gpu.webgl], ['compositing', gpu.compositing], ['raster', gpu.raster], ['2D canvas', gpu.canvas2d], ['graphite', gpu.graphite]]
  const words = [...new Set(named.map(([, word]) => word))]
  return words.map((word) => `${named.filter(([, w]) => w === word).map(([name]) => name).join(', ')} ${word}`).join('; ')
}

/**
 * What the page itself did in its long frames. A slow map whose page had no long frame, or worked little in them, is
 * not slow because of the page's own work: its pictures were asked for late. Nothing where long frames are not told.
 */
function workWords(long: LongFrames | null): string {
  if (!long) return ''
  if (long.frames === 0) return ', no frame of the page of 50 ms or more'
  const frames = `in its ${count(long.frames, 'frame')} of 50 ms or more`
  if (long.frames === 1) return `, page drew and ran scripts for ${short(long.longestMs)} ms ${frames}`
  return `, page drew and ran scripts for ${short(long.workMs)} ms on average and ${short(long.longestMs)} ms at most ${frames}`
}

function speedWords(speed: MapSpeed | null): string {
  if (!speed) return 'not measured yet (move the map, then open this again)'
  const { framesPerSecond: rate, pictures, seconds } = speed
  const busy = workWords(speed.longFrames)
  const seen = `${count(pictures, 'picture')} in ${short(seconds)} seconds`
  // Too few frames for a rate, as when the map hears of the pointer only now and then. How few they were is still worth knowing.
  if (rate === null) return `${seen} of moving, no two in a row${busy}`
  return `${short(rate)} frames a second while the map last moved (${seen}${busy})`
}

/**
 * One line that says how this copy runs, for someone who reports that it is slow: the build and
 * the computer, what draws, the screen, the map, the power, and the speed. `info` is null when
 * the main process did not answer, and what only it knows is then left out.
 */
export function bugReport(info: SystemInfo | null, graphics: GraphicsInfo): string {
  const { renderer, screenRatio, drawnRatio, canvas, maps, speed } = graphics
  const [screen, drawn] = [tidy(screenRatio), tidy(drawnRatio)]
  const size = `${count(maps, 'map')} of ${canvas.width} x ${canvas.height} pixels${maps === 1 ? '' : ' each'}`
  const computer = info ? [
    `Hookline ${info.version}`,
    `${info.platform} ${info.os} ${info.arch}${info.translated ? ', translated for an ARM chip' : ''}, ${info.chip ?? 'chip not named'}`,
  ] : ['Hookline, version not known']
  const hertz = info?.screen && info.screen.refreshHz > 0 ? `, ${tidy(info.screen.refreshHz)} Hz` : ''
  const power = info ? [info.onBattery === null ? 'battery not known' : info.onBattery ? 'on battery' : 'not on battery', ...(info.heat === null ? [] : [`heat ${info.heat}`])] : []
  return [
    ...computer,
    `graphics: ${renderer ?? 'not named'}${isSoftwareRenderer(renderer) ? ' (no graphics card in use)' : ''}`,
    ...(info ? [`Chromium: ${statusWords(info.gpu)}; graphics process crashed ${count(info.gpuCrashes, 'time')}`] : []),
    ...(info?.screen ? [`screen: scale ${tidy(info.screen.scale)}${hertz}`] : []),
    `map: ${size}, ${drawn === screen ? `at pixel ratio ${screen}` : `drawn at ${drawn} of pixel ratio ${screen}`}`,
    ...(info ? [`power: ${power.join(', ')}`] : []),
    `map speed: ${speedWords(speed)}`,
  ].join(' · ')
}

interface Move {
  startMs: number
  /** Null while it goes on. */
  endMs: number | null
  pictures: number
  /** The page's long frames that fell into the move: how many, and the work in all of them and in the longest. */
  long: { frames: number; workMs: number; longestMs: number }
  frames: { atMs: number; tookMs: number }[]
}

/**
 * How fast the map is drawn while it moves: the average over the last seconds in which frames
 * came one right after the other. A pause, as when a finger rests during a drag, is not a slow
 * frame. It speaks of the last move in which the map was drawn, and counts every picture of
 * it, so that a move with too few frames for a rate still says how few they were. It also keeps
 * the page's own work in the long frames of that move.
 */
export class FrameMeter {
  private lastMs: number | null = null
  private move: Move | null = null
  /** The last move with a picture. A move without one, as when the window is resized, tells nothing and replaces nothing. */
  private shown: Move | null = null

  /** `hearsLongFrames`: the browser tells of long frames here, so that none heard of means there was none. */
  constructor(private readonly keepMs = 5000, private readonly hearsLongFrames = false) {}

  /** The map begins to move. */
  start(nowMs: number): void {
    this.move = { startMs: nowMs, endMs: null, pictures: 0, long: { frames: 0, workMs: 0, longestMs: 0 }, frames: [] }
    this.lastMs = null
  }

  /** A frame has been drawn. */
  frame(nowMs: number): void {
    if (!this.move || this.move.endMs !== null) this.start(nowMs)
    const move = this.move!
    this.shown = move
    move.pictures++
    if (this.lastMs !== null && nowMs > this.lastMs) {
      move.frames.push({ atMs: nowMs, tookMs: nowMs - this.lastMs })
      while (move.frames[0]!.atMs < nowMs - this.keepMs) move.frames.shift()
    }
    this.lastMs = nowMs
  }

  /**
   * The page had a long frame, from `startMs` for `tookMs`, in which it worked for `workMs` itself. The browser tells
   * of it after the frame, which can be after the move, so it is counted for the move whose time it fell into.
   */
  longFrame(startMs: number, tookMs: number, workMs: number): void {
    const during = (move: Move | null): move is Move => move !== null && startMs < (move.endMs ?? Infinity) && startMs + tookMs > move.startMs
    for (const { long } of new Set([this.move, this.shown].filter(during))) {
      long.frames++
      long.workMs += workMs
      long.longestMs = Math.max(long.longestMs, workMs)
    }
  }

  /** Nothing had to be drawn for a moment. The next frame does not follow on the last one. */
  pause(): void {
    this.lastMs = null
  }

  /** The map has stopped. */
  stop(nowMs: number): void {
    if (this.move && this.move.endMs === null) this.move.endMs = nowMs
    this.lastMs = null
  }

  /** Frames a second. Null when no two frames in a row have been seen. */
  rate(): number | null {
    const frames = this.shown?.frames ?? []
    const tookMs = frames.reduce((sum, f) => sum + f.tookMs, 0)
    return tookMs > 0 ? (frames.length * 1000) / tookMs : null
  }

  /** What is known of the last move in which the map was drawn. Null when there was none yet. */
  speed(nowMs: number): MapSpeed | null {
    const move = this.shown
    if (!move) return null
    const { frames, workMs, longestMs } = move.long
    return {
      framesPerSecond: this.rate(), pictures: move.pictures, seconds: Math.max(0, (move.endMs ?? nowMs) - move.startMs) / 1000,
      longFrames: this.hearsLongFrames ? { frames, workMs: frames > 0 ? workMs / frames : 0, longestMs } : null,
    }
  }
}
