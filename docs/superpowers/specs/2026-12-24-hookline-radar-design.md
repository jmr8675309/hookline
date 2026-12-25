# Hookline (working name): design

Status: approach and design approved in chat on 2026-12-24.

## Intent

A personal Windows desktop weather radar app with professional-grade NEXRAD
features. The owner already pays for a radar app on their Mac and does not want
to buy one again for Windows.

## Goals

- Fast, accurate single-site radar. Everything else sits on top of this.
- Radar values shown as measured, with no hidden smoothing.
- Free public data only, with no accounts or keys.

## Non-goals (for now)

- Phone, Mac or web versions, and selling or distributing the app.
- Paid lightning, proprietary hail and rotation products.

## Anti-goals

- Copying another product. The name, icon, layout, wording and color tables are
  original to this app. No assets, code or color files come from other radar apps.
- Showing old data as if it were current. Every view shows the scan time and age,
  and stale data is marked clearly.
- Being the only source of warnings. The app says so in its About panel.

## What the owner sees

- A dark, full-window map with radar sites as clickable markers.
- Product switcher: reflectivity, velocity, spectrum width, differential
  reflectivity, correlation coefficient, differential phase. Tilt stepper.
- Loop bar: play, pause and scrub recent scans. New scans load automatically.
- NWS warning outlines; clicking one opens its full text.
- Storm tracks plus hail and rotation markers, each of which can be toggled.
- Cursor readout: exact value, range, azimuth and approximate beam height.

What comes later, and in which order, is in `implementation_plan.md`. It covers the
owner's full feature list, item by item.

## Approaches considered

1. **Electron, TypeScript, MapLibre and WebGL2 (chosen).** Runs on the Node
   install already present. Mature map library, and the GPU draws the radar.
   Costs a larger install and more memory.
2. **Tauri with a Rust decoder.** Smaller and quicker at decoding, but needs a
   Rust and C++ toolchain that is not installed, and adds a second language.
3. **Fully native C++/Qt.** Highest ceiling, slowest to build and change.

Using the existing free app Supercell Wx was raised in chat as an alternative to
building. The owner chose to build.

## Architecture (builder's calls)

- **Main process:** all network access, disk cache, polling. Avoids CORS limits.
- **Decoder worker:** turns raw files into typed arrays, off the UI thread.
- **Renderer:** MapLibre base map plus a custom WebGL2 layer that draws each gate
  in polar form, colored through a lookup texture.
- **Pure modules, tested without a window:** Level 2 decoder, Level 3 decoder,
  geometry (beam height, gate to lat/lon), color tables, loop state, alert parsing.
- Security defaults: context isolation on, no Node access in the renderer, a
  narrow typed bridge, and requests limited to an allowlist of hosts.

## Data (checked live on 2026-12-24)

| Need | Source | Checked |
|---|---|---|
| Level 2 scans | `unidata-nexrad-level2` on AWS | Live, about 4 min old |
| Level 3 products | `unidata-nexrad-level3` on AWS | Live, about 3 min old |
| Warnings | `api.weather.gov/alerts/active` (`limit` is rejected) | HTTP 200 |
| Hail estimates | `noaa-mrms-pds` on AWS | Today's files present |
| HRRR | `noaa-hrrr-bdp-pds` on AWS | Today's files present |

`noaa-nexrad-level2` returns AccessDenied, so it must not be used. The real-time
chunks bucket responds, but its freshness has not been confirmed.

## Errors

- Feed down or slow: keep the last scan, show its age, retry with backoff.
- Damaged or partial file: skip that scan, log it, keep the loop running.
- Range-folded and below-threshold gates are distinct states, never values.

## Testing

- Unit tests for every pure module, written first.
- Decoder checked against real scans, with values cross-checked against the
  matching Level 3 product for the same site and time.
- A live end-to-end check: open a site, see a current scan, read a gate value.

## Answered after approval

- Base map: OpenFreeMap needs no key and allows use in apps. It must credit
  OpenMapTiles and OpenStreetMap, and it gives no uptime guarantee.
- Lightning: exact strikes are paid data only. Free substitutes are the GOES
  lightning mapper (8 to 14 km pixels) and the MRMS lightning density grid.
- Spotter Network positions may be shown for personal use, with nothing kept longer
  than 48 hours. Its terms were read on December 24, 2026. Sending reports needs an
  account and training.
- Radars sometimes stop partway through a scan. The app skips such a scan and
  shows the one before it, with a notice. A finished scan ends with a mark from
  the radar, also when it skipped upper tilts on purpose. All 201 ordinary scans
  checked had it. After an outage one file can hold parts of two scans, so a jump
  in time or tilts also makes a scan unusable.

## Findings added after approval (2026-12-24)

- RadarScope is sold for Windows at $29.99, one time. A Mac purchase does not
  carry over. A Pro Tier Two subscription does, through a RadarScope account.
- Its Tier Two includes forecast models, so models are a planned phase here
  (see `implementation_plan.md`), not an afterthought.
- Storm tracks come from the drawing part of the radar's file, because its text table
  stops at 34 storms. Its details table holds the 32 strongest, so the rest count as
  weak. Weak storms and weak rotation start hidden, and the panel counts them.
- Storms and their paths leave the map while past scans are shown.
- Planning follows the phase format from the skills repo the owner supplied.
- Ages and day folders use the radar feed's clock, not the PC's. After a clock
  change an age may briefly read too old, but never too new. A scan dated in the
  future shows its age as unknown.
- The radar never waits for the base map. It draws on a plain background until
  the map arrives, and a map that failed is asked for again every 30 seconds.
- Notices and the color legend sit on the map, so the status bar fits at 900 px.
- Beam height uses the antenna height in the scan and is given above sea level.
