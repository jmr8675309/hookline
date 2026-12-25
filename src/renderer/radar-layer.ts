import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapView } from 'maplibre-gl'
import { buildLookup, PALETTES, type Palette } from '../core/colors'
import { groundRangeKm } from '../core/geometry'
import { AZIMUTH_BINS, buildAzimuthIndex } from '../core/sweep-texture'
import type { Grid, MomentSweep, Product } from '../core/types'
import type { Site } from '../shared/api'
import { compile, type Program } from './shaders'

/** What one map shows. */
export type Shown = { site: Site; sweep: MomentSweep } | { grid: Grid }

interface Graphics {
  sweep: Program
  grid: Program
  copy: Program
  vao: WebGLVertexArrayObject
  /** The base map below the radar, and what lies over it. For several maps only. */
  under: WebGLTexture
  over: WebGLTexture
  /** The size those two were made for. They are made anew only when the map changes size. */
  width: number
  height: number
  /** One set for each picture on screen, also when several maps show it. */
  held: Map<MomentSweep | Grid, WebGLTexture[]>
}

const TOP = 'radar-panes'
/** Enough for the products on screen. A table for velocity has 45,000 colors, so it is kept between scans. */
const MOST_TABLES = 16

const pictureOf = (shown: Shown): MomentSweep | Grid => ('grid' in shown ? shown.grid : shown.sweep)
const productOf = (picture: MomentSweep | Grid): Product => ('moment' in picture ? picture.moment : picture.product)

function texture(gl: WebGL2RenderingContext): WebGLTexture {
  const t = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, t)
  for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST)
  for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE)
  return t
}

/**
 * Draws radar pictures on the map, every gate and cell at its true position, with no
 * smoothing. One map lies directly under the roads and names.
 *
 * Several maps share one MapLibre map, which is as large as one of them and draws
 * once per frame. This layer keeps what is drawn below it and starts again on an
 * empty canvas, so that the roads and names end up apart. The layer on top then puts
 * each map together (below, radar, above) and copies it to a canvas of its own.
 */
export class RadarLayer implements CustomLayerInterface {
  readonly id = 'radar'
  readonly type = 'custom' as const
  readonly renderingMode = '2d' as const
  private map: MapView | null = null
  private graphics: Graphics | null = null
  private shown: (Shown | null)[] = []
  /** Where several maps are shown. Empty for one, which is drawn straight on the map. */
  private canvases: HTMLCanvasElement[] = []
  /** What lies under the radar has been kept in this frame. */
  private apart = false
  private readonly tables = new Map<string, { palette: Palette; table: Uint8Array }>()
  /** The palette that each picture on the graphics card was colored with, and the highest code that each one holds. */
  private readonly colored = new WeakMap<MomentSweep | Grid, Palette>()
  private readonly tops = new WeakMap<MomentSweep | Grid, number>()
  private paletteOf: (product: Product) => Palette = (product) => PALETTES[product]
  private opacity = 1
  /** The pictures on the graphics card still have the colors from before. */
  private recolor = false

  private readonly top: CustomLayerInterface = {
    id: TOP, type: 'custom', renderingMode: '2d', render: (gl, input) => this.compose(gl as WebGL2RenderingContext, input),
  }

  show(pane: number, shown: Shown | null): void {
    this.shown[pane] = shown
    this.map?.triggerRepaint()
  }

  clear(): void {
    this.shown = []
    this.map?.triggerRepaint()
  }

  /**
   * Other colors for the same pictures, and how solid they are, from 0 to 1. The data itself
   * is not touched. Only pictures whose palette is another one than before are colored anew,
   * so a palette has to stay the same object for as long as it is not changed.
   */
  setColors(paletteOf: (product: Product) => Palette, opacity: number): void {
    this.paletteOf = paletteOf
    this.opacity = opacity
    this.recolor = true
    this.map?.triggerRepaint()
  }

  split(canvases: HTMLCanvasElement[]): void {
    this.canvases = canvases
    this.shown.length = Math.min(this.shown.length, Math.max(1, canvases.length))
    this.map?.triggerRepaint()
  }

  /** Under roads, borders and labels, so places stay readable through a storm. Safe to call at any time. */
  addTo(map: MapView): void {
    const layers = map.getStyle()?.layers
    if (!layers) return // Being rebuilt. This runs again when that is done.
    if (!map.getLayer(this.id)) {
      const above = layers.find((l) => l.id === 'highway_path') ?? layers.find((l) => l.type === 'symbol' || l.id.startsWith('radar'))
      map.addLayer(this, above?.id)
    }
    if (!map.getLayer(TOP)) map.addLayer(this.top)
    else if (map.getLayersOrder().at(-1) !== TOP) map.moveLayer(TOP) // Other layers may have been added since.
  }

