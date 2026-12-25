# Hookline 0.1.0: an outside review

Written on December 25, 2026, against commit `d40b1e0` (the 0.1.0 release). The aim was to judge
Hookline the way a tough stranger would, not to defend it. Part A says what was checked. Part B
compares it with three other radar apps. Part C gives scores. Part D is the ranked list of things
to fix. Part E, added at the end of the work, says what changed and gives the scores again.

Everything below was either run, measured or read in the code. Where something could not be
checked, it says so.

## A. What was checked, and what was not

| Check | Result |
|---|---|
| `npm run typecheck` | Clean. |
| `npm test` (unit tests) | 752 of 752 passed, in 57 files. |
| `npm run e2e` (window tests, hidden window) | 139 passed, 1 failed, 1 skipped. The failure is a bug in the test, not in the app: see D48. The skipped test needs a packed app. |
| `node scripts/check-accuracy.ts` on live data | Reflectivity decoded by Hookline matched the radar's own product on 594,040 of 594,040 gates at KBOX and on 673,604 of 673,604 and 676,784 of 676,784 gates at KOKX (within 1 dB, largest difference 0 dB). KCBW could not be compared: the connection dropped. |
| Pictures of the real app | 41 pictures on live data from KBOX (Boston) during a storm, taken by `scripts/review-shots.ts`: all 21 products in the full view, the 6 products of the simple view, and 1, 2, 4 and 8 maps in both views, plus the menus and lists. No page errors. The first picture was on screen 6.6 seconds after the app started. A chosen few are in `docs/review/before/`; the full set is in `review-shots/before/` with a `report.json`. |
| Code review | Five independent reviewers, one per topic (accuracy, readability and beginners, speed, warnings and reliability, experts and customization). A second reviewer then tried to refute every finding. All 56 findings survived, 14 of them only in part. The parts that did not hold are left out below. |

Not checked, and why:

- **A Mac.** There is none here. The plan's open problem (about one frame a second on an Apple M5) is still open and unmeasured. Nothing about Retina sharpness or Apple graphics was seen.
- **A visible window.** Every test and picture used the hidden window. Hover states and the system's color picker were not seen by eye.
- **The Windows installer.** It has still never been run.
- **Severe weather.** Tonight's storm had no hail, no rotation and no tornado signature, so Hail size now and Possible debris were photographed showing "Nothing to show here right now", which is true but proves little. Tornado, severe thunderstorm and the other outlines were only seen with made-up warnings in tests. Flash flood outlines were live.
- **Loops and past scans** were tested by the window tests but not photographed.
- **Color blindness** was computed with a published simulation, not judged by a color-blind person.
- **The other apps** were not installed or run. Everything about them comes from their own pages.

### The three things the owner asked to have checked

1. **"Lightness rises with intensity" is false.** Measured lightness (CIELAB L\*) of the reflectivity stops: 5 dBZ 26, 15 dBZ 43, 25 dBZ 60, 35 dBZ 75, 42 dBZ 84, 50 dBZ 67, 57 dBZ 52, 64 dBZ 44, 70 dBZ 66, 80 dBZ 97. It rises to 42 dBZ, falls by 40 until 64 dBZ, then rises again, so 64 dBZ is as dark as 15 dBZ. The same up-and-down shape is in composite reflectivity, rain rate, rain totals, VIL, echo tops, hail, rotation, spectrum width, KDP, ZDR, correlation and shear. Only the velocity palettes rise the whole way. No test looked at lightness. Under a simulation of red-green color blindness, 64 dBZ and 19 dBZ differ by a color distance of 2.1, which is nothing.
2. **Flash flood outlines and "Rain" are both green: true, and it showed tonight.** `docs/review/before/full-CLASS.jpg` has eight live flash flood outlines (`#35e05a`) lying on a field of "Rain" (`#2f9e58`). The two are the same hue (143° and 149°) but differ in lightness, with a color distance of 39, so the line can be seen, mostly thanks to its dark edge. The meaning is what gets lost: green means two things in one picture. Measuring all nine outline colors against all 21 products found worse cases: the marine outline is within a distance of 5 of the orange at 49 dBZ, the snow squall outline within 3 of velocity at 39 m/s toward the radar, and the river flood outline within 5 of reflectivity at 26 dBZ. In all, 116 of 189 pairs of outline and product come within a distance of 25.
3. **The legend only labels its two ends: true.** `src/renderer/legend.ts:46-54` wrote the first and last stop and nothing between. It was also drawn evenly by value, which wastes most of the bar for palettes with uneven stops. In `docs/review/before/full-RAINT.jpg` the map is green, yellow, orange and red (a quarter inch to 3 inches), while those colors fill the first 25 pixels of the bar and the rest is the pink and white of amounts nobody saw that night. The first five of ten rain colors share 14 of 170 pixels.

