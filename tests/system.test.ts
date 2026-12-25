import { describe, expect, it } from 'vitest'
import { bugReport, drawnRatioFor, drawnRatioOf, FrameMeter, graphicsStatus, isSoftwareRenderer, longFrameWork, MAP_CANVAS_LIMIT, onRatioChange, ratioToSet, rendererOf, systemNotices, type GraphicsInfo, type GraphicsStatus, type SystemInfo } from '../src/core/system'

// Names as real drivers give them.
const NVIDIA = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)'
const APPLE = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'
const SWIFTSHADER = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
const ALL_ON: GraphicsStatus = { webgl: 'enabled', compositing: 'enabled', raster: 'enabled', canvas2d: 'enabled', graphite: 'enabled_on' }
// A MacBook with an Apple chip, plugged in and cool, on its own screen.
const mac = (more: Partial<SystemInfo> = {}): SystemInfo => ({
  version: '0.1.0', platform: 'darwin', arch: 'arm64', translated: false, os: '26.1.0', chip: 'Apple M5',
  screen: { scale: 2, refreshHz: 120 }, gpu: ALL_ON, gpuCrashes: 0, heat: 'nominal', onBattery: false, ...more,
})
const pc = (more: Partial<SystemInfo> = {}): SystemInfo => mac({
  platform: 'win32', arch: 'x64', os: '10.0.26100', chip: 'Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz', screen: { scale: 1, refreshHz: 60 }, heat: null, ...more,
})
// One map that fills a 14-inch MacBook screen, not moved yet.
const drawing = (more: Partial<GraphicsInfo> = {}): GraphicsInfo => ({
  renderer: APPLE, screenRatio: 2, drawnRatio: 2, canvas: { width: 3024, height: 1706 }, maps: 1, speed: null, ...more,
})

describe('a map drawn without a graphics card', () => {
  it('is known by the name of its driver', () => {
    for (const name of [SWIFTSHADER, 'llvmpipe (LLVM 15.0.7, 256 bits)', 'softpipe', 'Apple Software Renderer', 'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Mesa Software Rasterizer']) {
      expect(isSoftwareRenderer(name), name).toBe(true)
    }
    for (const name of [NVIDIA, APPLE, 'ANGLE (Intel, Intel(R) UHD Graphics 630 (0x00003E9B) Direct3D11 vs_5_0 ps_5_0, D3D11)', 'Mesa Intel(R) Xe Graphics (TGL GT2)', 'AMD Radeon Pro 5500M OpenGL Engine', '', null]) {
      expect(isSoftwareRenderer(name), String(name)).toBe(false)
    }
  })

  it('is drawn with one pixel for each point, and any other map as sharp as the screen', () => {
    expect(drawnRatioFor(true, 2)).toBe(1)
    expect(drawnRatioFor(true, 1)).toBe(1)
    expect(drawnRatioFor(false, 2)).toBe(2)
    expect(drawnRatioFor(false, 1.25)).toBe(1.25)
  })
})

describe('the pixel ratio handed to the map', () => {
  it('is none while the map has the screen\'s own and a graphics card draws it', () => {
    expect(ratioToSet(2, false, 2)).toBeNull()
    expect(ratioToSet(1, false, 1)).toBeNull()
  })

  it('is one pixel for each point without a graphics card, handed over once', () => {
    expect(ratioToSet(2, true, 2)).toBe(1)
    expect(ratioToSet(1, true, 2)).toBeNull()
    expect(ratioToSet(1, true, 1)).toBeNull()
  })

  it('is the screen\'s again when a graphics card draws the map again', () => {
    // The map still has the 1 it was handed. It was left with it.
    expect(ratioToSet(1, false, 2)).toBe(2)
  })

  it('is the new screen\'s for a map that was handed the ratio of another screen', () => {
    expect(ratioToSet(2, false, 1)).toBe(1)
    expect(ratioToSet(2, false, 1.5)).toBe(1.5)
  })
})