  onAdd(map: MapView, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext
    this.map = map
    const vao = gl.createVertexArray()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    const program = (name: 'sweep' | 'grid' | 'copy') => compile(gl, name)
    this.graphics = { sweep: program('sweep'), grid: program('grid'), copy: program('copy'), vao, under: texture(gl), over: texture(gl), width: 0, height: 0, held: new Map() }
    this.apart = false
  }

  onRemove(_map: MapView, context: WebGLRenderingContext | WebGL2RenderingContext): void {
    const gl = context as WebGL2RenderingContext
    if (this.graphics) {
      const { sweep, grid, copy, vao, under, over, held } = this.graphics
      for (const { program } of [sweep, grid, copy]) gl.deleteProgram(program)
      gl.deleteVertexArray(vao)
      for (const t of [under, over, ...[...held.values()].flat()]) gl.deleteTexture(t)
    }
    this.graphics = null
    this.map = null
  }

  render(context: WebGLRenderingContext | WebGL2RenderingContext, input: CustomRenderMethodInput): void {
    const gl = context as WebGL2RenderingContext
    if (!this.graphics) return
    this.upload(gl, this.graphics)
    if (this.canvases.length === 0) {
      this.draw(gl, this.graphics, this.shown[0], input)
      return
    }
    this.keep(gl, this.graphics, this.graphics.under)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    this.apart = true
  }

  /** Puts the maps together, one after the other, on the canvas that MapLibre has just finished. */
  private compose(gl: WebGL2RenderingContext, input: CustomRenderMethodInput): void {
    const { graphics, apart } = this
    this.apart = false
    if (!graphics || this.canvases.length === 0) return
    this.keep(gl, graphics, graphics.over)
    this.canvases.forEach((canvas, pane) => {
      gl.disable(gl.BLEND)
      this.put(gl, graphics, apart ? graphics.under : graphics.over)
      if (apart) {
        this.draw(gl, graphics, this.shown[pane], input)
        this.blend(gl)
        this.put(gl, graphics, graphics.over)
      }
      const { drawingBufferWidth: width, drawingBufferHeight: height } = gl
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
      canvas.getContext('2d', { alpha: false })!.drawImage(gl.canvas, 0, 0)
    })
  }

