import { describe, expect, it } from 'vitest'
import { bugReport, drawnRatioFor, FrameMeter, isSoftwareRenderer, rendererOf, systemNotices, type SystemInfo } from '../src/core/system'

// Names as real drivers give them.
const NVIDIA = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3070 (0x00002484) Direct3D11 vs_5_0 ps_5_0, D3D11)'
const APPLE = 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'
const SWIFTSHADER = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)'
const mac = (more: Partial<SystemInfo> = {}): SystemInfo => ({ version: '0.1.0', platform: 'darwin', arch: 'arm64', translated: false, ...more })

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
    expect(systemNotices({ version: '0.1.0', platform: 'win32', arch: 'x64', translated: true }, NVIDIA, 1)).toEqual([])
  })

  it('says so when the map is drawn without the graphics card, and that it is less sharp only where it is', () => {
    const [sharp] = systemNotices(mac(), SWIFTSHADER, 1)
    const [dense] = systemNotices(mac(), SWIFTSHADER, 2)
    expect(sharp).toMatch(/without its graphics card/)
    expect(sharp).not.toMatch(/less sharp/)
    expect(dense).toMatch(/less sharp/)
    expect(systemNotices(mac({ arch: 'x64', translated: true }), SWIFTSHADER, 2)).toHaveLength(2)
  })
})

describe('the line for bug reports', () => {
  it('names the version, the build, the driver, the pixels and the speed', () => {
    const line = bugReport(mac({ arch: 'x64', translated: true }), { renderer: APPLE, screenRatio: 2, drawnRatio: 2, framesPerSecond: 58.7 })
    expect(line).toBe(`Hookline 0.1.0 · darwin x64, translated for an ARM chip · graphics: ${APPLE} · pixel ratio 2 · map speed: 59 frames a second while the map last moved`)
  })

  it('says what is not known instead of leaving it out or making it up', () => {
    const line = bugReport(null, { renderer: null, screenRatio: 1.25, drawnRatio: 1.25, framesPerSecond: null })
    expect(line).toBe('Hookline, version not known · graphics: not named · pixel ratio 1.25 · map speed: not measured yet (move the map, then open this again)')
  })

  it('shows a slow map to a tenth of a frame, and says when the map is drawn with fewer pixels', () => {
    const line = bugReport(mac(), { renderer: SWIFTSHADER, screenRatio: 2, drawnRatio: 1, framesPerSecond: 1.04 })
    expect(line).toContain('(no graphics card in use)')
    expect(line).toContain('pixel ratio 2, map drawn at 1')
    expect(line).toContain('map speed: 1.0 frames a second')
  })
})

describe('FrameMeter', () => {
  it('knows nothing before two frames have come one after the other', () => {
    const meter = new FrameMeter()
    expect(meter.rate()).toBeNull()
    meter.frame(1000)
    expect(meter.rate()).toBeNull()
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
