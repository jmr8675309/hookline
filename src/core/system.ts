// What Hookline can find out about the computer when it is slow there. None of this needs a window, so tests can call it.

/** What the main process knows about the build and the computer. */
export interface SystemInfo {
  version: string
  /** As Node names them: `darwin`, `win32`, `linux`, and `x64` or `arm64`. */
  platform: string
  /** What this build was made for, which need not be what the computer has. */
  arch: string
  /** The computer has an ARM chip and is translating a build made for Intel processors, as Rosetta does on a Mac. */
  translated: boolean
}

/** How the map is drawn, as the page sees it. */
export interface GraphicsInfo {
  /** The name the graphics driver gives itself. Null when it gives none. */
  renderer: string | null
  /** Screen pixels for each CSS pixel, and how many of them the map is drawn with. */
  screenRatio: number
  drawnRatio: number
  /** Frames a second while the map last moved. Null when it has not moved yet. */
  framesPerSecond: number | null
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
    notices.push(`This computer is drawing the map without its graphics card, which can be slow.${less} Restarting the computer or updating its graphics driver may help.`)
  }
  return notices
}

const tidy = (n: number) => String(Math.round(n * 100) / 100)

/** One line that says how this copy runs, for someone who reports that it is slow. `info` is null when the main process did not answer. */
export function bugReport(info: SystemInfo | null, graphics: GraphicsInfo): string {
  const { renderer, screenRatio, drawnRatio, framesPerSecond: rate } = graphics
  const speed = rate === null ? 'not measured yet (move the map, then open this again)' : `${rate < 10 ? rate.toFixed(1) : Math.round(rate)} frames a second while the map last moved`
  return [
    ...(info ? [`Hookline ${info.version}`, `${info.platform} ${info.arch}${info.translated ? ', translated for an ARM chip' : ''}`] : ['Hookline, version not known']),
    `graphics: ${renderer ?? 'not named'}${isSoftwareRenderer(renderer) ? ' (no graphics card in use)' : ''}`,
    `pixel ratio ${tidy(screenRatio)}${drawnRatio === screenRatio ? '' : `, map drawn at ${tidy(drawnRatio)}`}`,
    `map speed: ${speed}`,
  ].join(' · ')
}

/**
 * How fast the map is drawn while it moves: the average over the last seconds in which frames
 * came one right after the other. A pause, as when a finger rests during a drag, is not a slow frame.
 */
export class FrameMeter {
  private lastMs: number | null = null
  private frames: { atMs: number; tookMs: number }[] = []

  constructor(private readonly keepMs = 5000) {}

  /** A frame has been drawn. */
  frame(nowMs: number): void {
    if (this.lastMs !== null && nowMs > this.lastMs) {
      this.frames.push({ atMs: nowMs, tookMs: nowMs - this.lastMs })
      while (this.frames[0]!.atMs < nowMs - this.keepMs) this.frames.shift()
    }
    this.lastMs = nowMs
  }

  /** Nothing had to be drawn for a moment, or the map stopped. The next frame does not follow on the last one. */
  pause(): void {
    this.lastMs = null
  }

  /** Frames a second. Null when no two frames in a row have been seen. */
  rate(): number | null {
    const tookMs = this.frames.reduce((sum, f) => sum + f.tookMs, 0)
    return tookMs > 0 ? (this.frames.length * 1000) / tookMs : null
  }
}