describe('a change of the screen\'s pixel ratio', () => {
  /** As `matchMedia`, with the questions that were asked and a way to answer the newest one differently. */
  const screen = () => {
    const asked: string[] = []
    const heard: ((() => void) | null)[] = []
    const media = (query: string) => {
      asked.push(query)
      heard.push(null)
      const at = heard.length - 1
      return {
        addEventListener: (_type: 'change', listener: () => void, options: { once: true }) => {
          expect(options.once).toBe(true)
          heard[at] = listener
        },
      }
    }
    /** A listener that asked to hear once is gone after it has heard. */
    const change = (at: number) => {
      const listener = heard[at]
      heard[at] = null
      listener?.()
    }
    return { asked, media, change }
  }

  it('is heard every time, by asking about the new ratio after each change', () => {
    const { asked, media, change } = screen()
    let ratio = 2
    const seen: number[] = []
    onRatioChange(media, () => ratio, () => seen.push(ratio))
    expect(asked).toEqual(['(resolution: 2dppx)'])
    expect(seen).toEqual([])
    // The window goes from the MacBook's own screen to an ordinary monitor, and back.
    ratio = 1
    change(0)
    expect(seen).toEqual([1])
    expect(asked).toEqual(['(resolution: 2dppx)', '(resolution: 1dppx)'])
    ratio = 2
    change(1)
    expect(seen).toEqual([1, 2])
    expect(asked).toHaveLength(3)
    // The first question is not listened to any more.
    change(0)
    expect(seen).toEqual([1, 2])
  })

  it('goes on being heard after a change that could not be handled', () => {
    const { asked, media, change } = screen()
    let ratio = 1
    let calls = 0
    onRatioChange(media, () => ratio, () => {
      calls++
      if (calls === 1) throw new Error('The map could not be resized')
    })
    ratio = 1.25
    expect(() => change(0)).toThrow()
    ratio = 2
    change(1)
    expect(calls).toBe(2)
    expect(asked).toEqual(['(resolution: 1dppx)', '(resolution: 1.25dppx)', '(resolution: 2dppx)'])
  })
})

describe('the name of the driver', () => {
  const gl = (real: string | null, shown: unknown) => ({
    RENDERER: 7937,
    getExtension: (name: string) => (name === 'WEBGL_debug_renderer_info' && real !== null ? { UNMASKED_RENDERER_WEBGL: 37446 } : null),
    getParameter: (what: number) => (what === 37446 ? real : what === 7937 ? shown : null),
  }) as unknown as WebGLRenderingContext

  it('is the real one where the browser tells it, else the one it shows to everybody', () => {
    expect(rendererOf(gl(NVIDIA, 'WebKit WebGL'))).toBe(NVIDIA)
    expect(rendererOf(gl(null, 'WebKit WebGL'))).toBe('WebKit WebGL')
  })

  it('is not known without a context, after the context was lost, or when it is empty', () => {
    expect(rendererOf(null)).toBeNull()
    expect(rendererOf(gl(null, null))).toBeNull()
    expect(rendererOf(gl('  ', 'x'))).toBeNull()
  })
})

describe('what the user is told', () => {
  it('is nothing on a computer that draws as it should', () => {
    expect(systemNotices(mac(), APPLE, 2)).toEqual([])
    expect(systemNotices(mac({ platform: 'win32', arch: 'x64' }), NVIDIA, 1)).toEqual([])
    expect(systemNotices(mac({ arch: 'x64' }), 'AMD Radeon Pro 5500M OpenGL Engine', 2)).toEqual([]) // An Intel Mac with the Intel version.
  })

  it('names the right download when the Intel version runs on an Apple chip', () => {
    const [notice, ...more] = systemNotices(mac({ arch: 'x64', translated: true }), APPLE, 2)
    expect(notice).toMatch(/Intel version/)
    expect(notice).toMatch(/Apple chip/)
    expect(notice).toMatch(/Mac-arm64\.dmg/)
    expect(more).toEqual([])
  })

  it('does not speak of a Mac download on Windows, where there is no other version', () => {
    expect(systemNotices(pc({ translated: true }), NVIDIA, 1)).toEqual([])
  })

  it('says so when the map is drawn without the graphics card, and that it is less sharp only where it is', () => {
    const [sharp] = systemNotices(mac(), SWIFTSHADER, 1)
    const [dense] = systemNotices(mac(), SWIFTSHADER, 2)
    expect(sharp).toMatch(/without its graphics card/)
    expect(sharp).not.toMatch(/less sharp/)
    expect(dense).toMatch(/less sharp/)
    expect(systemNotices(mac({ arch: 'x64', translated: true }), SWIFTSHADER, 2)).toHaveLength(2)
  })

  it('does not send a Mac user to look for a graphics driver, which only comes with macOS', () => {
    for (const ratio of [1, 2]) {
      const [onMac] = systemNotices(mac(), 'Apple Software Renderer', ratio)
      expect(onMac).toMatch(/Restarting the Mac or updating macOS may help\.$/)
      expect(onMac).not.toMatch(/driver|\bPC\b/)
      for (const platform of ['win32', 'linux']) {
        const [elsewhere] = systemNotices(pc({ platform }), SWIFTSHADER, ratio)
        expect(elsewhere).toMatch(/Restarting the computer or updating its graphics driver may help\.$/)
        expect(elsewhere).not.toMatch(/Mac/)
      }
    }
  })
})

