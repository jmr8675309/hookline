# Hookline (working name): implementation plan

Design: `docs/superpowers/specs/2026-12-24-hookline-radar-design.md`.
Where each kind of data comes from, with tests, formats and terms:
`docs/research/2026-12-24-feature-sources.json` (checked December 24, 2026).

Reworked on December 24, 2026 around the owner's full feature list. Each phase ends
with something that runs, and each feature gets a demo picture when it works.

**Platform, since December 24, 2026:** Mac first, with the code kept cross-platform. The rules for all
work are in `CLAUDE.md`, the license is MIT, and the disclaimer is in `DISCLAIMER.md`.
Every copy of the app has to carry `LICENSE`, `DISCLAIMER.md`, `THIRD_PARTY_LICENSES.md` and
Electron's `LICENSES.chromium.html` (phase 11).

## Where things stand (December 28, 2026)

- Version 0.1.0 is out for Windows, Apple-chip Macs and Intel Macs, at
  <https://github.com/jmr8675309/hookline/releases>. A tag such as `v0.3.0` builds, tests and releases the next
  one. It needs the same version in `package.json` and notes in `docs/releases/0.3.0.md`.
- **The branch `review-and-colors`** holds an outside review of 0.1.0 and the fixes that followed: `docs/review.md`.
  It adds the Colors panel, legends with values, time zones and UTC, units, a storm table, a choice of storm
  movement, radar search, loop speed, settings that are kept, and about fifty smaller fixes. It was pushed on
  December 25, with no tag.
- **Open problem, still:** on an Apple M5 Mac with macOS 27, 0.1.0 moved the map at about one frame a second.
  The cause is not known. Two causes fit: the Intel (x64) file running translated on the Apple chip, or the map
  drawn without the graphics card. The app now says on the map when either is the case, and About ends with a
  line for bug reports that tells them apart. GitHub's Macs built and tested the branch on December 25: on the
  Apple-chip one the finished app moved the map at 57 to 61 frames a second in a shown window. The owner then checked it on an
  M5 with macOS 27: 60 frames a second or more with 1, 4 and 8 maps, and nothing that should stop the release. `docs/mac-check.md` says what to run and look at there.
- GitHub's Macs can now open the finished app in a shown window at Retina sharpness, and open the `.dmg`. Both
  steps ran once and passed. They still cannot stop a release. Starting the Downloads workflow by hand on the branch
  runs them without releasing anything.
- The Windows installer was not run by the review.
- Found and not fixed: Hookline's own unfolded velocity differs from the radar's own at long range in up to
  about 2 of 100 gates (`node scripts/check-accuracy.ts` reports it).
- Version 0.2.0 came out on December 25, 2026. Version 0.3.0 adds hurricane cones and live buoys, each with its own
  switch. The cones were tested on past storms only, because none was active. Next: the large items L1 to L4 of `docs/review.md`, and phase 4.

## Phases

| Phase | Delivers | State |
|---|---|---|
| 1 | Live single-site radar: 6 products, every tilt, readout, scan age | Done |
| 2 | Loops, warnings with full text, storm tracks, hail, rotation, tornado signatures | Done |
| 3 | **Faster and sharper.** Live pieces (low tilt about a minute after the scan starts), 43 airport radars, storm-relative velocity, composite, 2, 4 and 8 panes, hail and rotation maps, GOES satellite and lightning under any radar product | Done |
| 3b | **Mac app.** Test on the user's Mac, then an app for Apple and Intel Macs. The user moved this up from phase 11. Built on GitHub's Macs by `.github/workflows/downloads.yml` | Built. Draws live radar on an Apple-chip test Mac; opens and loads radar on an Intel one without a graphics card. Tried on the owner's Mac: opens, but very slow (see above) |
| 4 | **More safety.** Watches and county-based warnings, Windows notifications and sounds, tray, early signal from IEMBot | |
| 5 | **Past storms.** Level 2 back to 1991 with the warnings of that time, 80-frame loops, saving a picture or loop | |
| 6 | **Outlooks and reports.** SPC and WPC outlooks, discussions, storm reports, ProbSevere, spotters (view only), placefiles | |
| 7 | **MRMS.** Hail size and swaths, rotation tracks, national composite, rain totals, lightning density, flash flood products, then the rest of the 241 live products | |
| 8 | **Models.** HRRR and 15-minute HRRR, RRFS, REFS, then GFS, GEFS, NBM, RTMA, AIGFS | |
| 9 | **Satellite and air.** GOES and Himawari pictures, surface observations, soundings with hodographs, remaining Level 3 products | |
| 10 | **Other countries and harder formats.** Germany, Denmark, Finland, Guam, Korea (US radar), fresh GOES, satellite lightning, SPC mesoanalysis, ECMWF, AIFS, GEM, RAP | |
| 11 | Windows installer (built with 3b), favorites, drawing, distance tool, color palettes, links that open a view | Color palettes done (the Colors panel, with `.pal` files). The rest is open |

Small tools (favorites, UTC time, nearest radar, distance tool) move earlier when they fit a phase. UTC time, units, radar search and the storm table are done.

## The owner's list, item by item

**Works now.** Super-res reflectivity, velocity, spectrum width, ZDR, CC and differential
phase at every tilt. Tornado, severe thunderstorm, flash flood, extreme wind, snow squall,
dust storm and marine warnings, special statements. Storm tracks with 15-minute marks, hail,
mesocyclones, tornado signatures. Loops up to 80 scans. Cursor readout. Live sweeps, airport radars,
storm-relative velocity, composite, KDP, precipitation type, rain totals, VIL, echo tops, MRMS hail and
rotation maps, GOES-East and GOES-West pictures, GOES lightning, and up to 8 maps.
Hurricane cones, tracks, forecast points and coastal watches and warnings from the National Hurricane Center.
Storm surge watches, wind fields and the seven-day outlook are not in yet.
Live readings of buoys and coastal stations from the National Data Buoy Center.

