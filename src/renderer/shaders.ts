/** The programs that run on the graphics card. All use the same square of four corners, from -1 to 1. */

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
const float PI = 3.141592653589793;
// GPUs only approximate asin, atan and sin. Their error, times the earth's
// radius, moved gates by 0.86 km. These series are exact enough for the small
// angles here, under 0.3 radians.
float smallSin(float x) { float q = x * x; return x * (1.0 - q / 6.0 * (1.0 - q / 20.0)); }
float smallSinh(float x) { float q = x * x; return x * (1.0 + q / 6.0 * (1.0 + q / 20.0)); }
float smallAsin(float x) { float q = x * x; return x * (1.0 + q * (1.0 / 6.0 + q * (3.0 / 40.0 + q * 15.0 / 336.0))); }
float smallAtan(float x) { float q = x * x; return x * (1.0 - q * (1.0 / 3.0 - q * (1.0 / 5.0 - q * (1.0 / 7.0 - q / 9.0)))); }
uniform usampler2D u_raw;
uniform sampler2D u_colors;
uniform float u_opacity;  // how solid the whole picture is, from 0 to 1
out vec4 color;
vec4 colorOf(uint raw) {
  int code = int(raw);
  vec4 c = texelFetch(u_colors, ivec2(code & 255, code >> 8), 0);
  return vec4(c.rgb * c.a, c.a) * u_opacity;
}
`

/** The square lies around the radar. */
const SWEEP_VERTEX = `#version 300 es
precision highp float;
in vec2 a_corner;
uniform mat4 u_matrix;
uniform float u_reach;
out vec2 v_offset;
void main() {
  v_offset = a_corner * u_reach;
  gl_Position = u_matrix * vec4(v_offset, 0.0, 1.0);
}`

/** Works out each pixel's beam and gate, then reads that gate. Nothing is blended. */
const SWEEP_FRAGMENT = `${HEAD}
const float EARTH_KM = 6371.0;
const float BEAM_KM = EARTH_KM * 4.0 / 3.0;
in vec2 v_offset;
uniform vec2 u_site;      // latitude in radians, height in km
uniform float u_site_y;   // the site's latitude, stretched as mercator draws it
uniform float u_elevation;
uniform vec2 u_gates;     // first gate center, spacing, in km
uniform usampler2D u_beams;

// Mercator, distance and bearing: Snyder, Map Projections: A Working Manual, USGS
// Professional Paper 1395 (1987), chapters 5 and 7. Path of the beam: Doviak and Zrnic,
// Doppler Radar and Weather Observations, 2nd ed. (1993), eq. 2.28, as in core/geometry.ts.
void main() {
  float up = -v_offset.y * 2.0 * PI;
  float dLon = v_offset.x * 2.0 * PI;
  // Half the latitude difference, straight from the mercator difference.
  float t = smallSinh(up / 2.0) / cosh(u_site_y + up / 2.0);
  float cHalf = inversesqrt(1.0 + t * t);
  float sLat = t * cHalf;
  float sLon = smallSin(dLon / 2.0);
  float cosLat = 1.0 / cosh(u_site_y + up);
  float h = sLat * sLat + cos(u_site.x) * cosLat * sLon * sLon;
  float ground = 2.0 * EARTH_KM * smallAsin(sqrt(h));

  float arc = ground / BEAM_KM;
  float slant = (BEAM_KM + u_site.y) * smallSin(arc) / cos(u_elevation + arc);
  int gate = int(floor((slant - u_gates.x) / u_gates.y + 0.5));
  ivec2 size = textureSize(u_raw, 0);
  if (gate < 0 || gate >= size.x) discard;

  // Same bearing as atan2(sin dLon cos lat, cos a sin b - sin a cos b cos dLon),
  // arranged so that nearby points do not lose precision.
  float east = smallSin(dLon) * cosLat;
  float north = 2.0 * sLat * cHalf + 2.0 * sin(u_site.x) * cosLat * sLon * sLon;
  float turn = fract(atan(east, north) / (2.0 * PI) + 1.0);
  int bins = textureSize(u_beams, 0).x;
  uint beam = texelFetch(u_beams, ivec2(min(int(turn * float(bins)), bins - 1), 0), 0).r;
  if (beam == 0u) discard;
  color = colorOf(texelFetch(u_raw, ivec2(gate, int(beam) - 1), 0).r);
}`

/** The square lies on the grid, whose northwest corner is the origin. */
const GRID_VERTEX = `#version 300 es
precision highp float;
in vec2 a_corner;
uniform mat4 u_matrix;
uniform vec2 u_size;      // of the whole grid, in mercator units
out vec2 v_offset;
void main() {
  v_offset = (a_corner + 1.0) / 2.0 * u_size;
  gl_Position = u_matrix * vec4(v_offset, 0.0, 1.0);
}`

/** Finds each pixel's cell of latitude and longitude. Nothing is blended. */
const GRID_FRAGMENT = `${HEAD}
in vec2 v_offset;
uniform float u_north_y;  // the northern edge, stretched as mercator draws it
uniform float u_step;     // in radians

// Mercator: Snyder (1987), chapter 7. With y = asinh(tan lat), the difference between two
// latitudes a and b follows from tan((a - b) / 2) = sinh((ya - yb) / 2) / cosh((ya + yb) / 2).
void main() {
  float down = v_offset.y * 2.0 * PI;
  float south = 2.0 * smallAtan(smallSinh(down / 2.0) / cosh(u_north_y - down / 2.0));
  ivec2 cell = ivec2(floor(vec2(v_offset.x * 2.0 * PI, south) / u_step));
  ivec2 size = textureSize(u_raw, 0);
  if (cell.x < 0 || cell.y < 0 || cell.x >= size.x || cell.y >= size.y) discard;
  uint raw = texelFetch(u_raw, cell, 0).r;
  if (raw == 1u) discard; // No radar covers this place.
  color = colorOf(raw);
}`

const COPY_VERTEX = `#version 300 es
in vec2 a_corner;
void main() { gl_Position = vec4(a_corner, 0.0, 1.0); }`

/** Puts back a picture of the same size as the canvas, pixel for pixel. */
const COPY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_image;
out vec4 color;
void main() { color = texelFetch(u_image, ivec2(gl_FragCoord.xy), 0); }`

const SOURCES = {
  sweep: [SWEEP_VERTEX, SWEEP_FRAGMENT],
  grid: [GRID_VERTEX, GRID_FRAGMENT],
  copy: [COPY_VERTEX, COPY_FRAGMENT],
} as const

export interface Program {
  program: WebGLProgram
  at(uniform: string): WebGLUniformLocation | null
}

export function compile(gl: WebGL2RenderingContext, name: keyof typeof SOURCES): Program {
  const program = gl.createProgram()
  const [vertex, fragment] = SOURCES[name]
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
      throw new Error(`Radar shader ${name}: ${gl.getShaderInfoLog(shader)}`)
    }
  }
  gl.bindAttribLocation(program, 0, 'a_corner')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`Radar shader ${name}: ${gl.getProgramInfoLog(program)}`)
  }
  const places = new Map<string, WebGLUniformLocation | null>()
  return {
    program,
    at: (uniform) => {
      if (!places.has(uniform)) places.set(uniform, gl.getUniformLocation(program, uniform))
      return places.get(uniform)!
    },
  }
}