  /** Copies what has been drawn so far, into memory that is already there: no frame has to ask for new memory. */
  private keep(gl: WebGL2RenderingContext, graphics: Graphics, into: WebGLTexture): void {
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl
    gl.activeTexture(gl.TEXTURE0)
    if (graphics.width !== width || graphics.height !== height) {
      for (const made of [graphics.under, graphics.over]) {
        gl.bindTexture(gl.TEXTURE_2D, made)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      }
      Object.assign(graphics, { width, height })
    }
    gl.bindTexture(gl.TEXTURE_2D, into)
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 0, 0, width, height)
  }

  /** The colors are already multiplied by how solid they are, as everywhere in MapLibre. */
  private blend(gl: WebGL2RenderingContext): void {
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  private put(gl: WebGL2RenderingContext, { copy, vao }: Graphics, image: WebGLTexture): void {
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(copy.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, image)
    gl.uniform1i(copy.at('u_image'), 0)
    gl.bindVertexArray(vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  /** Sends new pictures to the graphics card, and drops the ones that are no longer on screen. */
  private upload(gl: WebGL2RenderingContext, { held }: Graphics): void {
    const wanted = new Set(this.shown.flatMap((s) => (s ? [pictureOf(s)] : [])))
    const spare: WebGLTexture[][] = []
    for (const [picture, textures] of held) {
      if (wanted.has(picture)) continue
      held.delete(picture)
      spare.push(textures)
    }
    if (this.recolor) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.activeTexture(gl.TEXTURE0)
      for (const [picture, textures] of held) {
        if (this.colored.get(picture) === this.paletteOf(productOf(picture))) continue
        const colors = this.table(picture)
        gl.bindTexture(gl.TEXTURE_2D, textures[1]!)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, colors.length / 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, colors)
      }
      this.recolor = false
    }
    for (const picture of wanted) {
      const size = 'moment' in picture ? [picture.gateCount, picture.azimuthsDeg.length] as const : [picture.cols, picture.rows] as const
      if (held.has(picture) || size[0] === 0 || size[1] === 0) continue
      const textures = spare.pop() ?? [texture(gl), texture(gl), texture(gl)]
      held.set(picture, textures)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, textures[0]!)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, size[0], size[1], 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, picture.raw)
      const colors = this.table(picture)
      gl.bindTexture(gl.TEXTURE_2D, textures[1]!)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, colors.length / 1024, 0, gl.RGBA, gl.UNSIGNED_BYTE, colors)
      if (!('moment' in picture)) continue
      gl.bindTexture(gl.TEXTURE_2D, textures[2]!)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, AZIMUTH_BINS, 1, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, buildAzimuthIndex(picture.azimuthsDeg, picture.azWidthDeg))
    }
    for (const t of spare.flat()) gl.deleteTexture(t)
  }

  /** The color of every code in the picture, in rows of 256. Codes have 16 bits, so that is 256 rows at most. */
  private table(picture: MomentSweep | Grid): Uint8Array {
    let top = this.tops.get(picture)
    if (top === undefined) {
      // A plain loop: over a million codes it is about ten times as fast as for-of.
      const { raw } = picture
      top = 0
      for (let i = 0; i < raw.length; i++) if (raw[i]! > top) top = raw[i]!
      this.tops.set(picture, top)
    }
    const codes = ((top >> 8) + 1) * 256
    const product = productOf(picture)
    const palette = this.paletteOf(product)
    const bit = 'moment' in picture ? (picture.atLeastBit ?? 0) : 0
    const name = `${product}|${picture.scale}|${picture.offset}|${bit}`
    let made = this.tables.get(name)
    this.tables.delete(name) // Put back at the end, as the one used last.
    if (!made || made.palette !== palette || made.table.length < codes * 4) made = { palette, table: buildLookup(palette, picture.scale, picture.offset, codes, bit) }
    this.tables.set(name, made)
    if (this.tables.size > MOST_TABLES) this.tables.delete(this.tables.keys().next().value!)
    this.colored.set(picture, palette)
    return made.table
  }

  private draw(gl: WebGL2RenderingContext, graphics: Graphics, shown: Shown | null | undefined, { defaultProjectionData }: CustomRenderMethodInput): void {
    const textures = shown && graphics.held.get(pictureOf(shown))
    if (!shown || !textures) return
    const isGrid = 'grid' in shown
    const program = isGrid ? graphics.grid : graphics.sweep
    gl.useProgram(program.program)
    if (isGrid) placeGrid(gl, program, shown.grid)
    else placeSweep(gl, program, shown)

    // Move the origin in double precision, so that deep zoom is steady.
    const origin = MercatorCoordinate.fromLngLat(isGrid ? [shown.grid.west, shown.grid.north] : [shown.site.lon, shown.site.lat])
    const m = Float64Array.from(defaultProjectionData.mainMatrix)
    for (let i = 0; i < 4; i++) m[12 + i] = m[i]! * origin.x + m[4 + i]! * origin.y + m[12 + i]!

    for (const [unit, name] of (isGrid ? ['u_raw', 'u_colors'] : ['u_raw', 'u_colors', 'u_beams']).entries()) {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, textures[unit]!)
      gl.uniform1i(program.at(name), unit)
    }
    gl.uniform1f(program.at('u_opacity'), this.opacity)
    this.blend(gl)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(graphics.vao)
    // The map repeats past the date line, so draw in the world on either side too.
    for (const world of [-1, 0, 1]) {
      gl.uniformMatrix4fv(program.at('u_matrix'), false, Float32Array.from(m, (v, i) => (i < 12 ? v : v + world * m[i - 12]!)))
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.bindVertexArray(null)
  }
}

const rad = (deg: number) => (deg * Math.PI) / 180

function placeSweep(gl: WebGL2RenderingContext, program: Program, { site, sweep }: { site: Site; sweep: MomentSweep }): void {
  const siteKm = site.elevM / 1000
  const rangeKm = groundRangeKm(sweep.firstGateKm + sweep.gateCount * sweep.gateKm, sweep.elevationDeg, siteKm)
  // Mercator stretches toward the poles, so size the square by its poleward edge.
  const edgeLat = Math.min(85, Math.abs(site.lat) + rangeKm / 111)
  gl.uniform1f(program.at('u_reach'), rangeKm / (2 * Math.PI * 6371 * Math.cos(rad(edgeLat))))
  gl.uniform2f(program.at('u_site'), rad(site.lat), siteKm)
  gl.uniform1f(program.at('u_site_y'), Math.asinh(Math.tan(rad(site.lat))))
  gl.uniform1f(program.at('u_elevation'), rad(sweep.elevationDeg))
  gl.uniform2f(program.at('u_gates'), sweep.firstGateKm, sweep.gateKm)
}

function placeGrid(gl: WebGL2RenderingContext, program: Program, { north, stepDeg, cols, rows }: Grid): void {
  const y = (lat: number) => MercatorCoordinate.fromLngLat([0, lat]).y
  gl.uniform2f(program.at('u_size'), (cols * stepDeg) / 360, y(north - rows * stepDeg) - y(north))
  gl.uniform1f(program.at('u_north_y'), Math.asinh(Math.tan(rad(north))))
  gl.uniform1f(program.at('u_step'), rad(stepDeg))
}
