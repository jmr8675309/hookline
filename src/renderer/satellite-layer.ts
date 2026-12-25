import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapView } from 'maplibre-gl'
import type { Palette } from '../core/colors'
import type { SatelliteBand, SatelliteImage } from '../core/satellite'
import { buildColors, COLOR_STEPS, SATELLITE_PALETTES, valueRange } from '../core/satellite-colors'

const VERTEX = `#version 300 es
precision highp float;
in vec2 a_corner;
uniform mat4 u_matrix;
uniform float u_reach;
out vec2 v_offset;
void main() {
  v_offset = a_corner * u_reach;
  gl_Position = u_matrix * vec4(v_offset, 0.0, 1.0);
}`

/** From a place on the map to latitude and longitude, to the satellite's scan angles, to the picture. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
const float PI = 3.141592653589793;
in vec2 v_offset;
uniform vec2 u_center;   // middle of the screen: radians east of the satellite, and latitude as mercator draws it
uniform vec2 u_earth;    // distance to the satellite from the earth's center, polar radius, both in equatorial radii
uniform vec4 u_grid;     // first cell center x, y, then the step, in radians
uniform vec2 u_code;     // scale, offset
uniform vec2 u_values;   // lowest value of the palette, and its length
uniform float u_opacity;
uniform usampler2D u_raw;
uniform sampler2D u_colors;
out vec4 color;

// GPUs only approximate asin, atan and sin, see radar-layer.ts. These series are good to
// 0.00000003 radians: the scan angles stay under 0.16, half a longitude under 0.8.
float halfSin(float x) { float q = x * x; return x * (1.0 - q / 6.0 * (1.0 - q / 20.0 * (1.0 - q / 42.0 * (1.0 - q / 72.0)))); }
float halfCos(float x) { float q = x * x; return 1.0 - q / 2.0 * (1.0 - q / 12.0 * (1.0 - q / 30.0 * (1.0 - q / 56.0))); }
float smallAsin(float x) { float q = x * x; return x * (1.0 + q * (1.0 / 6.0 + q * (3.0 / 40.0 + q * 15.0 / 336.0))); }
float smallAtan(float x) { float q = x * x; return x * (1.0 - q * (1.0 / 3.0 - q * (1.0 / 5.0 - q * (1.0 / 7.0 - q / 9.0)))); }

uint cell(ivec2 at, ivec2 size) {
  return any(lessThan(at, ivec2(0))) || any(greaterThanEqual(at, size)) ? 0u : texelFetch(u_raw, at, 0).r;
}

// Mercator: Snyder, Map Projections: A Working Manual, USGS Professional Paper 1395 (1987),
// chapter 7. Scan angles: GOES-R Product Definition and Users' Guide, 416-R-PUG-GRB-0348
// Vol. 4 Rev. 1.2 (2018), section 7.1.2.8.2, as in core/fixed-grid.ts.
void main() {
  float east = u_center.x + v_offset.x * 2.0 * PI;
  east -= 2.0 * PI * floor(east / (2.0 * PI) + 0.5);
  float s = halfSin(east / 2.0);
  float c = halfCos(east / 2.0);
  // Web mercator writes tan(latitude) as sinh, so the geocentric latitude needs no angle.
  float up = u_center.y - v_offset.y * 2.0 * PI;
  float squash = u_earth.y * u_earth.y;
  float tanLat = squash * sinh(up);
  float cosLat = inversesqrt(1.0 + tanLat * tanLat);
  float r = u_earth.y / sqrt(1.0 - (1.0 - squash) * cosLat * cosLat);
  float toward = r * cosLat * (1.0 - 2.0 * s * s);
  vec3 look = vec3(u_earth.x - toward, r * cosLat * 2.0 * s * c, r * cosLat * tanLat);
  vec2 angles = vec2(smallAsin(look.y / length(look)), smallAtan(look.z / look.x));

  vec2 at = (angles - u_grid.xy) / u_grid.zw;
  vec2 right = dFdx(at);
  vec2 down = dFdy(at);
  if (abs(east) > PI / 2.0 || u_earth.x * toward <= 1.0) discard; // Behind the edge of the earth.

  // Blended by value, not by color, and only between cells that hold something.
  ivec2 size = textureSize(u_raw, 0);
  float sum = 0.0;
  float weights = 0.0;
  if (max(length(right), length(down)) > 1.5) {
    // Zoomed out, a pixel covers many cells. Their mean, where picking one of them would flicker.
    for (int i = 0; i < 16; i++) {
      vec2 off = (vec2(i & 3, i >> 2) - 1.5) / 4.0;
      uint code = cell(ivec2(floor(at + off.x * right + off.y * down + 0.5)), size);
      sum += float(code);
      weights += code == 0u ? 0.0 : 1.0;
    }
  } else if (cell(ivec2(floor(at + 0.5)), size) != 0u) { // A missing cell stays empty.
    ivec2 first = ivec2(floor(at));
    vec2 part = at - floor(at);
    for (int i = 0; i < 4; i++) {
      ivec2 step = ivec2(i & 1, i >> 1);
      uint code = cell(first + step, size);
      vec2 near = mix(1.0 - part, part, vec2(step));
      float weight = code == 0u ? 0.0 : near.x * near.y;
      sum += weight * float(code);
      weights += weight;
    }
  }
  if (weights == 0.0) discard;
  float value = (sum / weights - u_code.y) / u_code.x;
  float share = clamp((value - u_values.x) / u_values.y, 0.0, 1.0);
  // Not multiplied yet: a color of the palette may let the map show through.
  vec4 shade = texelFetch(u_colors, ivec2(int(share * float(${COLOR_STEPS - 1}) + 0.5), 0), 0);
  color = vec4(shade.rgb * shade.a, shade.a) * u_opacity;
}`

const UNIFORMS = ['u_matrix', 'u_reach', 'u_center', 'u_earth', 'u_grid', 'u_code', 'u_values', 'u_opacity', 'u_raw', 'u_colors'] as const

interface Graphics {
  program: WebGLProgram
  vao: WebGLVertexArrayObject
  corners: WebGLBuffer
  uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>
  textures: [raw: WebGLTexture, colors: WebGLTexture]
}

function compile(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`Satellite shader: ${gl.getShaderInfoLog(shader)}`)
    }
    gl.deleteShader(shader) // It goes away together with the program.
  }
  gl.bindAttribLocation(program, 0, 'a_corner')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Satellite shader: ${gl.getProgramInfoLog(program)}`)
  }
  return program
}

/** Draws one satellite picture beneath the radar. Every map needs a layer of its own. */
export class SatelliteLayer implements CustomLayerInterface {
  readonly id = 'radar-satellite'
  readonly type = 'custom' as const
  readonly renderingMode = '2d' as const
  private map: MapView | null = null
  private graphics: Graphics | null = null
  private image: SatelliteImage | null = null
  private opacity = 1
  private stale = false
  private paletteOf: (band: SatelliteBand) => Palette = (band) => SATELLITE_PALETTES[band]
  /** The palette that the colors on the graphics card were made from. */
  private colored: Palette | null = null