describe('the line for bug reports', () => {
  const parts = (line: string) => line.split(' · ')

  it('names the build and the computer, what draws, the screen, the map, the power and the speed, in that order', () => {
    const speed = { framesPerSecond: 58.7, pictures: 212, seconds: 3.66, longFrames: { frames: 0, workMs: 0, longestMs: 0 } }
    expect(parts(bugReport(mac({ arch: 'x64', translated: true, chip: 'VirtualApple @ 2.50GHz processor' }), drawing({ speed })))).toEqual([
      'Hookline 0.1.0',
      'darwin 26.1.0 x64, translated for an ARM chip, VirtualApple @ 2.50GHz processor',
      `graphics: ${APPLE}`,
      'Chromium: webgl, compositing, raster, 2D canvas enabled; graphite enabled_on; graphics process crashed 0 times',
      'screen: scale 2, 120 Hz',
      'map: 1 map of 3024 x 1706 pixels, at pixel ratio 2',
      'power: not on battery, heat nominal',
      'map speed: 59 frames a second while the map last moved (212 pictures in 3.7 seconds, no frame of the page of 50 ms or more)',
    ])
  })

  it('says what is not known instead of leaving it out or making it up', () => {
    const line = bugReport(null, drawing({ renderer: null, screenRatio: 1.25, drawnRatio: 1.25, canvas: { width: 1800, height: 1000 } }))
    expect(line).toBe('Hookline, version not known · graphics: not named · map: 1 map of 1800 x 1000 pixels, at pixel ratio 1.25 · map speed: not measured yet (move the map, then open this again)')
    const bare = parts(bugReport(mac({ chip: null, gpu: null, screen: null }), drawing()))
    expect(bare[1]).toBe('darwin 26.1.0 arm64, chip not named')
    expect(bare[3]).toBe('Chromium: graphics status not known; graphics process crashed 0 times')
    expect(bare.some((part) => part.startsWith('screen:'))).toBe(false)
  })

  it('tells a hot Mac on battery from a cool one, and says nothing of heat where the system does not tell', () => {
    expect(bugReport(mac({ heat: 'serious', onBattery: true }), drawing())).toContain(' · power: on battery, heat serious · ')
    expect(bugReport(pc(), drawing({ renderer: NVIDIA }))).toContain(' · power: not on battery · ')
    expect(bugReport(pc({ onBattery: null }), drawing({ renderer: NVIDIA }))).toContain(' · power: battery not known · ')
    expect(bugReport(pc(), drawing({ renderer: NVIDIA }))).toContain(' · win32 10.0.26100 x64, Intel(R) Core(TM) i7-9700K CPU @ 3.60GHz · ')
  })

  it('gives Chromium\'s own word for each part of drawing, and how often its graphics process has crashed', () => {
    const gpu = { webgl: 'enabled', compositing: 'disabled_software', raster: 'disabled_software', canvas2d: 'unavailable_off', graphite: 'not known' }
    expect(bugReport(mac({ gpu, gpuCrashes: 1 }), drawing())).toContain(' · Chromium: webgl enabled; compositing, raster disabled_software; 2D canvas unavailable_off; graphite not known; graphics process crashed 1 time · ')
    expect(bugReport(mac({ gpuCrashes: 7 }), drawing())).toContain('graphics process crashed 7 times')
  })

  it('leaves out the rate of a screen that does not give one', () => {
    expect(bugReport(pc({ platform: 'linux', screen: { scale: 1.5, refreshHz: 0 } }), drawing())).toContain(' · screen: scale 1.5 · ')
    expect(bugReport(mac({ screen: { scale: 2, refreshHz: 59.94 } }), drawing())).toContain(' · screen: scale 2, 59.94 Hz · ')
  })

  it('gives the size of one map and how many there are', () => {
    expect(bugReport(mac(), drawing({ canvas: { width: 1511, height: 852 }, maps: 4 }))).toContain(' · map: 4 maps of 1511 x 852 pixels each, at pixel ratio 2 · ')
  })

  it('says when the map is drawn with fewer pixels than the screen has', () => {
    const soft = bugReport(mac(), drawing({ renderer: SWIFTSHADER, drawnRatio: 1, canvas: { width: 1512, height: 853 } }))
    expect(soft).toContain('(no graphics card in use)')
    expect(soft).toContain(' · map: 1 map of 1512 x 853 pixels, drawn at 1 of pixel ratio 2 · ')
    // A 5K screen: the map stops at 4096 pixels across.
    const wide = bugReport(mac(), drawing({ drawnRatio: drawnRatioOf(4096, 2560, 2), canvas: { width: 4096, height: 2190 } }))
    expect(wide).toContain(' · map: 1 map of 4096 x 2190 pixels, drawn at 1.6 of pixel ratio 2 · ')
  })

  it('shows a slow map to a tenth of a frame', () => {
    const line = bugReport(mac(), drawing({ speed: { framesPerSecond: 1.04, pictures: 5, seconds: 4.8, longFrames: null } }))
    expect(line).toMatch(/ · map speed: 1\.0 frames a second while the map last moved \(5 pictures in 4\.8 seconds\)$/)
  })

  it('still says how few pictures came when no two came in a row', () => {
    const few = bugReport(mac(), drawing({ speed: { framesPerSecond: null, pictures: 3, seconds: 4.2, longFrames: { frames: 1, workMs: 2, longestMs: 2 } } }))
    expect(few).toMatch(/ · map speed: 3 pictures in 4\.2 seconds of moving, no two in a row, page drew and ran scripts for 2\.0 ms in its 1 frame of 50 ms or more$/)
    const one = bugReport(mac(), drawing({ speed: { framesPerSecond: null, pictures: 1, seconds: 12.4, longFrames: null } }))
    expect(one).toMatch(/ · map speed: 1 picture in 12 seconds of moving, no two in a row$/)
  })

  it('tells a slow map whose page was at work from one whose page was waiting', () => {
    const slow = { framesPerSecond: 1.04, pictures: 5, seconds: 4.8 }
    const working = bugReport(mac(), drawing({ speed: { ...slow, longFrames: { frames: 5, workMs: 912.4, longestMs: 1003 } } }))
    expect(working).toMatch(/\(5 pictures in 4\.8 seconds, page drew and ran scripts for 912 ms on average and 1003 ms at most in its 5 frames of 50 ms or more\)$/)
    const waiting = bugReport(mac(), drawing({ speed: { ...slow, longFrames: { frames: 5, workMs: 6.24, longestMs: 9.5 } } }))
    expect(waiting).toMatch(/\(5 pictures in 4\.8 seconds, page drew and ran scripts for 6\.2 ms on average and 9\.5 ms at most in its 5 frames of 50 ms or more\)$/)
    // The page's frames were all short, and still the map came once a second.
    const short = bugReport(mac(), drawing({ speed: { ...slow, longFrames: { frames: 0, workMs: 0, longestMs: 0 } } }))
    expect(short).toMatch(/\(5 pictures in 4\.8 seconds, no frame of the page of 50 ms or more\)$/)
    // The word "busy" claimed more than was measured.
    for (const line of [working, waiting, short]) expect(line).not.toContain('busy')
  })
})