**Free, and planned above.**
- Radar: storm-relative velocity, composite, KDP, both hydrometeor classes, rain or snow
  coloring, 1-hour, 3-hour, 24-hour and storm-total rain, VIL, echo tops, airport radars.
- All MRMS groups on the list. 241 of 243 product folders were updating.
- GFS, GEFS, AIGFS, REFS, NBM, HRRR, RRFS, both sub-hourly versions, RAP, RTMA, and SPC
  Mesoanalysis (HRRR version).
- GOES East and West, Himawari-9, surface observations, soundings.
- Watches, SPC and WPC outlooks, discussions, storm reports, ProbSevere, Canadian warnings.
- 24-hour hail size and rotation contours. Hail chance contours are computed from those.
- Archives: Level 2 from 1991, Level 3 from March 2020, MRMS from October 14, 2020, and
  20 years of bulletins and warnings.
- Spotters on the map, for personal use, with nothing kept longer than 48 hours.

**Free, but harder.** ECMWF, ECMWF-AIFS and GEM (another kind of packing). SPC Mesoanalysis
(RRFS version). Fresh GOES and Himawari from raw files. Germany, Denmark and Finland. The
33-level 3D mosaics. University radars. Australian warnings.

**Free, but not quite the same.**
- Lightning: flashes per 1 km cell each minute, from MRMS. Not exact strike points.
- Canada and Australia radar: national pictures only.
- True push alerts: checking every 30 seconds, plus IEMBot, is the free way.

**Needs the owner: money, an account or a written agreement.** Nothing here is started
without a clear yes.
- Exact lightning strikes: from $40.50 a month at Weather Pulse, whose terms also ask for a
  written agreement before an own app may use the feed.
- Canada's single radars: $1,600 to $2,000 a month. Australia's single radars: also paid.
- Sending Spotter Network reports or location: a trained account. mPING: an approved key.
- True push for US warnings: a login that the National Weather Service gives on request.
- Korea's national radars: an account.

**No longer exists.** NAM and HRW (shut down November 3, 2026). Hourly and storm-total
difference (DOD, DSD) and the older rainfall files. The Okinawa radar (closed November 2024).

**Does not fit a Windows app.** iPhone, iPad, Apple Watch, TV, Vision Pro, CarPlay, Android
and Wear OS versions, home screen widgets. The Windows counterparts are a small
always-on-top window, the tray and notifications.

**Unclear.** Japan's copy of Okinawa radar data: its terms were not found.

## What must be built first, and what it opens

| Piece | Opens |
|---|---|
| Live pieces reader (`unidata-nexrad-level2-chunks`) | Phase 3 speed, quick first loop frame |
| Velocity with aliasing removed (Level 3 `N0G` first, then our own) | Storm-relative velocity, trustworthy speeds |
| Frame store: packed in memory, originals on disk with a size limit | 80-frame loops, panes, past storms, saving a loop |
| County and zone shapes, kept on disk | Watches, the many alerts without an outline |
| One layer for GeoJSON, KMZ and placefiles, with expiry checks | All of Phase 6, drawing |
| Own GRIB2 decoder (packings 5.0, 5.3, 5.41) and a map layer for grids | All of Phase 7 and 8 |
| HDF5 reader (try `h5wasm`) | Fresh GOES, European radars, mesoanalysis |

## Known limits to fix or keep in mind

- `api.weather.gov` can lag: from seconds to several minutes on test day.
- Whole Level 2 files show up minutes after the scan starts. Live pieces fix this.
- KDP, VIL and echo tops that we compute are unproven in strong storms. Use the official files.
- A 30-minute lightning total must come from the 30-minute grid. Adding up one-minute grids
  counts about 13% too many.
- The old SPC `day4prob` and `sigtorn` files still answer, but froze. Always check issue times.
- RRFS lives in `noaa-rrfs-ops-pds`. `noaa-rrfs-pds` is dead.
- Whether model winds follow the grid or true north must be checked before drawing barbs.

## Requirements

- REQ-1 to REQ-12 (Phase 1): newest scan for a site; six products; "below threshold" and
  "range folded" kept apart; tilts with repeats; values that match the official product; dark
  map with sites; every gate in its true place; instant product and tilt changes; automatic
  updates; scan age always visible; readout; original name, look and code.
- REQ-13 Loop: play, pause, scrub. REQ-14 Warning outlines with full text; expired ones go
  away without a connection; the app says when they stop updating.
- REQ-15 Storm tracks. REQ-16 Hail, rotation and tornado signatures, with a caution.
- REQ-17 Panes. REQ-18 Past storms. REQ-19 Storm-relative velocity. REQ-20 Custom colors.
- REQ-21 Outlooks and discussions. REQ-22 Storm reports. REQ-23 MRMS. REQ-24 Models.
  REQ-25 Satellite. REQ-26 Installer.
- REQ-27 Live pieces: the lowest tilt shows while the scan is still running, marked as partial.
- REQ-28 Airport radars. REQ-29 Notifications with sound, for places the user picks.
- REQ-30 Lightning density, named as such. REQ-31 Radars of other countries.
- REQ-32 Every layer shows its own time, and says when it is late or missing.
