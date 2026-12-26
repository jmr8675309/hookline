# Phase 1: Live single-site radar

**Goal:** open the app, click a radar site, see its newest scan drawn accurately.

**Spec:** `docs/superpowers/specs/2026-12-24-hookline-radar-design.md`

**Stack (npm versions seen 2026-12-24):** Electron 45.8.2, electron-vite 6.0.0,
Vite 8, TypeScript 7.1, MapLibre GL 6.23.1, Vitest 5.1, Playwright 1.66,
seek-bzip 2.0.0. Plain TypeScript UI, no React.

## Rules for every task

- Write the failing test first, then the code. `npx tsc --noEmit` stays clean.
- No claim of "done" without the command output that proves it.
- Decoder, geometry and drawing code get an independent review.
- `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- Network requests only to: `unidata-nexrad-level2.s3.amazonaws.com`,
  `unidata-nexrad-level3.s3.amazonaws.com`, `api.weather.gov`,
  `tiles.openfreemap.org`.
- Nothing copied from other radar apps: no code, colors, icons or wording.

## Review focus

1. Repeated 0.5 degree sweeps in one scan: show the newest, not the first.
2. A truncated or corrupt file: skip it, keep the previous scan on screen.
3. Just after 00:00 UTC, today's folder is empty: fall back to yesterday.
4. Site offline for hours: show its age as stale, never as current.
5. Clicking a second site while the first is loading: only the second one draws.

## Shared types (`src/core/types.ts`)

```ts
export type Moment = 'REF' | 'VEL' | 'SW' | 'ZDR' | 'PHI' | 'RHO'
export const BELOW_THRESHOLD = 0, RANGE_FOLDED = 1 // raw codes, never values
export interface MomentSweep {
  moment: Moment; elevationDeg: number; startMs: number
  azimuthsDeg: Float32Array; azWidthDeg: 0.5 | 1
  gateCount: number; firstGateKm: number; gateKm: number
  scale: number; offset: number
  raw: Uint16Array // radials x gateCount
}
export interface Volume { site: string; startMs: number; sweeps: MomentSweep[] }
export interface Tilt { elevationDeg: number; byMoment: Partial<Record<Moment, MomentSweep>> }
```

Physical value = `(raw - offset) / scale`, for raw of 2 or more.

---

# Phase 1a: data core

### Task 1: Project setup and file unpacking (REQ-1)

**Files:** `package.json`, `tsconfig.json`, `electron.vite.config.ts`,
`src/core/types.ts`, `src/core/level2/records.ts`, `tests/records.test.ts`

**Produces:** `splitRecords(file: Uint8Array): { icao: string; startMs: number; records: Uint8Array[] }`
and `inflateRecord(rec: Uint8Array): Uint8Array`

24-byte header: `AR2V`, date at byte 12 (day 1 = 1970-01-01), ms at 16, site at
20. Then records: signed 4-byte size (use absolute value) plus bzip2 data.

**AC:**
- [x] Header `00 00 51 4c 04 41 d1 a7 "KTLX"` gives KTLX, 2026-12-24T19:50:22.375Z
- [x] A negative record size is read as its absolute value
- [x] A record running past the end of the file throws `TruncatedFileError`

### Task 2: Radial decoding (REQ-2, REQ-3)

**Files:** `src/core/level2/messages.ts`, `tests/messages.test.ts`

**Produces:** `decodeVolume(file: Uint8Array): Volume`

Skip 12 bytes, read the 16-byte message header, decode type 31 only; other types
occupy fixed 2432-byte frames. Moment blocks: name at 1, gates at 8, first gate
at 10 and spacing at 12 (metres), word size at 19, scale at 20, offset at 24,
data at 28.

**AC:**
- [x] Synthetic radial, scale 2, offset 66: raw 106 reads 20.0 dBZ
- [x] Raw 0 and raw 1 stay as codes and never become -33 or -32.5
- [x] 16-bit moments decode correctly
- [x] A missing moment block is absent, not filled with zeros

### Task 3: Tilts (REQ-4)

**Files:** `src/core/tilts.ts`, `tests/tilts.test.ts`

**Produces:** `buildTilts(v: Volume): Tilt[]`, ascending by elevation. Sweeps
with the same planned angle (message 5) are one tilt; without a plan, sweeps within
0.1 degrees are. The first rule, 0.2 degrees, merged real tilts at KDOX, KBOX, KCLE
and KBUF. Among full circles, use for each moment the newest sweep
among those with at least 90% of the most gates in that tilt.

Changed 2026-12-24: live scans repeat reflectivity in the velocity sweep, but only
to about 300 km. "Newest wins" would have cut off the outer part of every low tilt.

**AC:**
- [x] Reflectivity and velocity from separate 0.5 degree sweeps share one tilt
- [x] With three 0.5 degree sweeps, the latest is used (review focus 1)
- [x] A newer but much shorter reflectivity sweep does not replace the full one
- [x] Tilts 0.08 degrees apart (KCLE) stay separate; labels use the planned angle
- [x] A repeat that was cut off partway does not replace a full circle
- [x] A scan whose lowest tilt covers under 90% of a circle is refused

### Task 4: Beam geometry (REQ-7, REQ-11)

**Files:** `src/core/geometry.ts`, `tests/geometry.test.ts`

**Produces:** `beamHeightKm(slantKm, elevDeg, siteKm)`, `groundRangeKm(slantKm, elevDeg, siteKm)`,
`slantRangeKm(groundKm, elevDeg, siteKm)`,
`destination(lat, lon, azDeg, km)`, `rangeAzimuth(site, point)`.
Earth radius 6371 km, 4/3 model.

**AC (to 0.001 km or 0.00001 degrees):**
- [x] Height at 100 km, 0.5 degrees, site 0 is 1.4611; at 19.5 degrees, 33.9016
- [x] Ground range at 100 km, 19.5 degrees is 93.8914
- [x] From 35.33305, -97.27775, 100 km east is 35.32805, -96.17542
- [x] `rangeAzimuth` reverses `destination`; `slantRangeKm` reverses `groundRangeKm`

### Task 5: Finding and fetching scans (REQ-1, REQ-9)

**Files:** `src/main/feeds/level2.ts`, `tests/level2-feed.test.ts`

**Produces:** `latestKey(site, now): Promise<string | null>`, `fetchScan(key): Promise<Uint8Array>`

**AC:**
- [x] Ignores keys ending `_MDM`
- [x] At 00:03 UTC with an empty folder, uses yesterday (review focus 3)
- [x] Follows listing pages past 1,000 keys
- [x] Site must match `/^[A-Z]{4}$/` before it goes in a URL
- [x] Keeps at most 2 GB of cached scans, removing the oldest first

### Task 6: Prove the values (REQ-5)

**Files:** `src/core/level3/radial.ts`, `scripts/check-accuracy.ts`, `tests/level3.test.ts`

Decode Level 3 product 153 (`N0B`) and compare with our 0.5 degree reflectivity
from the same sweep, matched by time.

**AC:**
- [x] Three sites, run at the same time, each with precipitation in range
- [x] At least 95% of gates of 10 dBZ or more agree within 1 dB; if not, stop
      and find out why before Phase 1b
- [x] The script prints counts and the worst mismatches

---

# Phase 1b: the app

### Task 7: Window, map and sites (REQ-6, REQ-12)

**Files:** `src/main/index.ts`, `src/preload/index.ts`,
`src/renderer/{index.html,main.ts,map.ts,sites.ts,style.css}`, `e2e/app.spec.ts`

OpenFreeMap dark style with its attribution visible. Sites come from
`api.weather.gov/radar/stations`, filtered to `WSR-88D`, with a saved copy for
offline starts.

**AC:**
- [x] Window opens with a map and no console errors
- [x] Clicking a site selects it; the last site reopens next time
- [x] The page has no Node access, and blocked hosts are refused

### Task 8: Color tables (REQ-12)

**Files:** `src/core/colors.ts`, `tests/colors.test.ts`

**Produces:** `buildLookup(moment, scale, offset): Uint8Array` (RGBA per raw code)

**AC:**
- [x] Our own palettes; velocity reads clearly for color-blind viewers
      (checked with a standard simulation, not with people)
- [x] Below threshold is transparent; range folded has its own flat color

### Task 9: Radar drawing (REQ-7, REQ-8)

**Files:** `src/renderer/radar-layer.ts`, `src/core/sweep-texture.ts`,
`tests/sweep-texture.test.ts`, `e2e/radar.spec.ts`

A MapLibre custom layer. Raw gates go in an integer texture with nearest-neighbor
sampling; the shader turns each pixel into range and azimuth. Coordinates are
relative to the site so deep zoom does not jitter.

**AC:**
- [x] A synthetic sweep with one lit gate appears at its computed position,
      within 2 pixels, at zoom 7 and zoom 12
- [x] Missing radials leave a gap rather than stretching a neighbor
- [x] Product or tilt switch draws in under 100 ms on this PC

### Task 10: Controls, live updates and readout (REQ-8 to REQ-11)

**Files:** `src/renderer/{controls.ts,readout.ts,status.ts}`,
`src/main/poller.ts`, `src/main/decode-worker.ts`, `tests/poller.test.ts`

Checks for a new scan every 30 seconds; failures back off to 5 minutes.

**AC:**
- [x] Decoding never blocks the window (longest stall seen: about 60 ms)
- [x] Age shown at all times; amber after 10 minutes, red "STALE" after 20
- [x] Offline site shows its true age (review focus 4; tested on made-up scans,
      because the one down radar found had no complete scan to show)
- [x] A corrupt file leaves the last scan up with a notice (review focus 2)
- [x] Changing site mid-load draws only the new site (review focus 5)
- [x] Readout shows value and unit, "Range folded" or "No data"

## Finish

- [x] Independent review of decoder, geometry and drawing
- [x] Security pass: bridge, allowlist, content policy, input checks
- [x] Live check on three sites, with screenshots