describe('the page\'s own work in a long frame', () => {
  it('is not the wait before the frame reached the page', () => {
    // A short task asks for a picture at 1000. The graphics are behind: the page is told to draw at 1900, and is done by 1908.
    const waited = { startTime: 1000, duration: 908, renderStart: 1900, scripts: [{ startTime: 1901, duration: 6, pauseDuration: 0 }] }
    expect(longFrameWork(waited)).toBe(8)
  })

  it('is the whole of the drawing when the page draws for that long', () => {
    // The map is drawn in a callback for the frame, which is a script inside the drawing and is not counted twice.
    const drawing = { startTime: 1000, duration: 905, renderStart: 1005, scripts: [{ startTime: 1006, duration: 890, pauseDuration: 0 }] }
    expect(longFrameWork(drawing)).toBe(900)
  })

  it('counts the scripts that ran before the drawing, less the time they stood still', () => {
    const scripts = [{ startTime: 1000, duration: 300, pauseDuration: 0 }, { startTime: 1400, duration: 120, pauseDuration: 100 }, { startTime: 1702, duration: 20 }]
    expect(longFrameWork({ startTime: 1000, duration: 730, renderStart: 1700, scripts })).toBe(30 + 300 + 20)
  })

  it('is the scripts alone in a frame in which nothing was drawn, and nothing when none is told', () => {
    expect(longFrameWork({ startTime: 1000, duration: 80, renderStart: 0, scripts: [{ startTime: 1001, duration: 78, pauseDuration: 0 }] })).toBe(78)
    expect(longFrameWork({ startTime: 1000, duration: 80, renderStart: 0 })).toBe(0)
  })

  it('is never more than the frame itself', () => {
    const scripts = [{ startTime: 1000, duration: 60, pauseDuration: 0 }, { startTime: 1010, duration: 45, pauseDuration: 0 }]
    expect(longFrameWork({ startTime: 1000, duration: 70, renderStart: 1065, scripts })).toBe(70)
  })
})