## B. Compared with RadarScope, RadarOmega and WeatherFront

Only the apps' own pages were used: their sites, help pages, user guides and store listings by the
publisher. Each claim was read by one researcher and then checked again by a second one who opened
the same page. A claim the second reader could not open or could not find is marked **not
confirmed**, even where the first reader reported it in detail.

About the sources:

- **RadarScope.** `radarscope.app` now forwards to a help center that refused the second reader (HTTP 403). So most help-center claims are *not confirmed* here. What is confirmed comes from the publisher's [App Store listing][rs-store] and DTN's [4.0 release page][rs-dtn].
- **WeatherFront.** Its [site][wf-home], [web app][wf-app] (opened without an account), [user guide][wf-guide], [data sources page][wf-data] and [App Store listing][wf-store] were all readable. Every claim below was confirmed.
- **RadarOmega.** Its [site][ro-home], its [user guide][ro-guide] (which is several years old), its [App Store][ro-store] and [Google Play][ro-play] listings, and a page about it on [cyclonePort][ro-cp], a site of the same publisher. It has no public help center. 44 of 48 claims were confirmed; the four that were not are left out.

| | Hookline 0.1.0 | RadarScope | RadarOmega | WeatherFront |
|---|---|---|---|---|
| Price | Free, MIT license | $9.99 for the app, plus in-app purchases of $9.99 (Pro Tier 1) and $14.99 or $99.99 (Pro Tier 2) ([store][rs-store]). Billing periods: not confirmed. | $8.99 once for the phone app, plus subscriptions at $4.99, $8.99 or $11.99 a month ([site][ro-home]) | Free tier, and Advanced at $9.99 a month or $99.99 a year ([site][wf-home]) |
| Platforms | Windows, Mac | iPhone, iPad, Mac, Apple TV, Watch, Vision, CarPlay ([store][rs-store]); Android, with Windows entering beta at 4.0 ([DTN][rs-dtn]) | iPhone and Android; Windows, Mac and Linux apps that need a subscription ([site][ro-home]) | Web, iPhone and iPad, Android; desktop apps "coming soon" ([guide][wf-guide]) |
| Single-site products | 21, all tilts, dual-pol, raw and unfolded velocity | Dual-pol, velocity and Level II lists are in the help center: not confirmed | About 15, from Level 2 and Level 3, with dual-pol ([guide][ro-guide], [store][ro-store]) | About 15 single-site products, tilts up to 3.1° only ([app][wf-app], [guide][wf-guide]) |
| Countries | United States | US, Canada, Guam, Denmark, Finland, Germany ([store][rs-store]) | US, Canada, Germany, Australia, South Korea ([site][ro-home]) | US and Canada ([guide][wf-guide]) |
| Maps side by side | 1, 2, 4 or 8, one tilt and one radar for all | 2 on phones, 4 on larger devices, Pro Tier 1 ([store][rs-store]) | 2 on every tier; 4 on the top tier only, on tablet and desktop ([site][ro-home]) | 2 free; 4 and a 5-map layout with Advanced, web only; tilt, radar and map can be locked together or set apart per map ([guide][wf-guide]) |
| Loop length | 10 to 80 scans | 20 frames, 50 with Tier 1, 80 with Tier 2 ([store][rs-store]) | 30 frames, up to 250 on the top tier ([site][ro-home]) | By time: 30 minutes to 24 hours ([app][wf-app]) |
| Legend | Two end labels only | Values by touching the bar: not confirmed | Numbers every 10 dBZ along the bar, in its older guide ([guide][ro-guide]) | Numbers along the bar and a unit ([app][wf-app]) |
| Cursor reading | Value, distance, bearing, beam height | Inspector tool: not confirmed | A Data Viewer under a crosshair ([guide][ro-guide]) | Sample tool ([guide][wf-guide]) |
| Plain-word view for beginners | Yes: the Simple view | None mentioned; the store text names meteorologists, public safety officials, spotters and enthusiasts as its users ([store][rs-store]) | None described. The publisher's other site says everyday users need no meteorology knowledge ([cyclonePort][ro-cp]) | None found; a 37-page guide and videos ([guide][wf-guide]) |
| Built-in palettes | One per product | Several per product: not confirmed | Not found on any official page | Several per radar product on mobile ([guide][wf-guide]) |
| Own colors | None | Custom palettes with Pro Tier 1, and for satellite, MRMS and models with Tier 2 ([store][rs-store]). Import of `.pal` text files, no editor described: not confirmed | Upload of `.pal` files, with a subscription only: 3, 8 or 30 files by tier ([site][ro-home]). No editor found on any official page. | Free: a color editor with exact values, a start and an optional end color per point, undo and redo, plus `.pal` upload and download, for over 280 products on the web ([app][wf-app], [guide][wf-guide]) |
| Units in color files | None | Accepts KTS, MPS, MPH, KPH for velocity: not confirmed | Not found | Velocity files in mph, m/s, knots or km/h ([app][wf-app]) |
| Radar see-through | No | Not found | Yes, a slider from 0 to 100% ([guide][ro-guide]) | Yes, a slider ([app][wf-app]) |
| Warning colors | Fixed | Not found | On or off per type; no color setting in the guide ([guide][ro-guide]) | A color and a line style per alert type, saved sets ([app][wf-app], [guide][wf-guide]) |
| Warnings and watches | 11 event names, outlines only, no watches, no sound | Tornado, thunderstorm, flash flood, marine "and others", watches in the US and Canada ([store][rs-store]) | Storm-based warnings plus other watches and warnings for the US, with flashing and sound ([site][ro-home]) | Over 60 kinds of watches, warnings and advisories, each switchable ([app][wf-app]) |
| Alerts when the app is closed | None | Not confirmed | Push notifications; at the phone's own place in the base app ([site][ro-home]) | Not mentioned on any official page |
| Lightning | GOES satellite flashes, free | Cloud-to-ground strikes, Pro Tier 1 ([store][rs-store]) | Lightning with the radar in the base app; its source is not named ([guide][ro-guide]) | GOES-East satellite lightning ([guide][wf-guide]) |
| Satellite and models | GOES infrared, water vapor, visible; no models | GOES, Himawari, soundings and many models with Tier 2 ([store][rs-store]) | Satellite with any subscription ([Play listing][ro-play]); models on the top tier ([site][ro-home]) | GOES and Himawari, 25 or more models ([site][wf-home], [guide][wf-guide]) |
| Past data | The last 80 scans | 30 years of Level II with Tier 2 ([store][rs-store]) | 7 days, up to 90 with a subscription ([site][ro-home]) | 24-hour loop; nothing older mentioned |
| Units and time | mph and miles, the PC's time zone, no zone shown | Not found | Scan time in local time or UTC ([guide][ro-guide]) | Wind in mph, knots, km/h or m/s; local time, UTC or a named zone ([app][wf-app]) |
| Smoothing | Never: every gate as measured | "True resolution": not confirmed | Optional, by tier ([site][ro-home]) | Optional, per product ([app][wf-app]) |
| Says who made each product | Yes, on every map | A proprietary product is labelled an approximation: not confirmed | Not found | A data sources page warns of delays ([data][wf-data]) |