  /** Other colors for the same picture. The picture itself is not sent again. */
  setColors(paletteOf: (band: SatelliteBand) => Palette): void {
    this.paletteOf = paletteOf
    this.map?.triggerRepaint()
  }

  show(image: SatelliteImage): void {
    if (image.view.sweep !== 'x') throw new Error(`Cannot place a picture with sweep ${image.view.sweep}`)
    this.image = image
    this.stale = true
    this.map?.triggerRepaint()
  }

  clear(): void {
    this.image = null
    this.map?.triggerRepaint()
  }

  /** From 0 to 1. */
  setOpacity(opacity: number): void {
    this.opacity = opacity
    this.map?.triggerRepaint()
  }

  onAdd(map: MapView, gl: WebGL2RenderingContext): void {
    this.map = map
    const program = compile(gl)
    const vao = gl.createVertexArray()
    const corners = gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, corners)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)
    const uniforms = Object.fromEntries(UNIFORMS.map((u) => [u, gl.getUniformLocation(program, u)])) as Graphics['uniforms']
    const texture = () => {
      const t = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, t)
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST)
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE)
      return t
    }
    this.graphics = { program, vao, corners, uniforms, textures: [texture(), texture()] }
    this.stale = true
  }

  onRemove(_map: MapView, gl: WebGL2RenderingContext): void {
    if (this.graphics) {
      gl.deleteProgram(this.graphics.program)
      gl.deleteVertexArray(this.graphics.vao)
      gl.deleteBuffer(this.graphics.corners)
      this.graphics.textures.forEach((t) => gl.deleteTexture(t))
    }
    this.graphics = null
    this.map = null
  }

  private upload(gl: WebGL2RenderingContext, { textures }: Graphics, { cols, rows, raw, band }: SatelliteImage): void {
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    if (this.stale) {
      gl.bindTexture(gl.TEXTURE_2D, textures[0])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, cols, rows, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, raw)
    }
    const palette = this.paletteOf(band)
    if (this.stale || this.colored !== palette) {
      gl.bindTexture(gl.TEXTURE_2D, textures[1])
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, COLOR_STEPS, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, buildColors(band, palette))
      this.colored = palette
    }
    this.stale = false
  }

  render(gl: WebGL2RenderingContext, { defaultProjectionData }: CustomRenderMethodInput): void {
    const { map, graphics, image } = this
    if (!map || !graphics || !image || image.cols === 0 || image.rows === 0) return
    gl.activeTexture(gl.TEXTURE0)
    if (this.stale || this.colored !== this.paletteOf(image.band)) this.upload(gl, graphics, image)

    // Move the origin to the middle of the screen in double precision, so that deep zoom is steady.
    const { lng, lat } = map.getCenter()
    const origin = MercatorCoordinate.fromLngLat([lng, lat])
    const m = Float64Array.from(defaultProjectionData.mainMatrix)
    for (let i = 0; i < 4; i++) m[12 + i] = m[i]! * origin.x + m[4 + i]! * origin.y + m[12 + i]!
    // A square around the whole screen, whichever way the map is turned. The map repeats past
    // the date line, and so does the shader, so one square is enough.
    const { clientWidth, clientHeight } = map.getContainer()
    const reach = Math.hypot(clientWidth, clientHeight) / (512 * 2 ** map.getZoom())

    const { view } = image
    const { uniforms: u } = graphics
    const [low, high] = valueRange(image.band)
    gl.useProgram(graphics.program)
    gl.uniformMatrix4fv(u.u_matrix, false, Float32Array.from(m))
    gl.uniform1f(u.u_reach, reach)
    gl.uniform2f(u.u_center, (((lng - view.lonDeg) % 360) * Math.PI) / 180, Math.asinh(Math.tan((lat * Math.PI) / 180)))
    gl.uniform2f(u.u_earth, (view.heightM + view.equatorM) / view.equatorM, view.poleM / view.equatorM)
    gl.uniform4f(u.u_grid, image.x0, image.y0, image.dx, image.dy)
    gl.uniform2f(u.u_code, image.scale, image.offset)
    gl.uniform2f(u.u_values, low, high - low)
    gl.uniform1f(u.u_opacity, this.opacity)
    graphics.textures.forEach((texture, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.uniform1i([u.u_raw, u.u_colors][unit]!, unit)
    })
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)
    gl.bindVertexArray(graphics.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }
}

/** Puts the picture right beneath the radar, which has to be on the map before it. Safe to call at any time. */
export function addSatellite(map: MapView, satellite: SatelliteLayer): void {
  if (!map.getStyle() || !map.getLayer('radar') || map.getLayer(satellite.id)) return // Being rebuilt, or already there.
  map.addLayer(satellite, 'radar')
}