describe('what Chromium says of its graphics', () => {
  it('is kept for the parts a map needs, in its own words', () => {
    // As Electron 45 tells it on a Windows computer with a graphics card: it names no `webgl2`.
    const told = {
      '2d_canvas': 'enabled', direct_rendering_display_compositor: 'disabled_off_ok', gpu_compositing: 'enabled', multiple_raster_threads: 'enabled_on', opengl: 'enabled_on',
      rasterization: 'enabled', raw_draw: 'disabled_off_ok', skia_graphite: 'disabled_off', trees_in_viz: 'disabled_off', video_decode: 'enabled', video_encode: 'enabled',
      webgl: 'enabled', webgpu: 'enabled', webnn: 'disabled_off',
    }
    expect(graphicsStatus(told)).toEqual({ webgl: 'enabled', compositing: 'enabled', raster: 'enabled', canvas2d: 'enabled', graphite: 'disabled_off' })
  })

  it('goes by `webgl2` where an older Chromium still names it, because that is what the map needs', () => {
    expect(graphicsStatus({ webgl: 'enabled', webgl2: 'unavailable_off', rasterization: 'disabled_software' })).toMatchObject({ webgl: 'unavailable_off', raster: 'disabled_software' })
  })

  it('says which part is not known, and is nothing when Chromium tells none of them', () => {
    expect(graphicsStatus({ webgl: 'enabled', gpu_compositing: 7 })).toEqual({ webgl: 'enabled', compositing: 'not known', raster: 'not known', canvas2d: 'not known', graphite: 'not known' })
    for (const nothing of [{}, null, undefined, 'enabled', { webgl: '' }]) expect(graphicsStatus(nothing)).toBeNull()
  })
})