What this adds up to:

- **Where Hookline is ahead.** It is free. It has a real beginner's view in plain words, which no other app's pages mention. It shows every tilt and up to 8 maps. It labels its own estimates as its own. It never smooths.
- **Where it is behind.** Color customization (none, against WeatherFront's free editor and RadarScope's and RadarOmega's paid imports). The legend. Warnings: few kinds, no watches, no alerts when the app is closed. Units and time zones. Per-map tilt. Past data. Phones.
- **Speed could not be compared.** No app publishes a number. WeatherFront says "updated in real time" without a figure ([site][wf-home]). RadarScope's store text says updates every 2 to 10 minutes ([store][rs-store]). RadarOmega says its radar is "faster than most conventional weather apps", with no number ([site][ro-home]).

## C. Scores for 0.1.0

A 10 would mean a professional would find nothing to complain about. A 5 means it works but a
careful user gets misled or stuck.

| | Score | Why |
|---|---|---|
| Accuracy | 6 | Decoding and placement are right: 100% of gates matched on live data, the map and the cursor read the same gate, the geometry was re-derived without finding an error, and missing or folded data never becomes a number. It loses points between the right number and the eye: the Simple view says "Wind 45 mph" for what is only the part of the wind along the beam (D7), a hail label drops "under" (D8), the reading speaks where the map draws nothing (D16), and Hookline's own unfolded velocity, a main product, has never been compared with the radar's own on a real scan (D10). |
| Speed | 4 | On this PC it is fine: products drew in 17 to 850 ms tonight (most under 50 ms; national maps and first-time estimates were the slow ones). But Mac is the main platform, the only number from a Mac is about one frame a second, and the app has nothing that could say why (D5). Several maps copy the whole picture many times a frame (D30), and each new picture scans its data three times on the window's own thread (D20). |
| Readability | 5 | Text contrast is good (6.7 to 1 for the gray text) and the layout stays out of the way. The legend cannot be read (D2), most palettes get darker as the weather gets stronger (D3), and outline colors repeat the colors under them (D4). |
| Ease for beginners | 6 | The Simple view, the plain names, the help sentence and the calm sentences for "nothing here" are real strengths. A first start shows gray rings and one small gray line of instruction (D23), "Tilt" is never explained (D36), help can only be read for the product already chosen (D22), and the storm list ignores the Simple view (D24). |
| Depth for experts | 5 | 21 products, every tilt, raw and unfolded velocity, storm-relative velocity with the movement of each scan's own time, 8 maps, true gates. Missing inside what exists: a tilt per map (L1), a choice of storm movement (D27), knots and UTC (D25, D26), a storm table (D45), the Nyquist limit (D46). |
| Customization | 2 | Simple or Full, the number of maps, a product per map, satellite and lightning. No colors, no opacity, no units, and most choices are forgotten at the next start (D28). |
| Warnings | 5 | What it fetches it handles with care: updates, cancellations, expiry and full text are right, and a bad reply is never read as "no warnings". But the panel named "Warnings" covers 11 event names without saying so (D6), counts the whole country (D12), hides floods without a hint (D14), shows warnings that have not started as in effect (D13), and can keep ended ones after sleep (D9). |
| Reliability | 7 | Timeouts, size checks, a clock taken from the feed, safe writes, backing off, and a sentence for every kind of trouble. One failed read can wipe the settings file (D11), recovery after an outage is slow (D19), and the scan cache grows to 2 GB without telling anyone (D41). |

## D. Ranked list of fixes

Most harmful first. Size: **small** is under about an hour and one or two files, **medium** is a
few hours and several files, **large** is a day or more. File and line numbers are those of commit
`d40b1e0`. The last column is filled in at the end of the work.

| # | Problem | Proof | Fix | Size | Done |
|---|---|---|---|---|---|
| D1 | Colors cannot be changed at all, and there is no way to make the radar see-through. | Palettes, warning colors and satellite colors are constants (`colors.ts:44`, `alerts.ts:7-15`, `satellite-colors.ts:12`). The lookup table was cached under a name with no palette in it (`radar-layer.ts:213`). The shader had no opacity (`shaders.ts:18`). | The Colors panel (Part 2 of the work). | large | |
| D2 | The legend labels only its two ends, and is drawn evenly by value. | `legend.ts:46-54`. Rain: the first five of ten colors share 14 of 170 pixels, 6 of 70 with eight maps. In the Simple view it says "5 ... 80 dBZ" while the reading says "Heavy rain or snow". | Values along the bar, evenly spaced by legend value, from the same palette as the map. Step names in the Simple view. | medium | |
| D3 | Most palettes get darker as the weather gets stronger, the code says the opposite, and no test looks. | L\* of reflectivity: 84 at 42 dBZ, 44 at 64 dBZ. Simulated red-green color blindness: 64 dBZ against 19 dBZ, distance 2.1. Comment at `colors.ts:43`. | Correct the comment. Add color-blind friendly palettes whose lightness only rises, with a test that measures it. | medium | |
| D4 | Warning outlines have the colors of what lies under them, and green means both flash flood and rain. | See "three things" above. Marine against 49 dBZ: 5. Snow squall against velocity: 3. | New outline colors that stay at least 15 away from every built-in default palette, the old ones kept as a "Traditional" set, and a hint in the Colors panel when an outline is hard to see. | small | |
| D5 | The Mac slowdown cannot be diagnosed from the app. | No use of `runningUnderARM64Translation`, of the graphics status or of any frame time in `src`, `e2e` or `scripts`. `map.ts:68` takes MapLibre's defaults. | Say so on screen when the Intel build runs on an Apple chip, and when graphics run in software. Measure frame time and show it in About. | medium | |
| D6 | The Warnings panel covers 11 event names and never says so. | `alerts.ts:6-16`. On the live feed that night 772 alerts were active, 171 were asked for, and 173 of the rest had names ending in "Warning" (blizzard, winter storm, high wind, gale and so on). | One fixed line in the panel and in About: which kinds are shown, which are not, and where to look for those. | small | |
| D7 | The Simple view says more than the data knows. | `catalog.ts:105`: "Wind 45 mph toward the radar", though the radar sees only the part along the beam. 0 m/s reads "Wind 0 mph away from the radar". -20 dBZ reads "Very light, may not reach the ground", though it is often not weather at all. | Reword: "Moving toward the radar at 45 mph", with a note that wind across the beam does not show; "no movement toward or away" near zero; allow for "not weather" at the weak end. | small | |
| D8 | The map says "Hail 0.50 in" when the radar said under 0.50 in. | `storm-layer.ts:29` ignores `hail.under`, which `storm-view.ts:62` uses. | Print "Hail under 0.50 in". | small | |
| D9 | After the PC sleeps, ended warnings can stay on the map as if in effect. | `alert-panel.ts:60` goes by a clock that pauses during sleep (`steady-time.ts:37`). | Count the time slept. Draw an outline that may have ended differently and keep it out of the count. | medium | |
| D10 | Hookline's own velocity is never compared with the radar's own. | `scripts/check-accuracy.ts` compares reflectivity only. The decoder for the radar's own unfolded velocity exists (`level3/digital.ts:72`). | Extend the script: share of gates within 2 m/s, and share off by a whole wrap. | medium | |
| D11 | One failed read of `settings.json` wipes every other setting. | `store.ts:5-10` turns any error into "no file"; `store.ts:26` then writes only the one changed entry. Reproduced with one busy read: the view and the accepted disclaimer were gone. | Treat only a missing file as empty. Otherwise try again, then refuse to write. Keep a damaged file as `settings.json.bad`. | small | |
| D12 | The number on the Warnings button, and its tornado color, are for the whole country. The list is not by distance. | `alert-panel.ts:83-87`. That night the button said 8 for a radar in Oklahoma; the nearest of the 8 was 1,400 km away. | Count and list what is within reach of the chosen radar first, then "elsewhere". | medium | |
| D13 | Warnings that have not started yet are shown as in effect. | `alerts.ts:70-103` never reads `onset`. On the live feed 40 of 151 kept warnings started later, up to 36 hours later. | Read the start, say "Starts Sat 1:00 PM". | small | |
| D14 | Flood warnings are hidden at the start, the count gives no hint, and the choice is forgotten. | `alert-panel.ts:39` and `:83`. Live: 151 kept, the button said 8. | Say how many are hidden. Save the choice. | small | |
| D15 | A warning list up to 3 minutes old looks current, and never shows when it was updated. | `alert-panel.ts:7`, `LATE_MS = 180_000`. | Always show "Updated 8:31 PM". Speak up after two missed checks. | small | |
| D16 | The reading speaks where the map draws nothing. | `colors.ts:166`: values under the lowest shown value are not drawn, yet a blank patch reads "Very light, may not reach the ground". | Say "too weak to be drawn" (Simple) or "(not drawn)" (Full), from the palette in use. | small | |
| D17 | Values past the end of a palette take the end color, and the legend does not say so. | `colors.ts:146-147`. 90 m/s looks like 60 m/s. | Mark the ends of the legend "or more" and "or less" where data can go further. | small | |
| D18 | The fastest winds toward and away fade to nearly the same white. | Ends `#e3f8ff` and `#fff3dc` (`colors.ts:29-30`): distance 19 at 60 m/s, against 104 at 30 m/s. The test stops at 45 m/s. | Keep the hue at both ends, and test the whole range. | small | |
| D19 | Recovery after a lost connection is slow, and the alarm outlives the outage. | `radar-service.ts:194` waits up to 5 minutes; nothing tells the main process that the connection is back. | Pass the page's "online" on. Clear the alarm when data arrives. | small | |
| D20 | Each new picture is scanned three times on the window's thread. | `radar-layer.ts:209`, `main.ts:115`, `legend.ts:14` use slow loops: 12 ms against 1 ms for one sweep, measured. | Plain indexed loops. | small | |
| D21 | Each step of a loop rewrites every map's heading N+1 times. | `main.ts:420-423` and `:491`; time formatting builds a new formatter each time (`main.ts:111`). 144 formats a step with 8 maps. | Describe once per step. Keep the formatters. | small | |
| D22 | Help can only be read for the product already chosen. | `controls.ts:44-48` closes the menu on choosing; `main.ts:541` shows the active product's help only. | Show the help of the product under the pointer or the keyboard. | small | |
| D23 | A first start is a dark map of gray rings with one line of small gray text. | `index.html:48`; `main.ts:426` returns before any message. | A sentence in the middle of the map: "Click a circle to choose a radar". | small | |
| D24 | The storm list and the storm labels ignore the Simple view. | No use of `simple` in `storm-panel.ts`, `storm-layer.ts` or `storm-view.ts`. It says "TVS", "dBZ", "VIL". | Plain words in the Simple view. | medium | |
| D25 | No time on screen names its zone, and there is no UTC. | `main.ts:631`, `:111`, `loop-bar.ts:5`, `alert-panel.ts:11`, `storm-panel.ts:112`. | Add the short zone name everywhere. A UTC switch in the Full view. | medium | |
| D26 | No choice of units; storm movement is rounded to eight compass words. | `catalog.ts:77`, `storm-view.ts:54`, `motion.ts:28`. | A units setting (mph, kt, m/s; mi, km, nmi). Degrees and knots in the Full view. | medium | |
| D27 | Storm-relative velocity always removes the average of all storms. | `main.ts:308`, `motion.ts:13-19`. With one right-moving storm among four, the error is 9 m/s. | "Use this storm's movement" in the storm list, and a typed movement. | medium | |
| D28 | Most of what the user sets is forgotten at the next start. | Only the radar, the disclaimer and five view fields are saved (`api.ts:55-64`). Tilt, loop speed and length, hidden warning kinds, storm switches and the map position are not. | Save them, each under its own key. | medium | |
| D29 | Loading a loop unpacks every scan whole for one tilt, and again for each tilt change. | `decode-worker.ts:63-67`, `loop-service.ts:162`. 1.2 seconds of CPU a scan, measured. | Unpack only the records of the wanted tilt. | medium | |
| D30 | Several maps copy the whole picture many times a frame. | `radar-layer.ts:127-156`: two readbacks, then two full copies and a canvas copy per map. Not measured on a Mac. | Measure first. Then reuse the textures and skip the copy for the map under the pointer. | medium | |
| D31 | A loop is held twice in memory, and the main copy is mostly pictures nobody asked for. | `loop-service.ts:145-151`: asking for one measurement stores all six. An 80-scan loop keeps reflectivity for 44 scans only. | Store what was asked for. | medium | |
| D32 | Every circle of a live scan sends and uploads every map again. | `radar-service.ts:138` gives each circle a new id; `main.ts:673` treats it as a new scan. | Skip pictures whose sweep did not change. | medium | |
| D33 | "mi from the radar" is the length along the beam, not over the ground. | `sample.ts:20`, `main.ts:561`. Two maps side by side can disagree. | Show the ground distance. | small | |
| D34 | Hail words start just under the sizes they name, with no source. | `catalog.ts:107`: 25 mm is "Quarter-size" but reads 0.98 in. | Use the real sizes and cite the NWS chart. | small | |
| D35 | "Cloud top" is stated as fact below -40 °C. | `satellite-colors.ts:76`; the app's own help says cold ground can look like cloud. | "Likely cloud top". | small | |
| D36 | "Tilt" is never explained. The Simple legend said "dBZ" and "Range folded". | `controls.ts:120`; `index.html:55`. | One sentence in the tilt menu. Plain words on the Simple legend. | small | |
| D37 | The help says "Yellow is heavy", but the reading calls yellow "Steady". | `catalog.ts:27` against `catalog.ts:104`. | Take the color words out of the help; the legend now names the steps. | small | |
| D38 | Keys are listed only deep in About, and the map-count button says "1x". | `index.html:34`, `:68-75`. | "1 map". Keys in tooltips and beside the first six products. | small | |
| D39 | Failed picture loads are tried again every 5 seconds for ever. | `player.ts:328`, `pictures.ts:80`: 2,080 failed loads a minute with a 40-scan loop offline. | Double the wait each time, up to a minute. | small | |
| D40 | Outlines of now lie on past scans with no note on the map. | The sentence exists only inside the panel (`alert-panel.ts:115`). | A short notice while a past scan is shown. | small | |
| D41 | Up to 2 GB of scans are kept on disk with no age limit, notice or control. | `level2.ts:14`, `:268-272`. | A smaller limit, an age limit, and a line in About with a button to clear. | medium | |
| D42 | Correlation paints ordinary rain in the colors that mean heavy rain next door. | CC 0.98 against 51 dBZ: distance 1.2. | A second built-in palette for correlation that keeps its bright colors for the low values that matter. | small | |
| D43 | A radar cannot be chosen by typing, and few things have keys. | `sites.ts:98-103`; `controls.ts:11`. | A search box for an ID or a name. More keys. | medium | |
| D44 | Loop controls are three named speeds, four lengths and a fixed pause. | `loop-bar.ts:3`, `player.ts:10-15`. | Frames per second, and a hold on the newest frame in seconds. | medium | |
| D45 | The storm list is not a table. | `storm-panel.ts:126-150`. | A sortable table in the Full view. | medium | |
| D46 | Raw velocity never says its limit. | The limit is known per beam (`types.ts:41`) and never shown. | Add it to the Full reading. | medium | |
| D47 | A downloaded scan waits for the disk before it is decoded. | `level2.ts:101`; each save reopens every cached file. | Decode first, save in the background. | small | |
| D48 | One window test fails in the hour after midnight. | `e2e/sky.spec.ts:86` expects a time without a date; a picture from "62 minutes ago" then has yesterday's date. Failed 3 of 3 at 12:58 AM. | Accept the date. | small | |
| D49 | Echo under 5 dBZ can never be shown. | `colors.ts:20`. | "Lowest value shown" in the Colors panel. | small | |

### Large items, listed and not started

| # | Item | Why it is large |
|---|---|---|
| L1 | A tilt, a radar or a map position per map. | The tilt is one value for the whole window (`main.ts:134`), the loop and the live pictures are keyed by product alone, and there is one MapLibre map. It touches the page's whole data flow and the saved view. |
| L2 | One settings store for every fixed cut-off (storm strength, age limits, line widths, lightning fade, map style). | About thirty constants in a dozen files, each needing a default, a check and a control. |
| L3 | Watches, county-based warnings, sounds and notifications. | This is phase 4 of the plan. Until then the panel has to say plainly what it leaves out (D6). |
| L4 | Keeping loop pictures on the graphics card, and one framebuffer per map. | A redesign of the drawing layer. It should follow a measurement on a Mac (D5, D30), not come before it. |

[rs-store]: https://apps.apple.com/us/app/radarscope/id288419283
[rs-dtn]: https://www.dtn.com/radarscope-4-0/
[wf-home]: https://www.weatherfront.com/
[wf-app]: https://app.weatherfront.com/
[wf-guide]: https://static.wxfront.com/StaticSite/weatherfront-user-guide-2026-08-05.pdf
[wf-data]: https://www.weatherfront.com/data-sources
[wf-store]: https://apps.apple.com/us/app/weatherfront-radar-models/id6739154126
[ro-home]: https://www.radaromega.com/
[ro-guide]: https://www.radaromega.com/PDF/RadarOmegaUserGuide.pdf
[ro-store]: https://apps.apple.com/us/app/radaromega/id1439881811
[ro-play]: https://play.google.com/store/apps/details?id=com.radarx.stormmapping.stormmapping&hl=en_US&gl=US
[ro-cp]: https://cycloneport.com/radaromega-weather-radar-app-weather-station-app/