describe('the pixel ratio a map is really drawn with', () => {
  it('is the screen\'s when the canvas has the screen\'s pixels, give or take the rounding', () => {
    expect(drawnRatioOf(3024, 1512, 2)).toBe(2)
    expect(drawnRatioOf(1796, 1437, 1.25)).toBe(1.25) // 1796.25 pixels, rounded.
    expect(drawnRatioOf(376, 301, 1.25)).toBe(1.25)
  })

  it('is lower when the map stops at its largest canvas or draws without a graphics card', () => {
    expect(drawnRatioOf(4096, 2560, 2)).toBeCloseTo(1.6, 6) // A 5K screen.
    expect(drawnRatioOf(4096, 2240, 2)).toBeCloseTo(1.83, 2) // A 24-inch iMac.
    expect(drawnRatioOf(4096, 4200, 1)).toBeCloseTo(0.975, 3)
    expect(drawnRatioOf(1512, 1512, 2)).toBe(1)
  })

  it('is what the line for bug reports gives for each Mac screen that is wider than the largest canvas', () => {
    // Raising the limit makes these screens sharp, and makes each frame up to 56% more work there. Measure on a Mac first.
    expect(MAP_CANVAS_LIMIT).toBe(4096)
    const line = (points: number) => bugReport(mac(), drawing({ drawnRatio: drawnRatioOf(MAP_CANVAS_LIMIT, points, 2), canvas: { width: MAP_CANVAS_LIMIT, height: 2000 } }))
    expect(line(2560)).toContain('drawn at 1.6 of pixel ratio 2') // A Studio Display, a 27-inch iMac.
    expect(line(2240)).toContain('drawn at 1.83 of pixel ratio 2') // A 24-inch iMac.
    expect(line(2056)).toContain('drawn at 1.99 of pixel ratio 2') // A 16-inch MacBook Pro set to More Space.
    // The MacBooks' own screens at their usual setting stay under it.
    expect(bugReport(mac(), drawing({ drawnRatio: drawnRatioOf(3456, 1728, 2), canvas: { width: 3456, height: 1976 } }))).toContain('1 map of 3456 x 1976 pixels, at pixel ratio 2')
  })

  it('is taken as the screen\'s while the map has no size', () => {
    expect(drawnRatioOf(0, 0, 2)).toBe(2)
  })
})

describe('FrameMeter', () => {
  it('knows nothing before two frames have come one after the other', () => {
    const meter = new FrameMeter()
    expect(meter.rate()).toBeNull()
    expect(meter.speed(0)).toBeNull()
    meter.frame(1000)
    expect(meter.rate()).toBeNull()
  })

  it('counts the pictures of a move in which no two came in a row, and how long it took', () => {
    const meter = new FrameMeter()
    meter.start(1000)
    // The map hears of the pointer once a second, and the screen turns in between.
    for (const ms of [1400, 2400, 3400]) {
      meter.frame(ms)
      meter.pause()
    }
    expect(meter.speed(4000)).toEqual({ framesPerSecond: null, pictures: 3, seconds: 3, longFrames: null }) // Still moving.
    meter.stop(5000)
    expect(meter.speed(60_000)).toEqual({ framesPerSecond: null, pictures: 3, seconds: 4, longFrames: null })
  })

  it('speaks of the last move, not of one before it', () => {
    const meter = new FrameMeter()
    meter.start(0)
    for (let ms = 0; ms <= 1000; ms += 20) meter.frame(ms) // A quick move.
    meter.stop(1000)
    expect(meter.rate()).toBeCloseTo(50, 6)
    meter.start(10_000)
    for (const ms of [10_500, 11_500]) {
      meter.frame(ms)
      meter.pause()
    }
    meter.stop(12_000)
    expect(meter.rate()).toBeNull()
    expect(meter.speed(12_000)).toMatchObject({ pictures: 2, seconds: 2 })
  })

  it('keeps what it knows through a move in which nothing was drawn, as when the window is resized', () => {
    const meter = new FrameMeter()
    meter.start(0)
    for (let ms = 0; ms <= 1000; ms += 20) meter.frame(ms)
    meter.stop(1000)
    meter.start(5000)
    meter.stop(5000)
    expect(meter.rate()).toBeCloseTo(50, 6)
    expect(meter.speed(9000)).toMatchObject({ pictures: 51, seconds: 1 })
  })

  it('gives the page\'s own work in the long frames of the move: how many, the average and the longest', () => {
    const meter = new FrameMeter(5000, true)
    meter.start(0)
    for (const ms of [1000, 2000, 3000]) meter.frame(ms)
    meter.longFrame(40, 960, 900)
    meter.longFrame(1010, 990, 700)
    meter.stop(3000)
    expect(meter.speed(3000)).toEqual({ framesPerSecond: 1, pictures: 3, seconds: 3, longFrames: { frames: 2, workMs: 800, longestMs: 900 } })
  })

  it('says that the page had no long frame only where the browser tells of them', () => {
    const [told, untold] = [new FrameMeter(5000, true), new FrameMeter()]
    for (const meter of [told, untold]) {
      meter.start(0)
      meter.frame(16)
      meter.frame(32)
      meter.stop(40)
    }
    expect(told.speed(40)!.longFrames).toEqual({ frames: 0, workMs: 0, longestMs: 0 })
    expect(untold.speed(40)!.longFrames).toBeNull()
  })

  it('counts a long frame for the move it fell into, also when it is heard of after the move or during the next', () => {
    const meter = new FrameMeter(5000, true)
    meter.longFrame(100, 300, 290) // Before any move: nothing to count it for.
    meter.start(1000)
    meter.frame(1500)
    meter.stop(2000)
    meter.longFrame(990, 510, 20) // It began just before the move and ended in it.
    meter.longFrame(1990, 200, 150) // The last frame of the move.
    meter.longFrame(2001, 400, 390) // After the move: the page was at work on something else.
    expect(meter.speed(3000)!.longFrames).toEqual({ frames: 2, workMs: 85, longestMs: 150 })
    // A move in which nothing is drawn, as when the window is resized, takes none of them away.
    meter.start(5000)
    meter.longFrame(1200, 100, 90)
    meter.longFrame(5010, 100, 95)
    expect(meter.speed(5200)!.longFrames).toEqual({ frames: 3, workMs: 260 / 3, longestMs: 150 })
    // The next move with a picture starts anew, and gets the long frame that fell into it before its first picture.
    meter.frame(5300)
    expect(meter.speed(5300)!.longFrames).toEqual({ frames: 1, workMs: 95, longestMs: 95 })
  })

  it('takes a frame that comes after a move has ended as the first of another', () => {
    const meter = new FrameMeter()
    meter.start(0)
    meter.frame(100)
    meter.stop(200)
    meter.frame(5000)
    meter.frame(5100)
    expect(meter.speed(5100)).toEqual({ framesPerSecond: 10, pictures: 2, seconds: 0.1, longFrames: null })
  })

  it('gives the frames a second of a steady map', () => {
    const meter = new FrameMeter()
    for (let i = 0; i <= 60; i++) meter.frame(1000 + (i * 1000) / 60)
    expect(meter.rate()).toBeCloseTo(60, 6)
  })

  it('shows a map that takes a second for each frame as what it is', () => {
    const meter = new FrameMeter()
    for (let i = 0; i < 8; i++) meter.frame(i * 1000)
    expect(meter.rate()).toBeCloseTo(1, 6)
  })

  it('does not take a pause for a slow frame', () => {
    const meter = new FrameMeter()
    for (const ms of [0, 20, 40]) meter.frame(ms)
    meter.pause() // The finger rested for three seconds.
    for (const ms of [3040, 3060, 3080]) meter.frame(ms)
    expect(meter.rate()).toBeCloseTo(50, 6)
  })

  it('goes by the last five seconds that were measured', () => {
    const meter = new FrameMeter()
    for (let ms = 0; ms <= 3000; ms += 1000) meter.frame(ms) // Slow at first.
    for (let ms = 3020; ms <= 9000; ms += 20) meter.frame(ms)
    expect(meter.rate()).toBeCloseTo(50, 6)
    // A frame that took longer than that is still the newest thing known.
    meter.frame(17_000)
    expect(meter.rate()).toBeCloseTo(1000 / 8000, 6)
  })

  it('ignores a clock that does not move', () => {
    const meter = new FrameMeter()
    meter.frame(100)
    meter.frame(100)
    expect(meter.rate()).toBeNull()
  })
})
