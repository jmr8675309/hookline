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
| D1 | Colors cannot be changed at all, and there is no way to make the radar see-through. | Palettes, warning colors and satellite colors are constants (`colors.ts:44`, `alerts.ts:7-15`, `satellite-colors.ts:12`). The lookup table was cached under a name with no palette in it (`radar-layer.ts:213`). The shader had no opacity (`shaders.ts:18`). | The Colors panel (Part 2 of the work). | large | Yes: `6dec0a2` |
| D2 | The legend labels only its two ends, and is drawn evenly by value. | `legend.ts:46-54`. Rain: the first five of ten colors share 14 of 170 pixels, 6 of 70 with eight maps. In the Simple view it says "5 ... 80 dBZ" while the reading says "Heavy rain or snow". | Values along the bar, evenly spaced by legend value, from the same palette as the map. Step names in the Simple view. | medium | Yes: `6dec0a2`, `8f8691c`, `59e1615` |
| D3 | Most palettes get darker as the weather gets stronger, the code says the opposite, and no test looks. | L\* of reflectivity: 84 at 42 dBZ, 44 at 64 dBZ. Simulated red-green color blindness: 64 dBZ against 19 dBZ, distance 2.1. Comment at `colors.ts:43`. | Correct the comment. Add color-blind friendly palettes whose lightness only rises, with a test that measures it. | medium | Partly: `6dec0a2`. The comment is true now, a test measures lightness, and each product has a built-in palette whose lightness rises all the way. The usual palette still falls after 42 dBZ. |
| D4 | Warning outlines have the colors of what lies under them, and green means both flash flood and rain. | See "three things" above. Marine against 49 dBZ: 5. Snow squall against velocity: 3. | New outline colors that stay at least 15 away from every built-in default palette, the old ones kept as a "Traditional" set, and a hint in the Colors panel when an outline is hard to see. | small | Yes: `6dec0a2`, `465cccd`, `6c0d653` |
| D5 | The Mac slowdown cannot be diagnosed from the app. | No use of `runningUnderARM64Translation`, of the graphics status or of any frame time in `src`, `e2e` or `scripts`. `map.ts:68` takes MapLibre's defaults. | Say so on screen when the Intel build runs on an Apple chip, and when graphics run in software. Measure frame time and show it in About. | medium | Partly: `296302d`. The app now says what it runs on and measures frames. No Mac was at hand, so the cause is still unknown. |
| D6 | The Warnings panel covers 11 event names and never says so. | `alerts.ts:6-16`. On the live feed that night 772 alerts were active, 171 were asked for, and 173 of the rest had names ending in "Warning" (blizzard, winter storm, high wind, gale and so on). | One fixed line in the panel and in About: which kinds are shown, which are not, and where to look for those. | small | Yes: `6ee8839`, `1306efe` |
| D7 | The Simple view says more than the data knows. | `catalog.ts:105`: "Wind 45 mph toward the radar", though the radar sees only the part along the beam. 0 m/s reads "Wind 0 mph away from the radar". -20 dBZ reads "Very light, may not reach the ground", though it is often not weather at all. | Reword: "Moving toward the radar at 45 mph", with a note that wind across the beam does not show; "no movement toward or away" near zero; allow for "not weather" at the weak end. | small | Yes: `2443500` |
| D8 | The map says "Hail 0.50 in" when the radar said under 0.50 in. | `storm-layer.ts:29` ignores `hail.under`, which `storm-view.ts:62` uses. | Print "Hail under 0.50 in". | small | Yes: `bd33670` |
| D9 | After the PC sleeps, ended warnings can stay on the map as if in effect. | `alert-panel.ts:60` goes by a clock that pauses during sleep (`steady-time.ts:37`). | Count the time slept. Draw an outline that may have ended differently and keep it out of the count. | medium | Yes: `b973ca4`, `c98c50c` |
| D10 | Hookline's own velocity is never compared with the radar's own. | `scripts/check-accuracy.ts` compares reflectivity only. The decoder for the radar's own unfolded velocity exists (`level3/digital.ts:72`). | Extend the script: share of gates within 2 m/s, and share off by a whole wrap. | medium | Yes: `5c342e0`. It found a new fault: see Part E. |
| D11 | One failed read of `settings.json` wipes every other setting. | `store.ts:5-10` turns any error into "no file"; `store.ts:26` then writes only the one changed entry. Reproduced with one busy read: the view and the accepted disclaimer were gone. | Treat only a missing file as empty. Otherwise try again, then refuse to write. Keep a damaged file as `settings.json.bad`. | small | Yes: `c0477c1` |
| D12 | The number on the Warnings button, and its tornado color, are for the whole country. The list is not by distance. | `alert-panel.ts:83-87`. That night the button said 8 for a radar in Oklahoma; the nearest of the 8 was 1,400 km away. | Count and list what is within reach of the chosen radar first, then "elsewhere". | medium | Yes: `9715f99`, `b1498be`, `8b815b9` |
| D13 | Warnings that have not started yet are shown as in effect. | `alerts.ts:70-103` never reads `onset`. On the live feed 40 of 151 kept warnings started later, up to 36 hours later. | Read the start, say "Starts Sat 1:00 PM". | small | Yes: `e5ead5a`, `b2ec663` |
| D14 | Flood warnings are hidden at the start, the count gives no hint, and the choice is forgotten. | `alert-panel.ts:39` and `:83`. Live: 151 kept, the button said 8. | Say how many are hidden. Save the choice. | small | Yes: `592777b`, `79516ef` |
| D15 | A warning list up to 3 minutes old looks current, and never shows when it was updated. | `alert-panel.ts:7`, `LATE_MS = 180_000`. | Always show "Updated 8:31 PM". Speak up after two missed checks. | small | Yes: `9e479e1` |
| D16 | The reading speaks where the map draws nothing. | `colors.ts:166`: values under the lowest shown value are not drawn, yet a blank patch reads "Very light, may not reach the ground". | Say "too weak to be drawn" (Simple) or "(not drawn)" (Full), from the palette in use. | small | Yes: `aa2dd6d`, `cbb9127` |
| D17 | Values past the end of a palette take the end color, and the legend does not say so. | `colors.ts:146-147`. 90 m/s looks like 60 m/s. | Mark the ends of the legend "or more" and "or less" where data can go further. | small | Yes: `8f8691c`, `59e1615` |
| D18 | The fastest winds toward and away fade to nearly the same white. | Ends `#e3f8ff` and `#fff3dc` (`colors.ts:29-30`): distance 19 at 60 m/s, against 104 at 30 m/s. The test stops at 45 m/s. | Keep the hue at both ends, and test the whole range. | small | Yes: `6edcaa8`, `0a1d7fc` |
| D19 | Recovery after a lost connection is slow, and the alarm outlives the outage. | `radar-service.ts:194` waits up to 5 minutes; nothing tells the main process that the connection is back. | Pass the page's "online" on. Clear the alarm when data arrives. | small | Yes: `28df0bd`, `0f94f8f` |
| D20 | Each new picture is scanned three times on the window's thread. | `radar-layer.ts:209`, `main.ts:115`, `legend.ts:14` use slow loops: 12 ms against 1 ms for one sweep, measured. | Plain indexed loops. | small | Yes: `f0219fc` |
| D21 | Each step of a loop rewrites every map's heading N+1 times. | `main.ts:420-423` and `:491`; time formatting builds a new formatter each time (`main.ts:111`). 144 formats a step with 8 maps. | Describe once per step. Keep the formatters. | small | Yes: `d981d63` |
| D22 | Help can only be read for the product already chosen. | `controls.ts:44-48` closes the menu on choosing; `main.ts:541` shows the active product's help only. | Show the help of the product under the pointer or the keyboard. | small | Yes: `5227a07` |
| D23 | A first start is a dark map of gray rings with one line of small gray text. | `index.html:48`; `main.ts:426` returns before any message. | A sentence in the middle of the map: "Click a circle to choose a radar". | small | Yes: `7b094e3` |
| D24 | The storm list and the storm labels ignore the Simple view. | No use of `simple` in `storm-panel.ts`, `storm-layer.ts` or `storm-view.ts`. It says "TVS", "dBZ", "VIL". | Plain words in the Simple view. | medium | Yes: `34c5e6a`, `628c739`, `7f271ba` |
| D25 | No time on screen names its zone, and there is no UTC. | `main.ts:631`, `:111`, `loop-bar.ts:5`, `alert-panel.ts:11`, `storm-panel.ts:112`. | Add the short zone name everywhere. A UTC switch in the Full view. | medium | Yes: `cc246f5`, `7b81414` |
| D26 | No choice of units; storm movement is rounded to eight compass words. | `catalog.ts:77`, `storm-view.ts:54`, `motion.ts:28`. | A units setting (mph, kt, m/s; mi, km, nmi). Degrees and knots in the Full view. | medium | Yes: `90a6934`. The full view chooses mph, kt or m/s and mi, km or nmi; storm movement there reads "from 250° at 35 kt". The simple view keeps mph, miles and compass words. |
| D27 | Storm-relative velocity always removes the average of all storms. | `main.ts:308`, `motion.ts:13-19`. With one right-moving storm among four, the error is 9 m/s. | "Use this storm's movement" in the storm list, and a typed movement. | medium | Yes: `50ea694` |
| D28 | Most of what the user sets is forgotten at the next start. | Only the radar, the disclaimer and five view fields are saved (`api.ts:55-64`). Tilt, loop speed and length, hidden warning kinds, storm switches and the map position are not. | Save them, each under its own key. | medium | Yes: `79516ef`, `38c61e9` |
| D29 | Loading a loop unpacks every scan whole for one tilt, and again for each tilt change. | `decode-worker.ts:63-67`, `loop-service.ts:162`. 1.2 seconds of CPU a scan, measured. | Unpack only the records of the wanted tilt. | medium | Yes: `a71c25e` |
| D30 | Several maps copy the whole picture many times a frame. | `radar-layer.ts:127-156`: two readbacks, then two full copies and a canvas copy per map. Not measured on a Mac. | Measure first. Then reuse the textures and skip the copy for the map under the pointer. | medium | Partly: `2e8d22e`. The textures are made once. Not measured on a Mac. |
| D31 | A loop is held twice in memory, and the main copy is mostly pictures nobody asked for. | `loop-service.ts:145-151`: asking for one measurement stores all six. An 80-scan loop keeps reflectivity for 44 scans only. | Store what was asked for. | medium | Yes: `f562979` |
| D32 | Every circle of a live scan sends and uploads every map again. | `radar-service.ts:138` gives each circle a new id; `main.ts:673` treats it as a new scan. | Skip pictures whose sweep did not change. | medium | Partly: `bbf3223`. An unchanged picture is left alone on the page. It is still sent from the main process. |
| D33 | "mi from the radar" is the length along the beam, not over the ground. | `sample.ts:20`, `main.ts:561`. Two maps side by side can disagree. | Show the ground distance. | small | Yes: `a6e92f3` |
| D34 | Hail words start just under the sizes they name, with no source. | `catalog.ts:107`: 25 mm is "Quarter-size" but reads 0.98 in. | Use the real sizes and cite the NWS chart. | small | Yes: `e5e06a0`, `b77ee43` |
| D35 | "Cloud top" is stated as fact below -40 °C. | `satellite-colors.ts:76`; the app's own help says cold ground can look like cloud. | "Likely cloud top". | small | Yes: `6098e2a` |
| D36 | "Tilt" is never explained. The Simple legend said "dBZ" and "Range folded". | `controls.ts:120`; `index.html:55`. | One sentence in the tilt menu. Plain words on the Simple legend. | small | Yes: `10cce63`, `0ffbe57`, `ce11198` |
| D37 | The help says "Yellow is heavy", but the reading calls yellow "Steady". | `catalog.ts:27` against `catalog.ts:104`. | Take the color words out of the help; the legend now names the steps. | small | Yes: `cd150a1` |
| D38 | Keys are listed only deep in About, and the map-count button says "1x". | `index.html:34`, `:68-75`. | "1 map". Keys in tooltips and beside the first six products. | small | Yes: `58a4337` |
| D39 | Failed picture loads are tried again every 5 seconds for ever. | `player.ts:328`, `pictures.ts:80`: 2,080 failed loads a minute with a 40-scan loop offline. | Double the wait each time, up to a minute. | small | Yes: `8817449` |
| D40 | Outlines of now lie on past scans with no note on the map. | The sentence exists only inside the panel (`alert-panel.ts:115`). | A short notice while a past scan is shown. | small | Yes: `9879722` |
| D41 | Up to 2 GB of scans are kept on disk with no age limit, notice or control. | `level2.ts:14`, `:268-272`. | A smaller limit, an age limit, and a line in About with a button to clear. | medium | Yes: `f25a2ef`, `372227b`, `ce056af`, `908c011` |
| D42 | Correlation paints ordinary rain in the colors that mean heavy rain next door. | CC 0.98 against 51 dBZ: distance 1.2. | A second built-in palette for correlation that keeps its bright colors for the low values that matter. | small | Yes: `6dec0a2` ("Low values stand out") |
| D43 | A radar cannot be chosen by typing, and few things have keys. | `sites.ts:98-103`; `controls.ts:11`. | A search box for an ID or a name. More keys. | medium | Yes: `cfe410a`, `61ad014` |
| D44 | Loop controls are three named speeds, four lengths and a fixed pause. | `loop-bar.ts:3`, `player.ts:10-15`. | Frames per second, and a hold on the newest frame in seconds. | medium | Yes: `f45a7d2` |
| D45 | The storm list is not a table. | `storm-panel.ts:126-150`. | A sortable table in the Full view. | medium | Yes: `bd7611e` |
| D46 | Raw velocity never says its limit. | The limit is known per beam (`types.ts:41`) and never shown. | Add it to the Full reading. | medium | Yes: `c0bf409` |
| D47 | A downloaded scan waits for the disk before it is decoded. | `level2.ts:101`; each save reopens every cached file. | Decode first, save in the background. | small | Yes: `44ca281`, `0c5e5b0` |
| D48 | One window test fails in the hour after midnight. | `e2e/sky.spec.ts:86` expects a time without a date; a picture from "62 minutes ago" then has yesterday's date. Failed 3 of 3 at 12:58 AM. | Accept the date. | small | Yes: `9d8c0cd` |
| D49 | Echo under 5 dBZ can never be shown. | `colors.ts:20`. | "Lowest value shown" in the Colors panel. | small | Yes: `6dec0a2` |

### Large items, listed and not started

| # | Item | Why it is large |
|---|---|---|
| L1 | A tilt, a radar or a map position per map. | The tilt is one value for the whole window (`main.ts:134`), the loop and the live pictures are keyed by product alone, and there is one MapLibre map. It touches the page's whole data flow and the saved view. |
| L2 | One settings store for every fixed cut-off (storm strength, age limits, line widths, lightning fade, map style). | About thirty constants in a dozen files, each needing a default, a check and a control. |
| L3 | Watches, county-based warnings, sounds and notifications. | This is phase 4 of the plan. Until then the panel has to say plainly what it leaves out (D6). |
| L4 | Keeping loop pictures on the graphics card, and one framebuffer per map. | A redesign of the drawing layer. It should follow a measurement on a Mac (D5, D30), not come before it. |

## E. After the work

Written on December 25, 2026, against the branch `review-and-colors`: more than 140 commits on top of
`d40b1e0`, one fix per commit, each with a test. Nothing was pushed, published or released. The
"Done" column of Part D names the commits of each item.

How the work was checked: every group of fixes was read by a second reviewer who did not write it
and whose job was to find faults. Those reviews found more faults in the new code: 19 in the second round of fixes, 7 in the units,
23 on the Mac side, and 17 more in the fixes for those. They were fixed too, each again with a
test, apart from the ones listed below as left for the owner. Findings that a second reader could
refute were dropped.

### Checks at the end

| Check | Result |
|---|---|
| `npm run typecheck` | Clean. |
| `npm test` | 2,029 of 2,029 passed, in 89 files. 0.1.0 had 752 in 57. |
| The same unit tests on a copy with Mac line endings, in the time zones UTC, Tokyo, St. John's and Auckland | 2,020 of 2,020 passed in each. GitHub's Macs run in UTC with those line endings. |
| `npm run e2e` (window tests, hidden window) | 217 passed, none failed, 1 skipped (it needs the packaged app, see the next row). 0.1.0 had 139 passed, 1 failed. An earlier full run on this branch had 1 failure, which was a real fault: a menu could open outside a window that had been made narrower. Fixed in `b6c47b8`. |
| The packaged Windows app on live radar (`e2e/packed.spec.ts`) | Passed. It drew live radar with 4 maps, then with 4 maps and with 1 map at pixel ratio 2 (2880 x 1640 pixels), at 60 to 62 frames a second on this PC. The path for a computer without a graphics card passed 3 times of 3. |
| `node scripts/check-accuracy.ts` on live data | Reflectivity: 30,727 of 30,727 gates at KBOX and 49,821 of 49,821 at TJUA within 1 dB. Velocity, new: 99.95% of 355,376 gates at TJUA and 98.67% of 59,696 gates at KBOX within 2 m/s of the radar's own unfolded velocity; the rest are off by whole wraps. |
| The Downloads workflow, started by hand on the branch on GitHub ([the run](https://github.com/jmr8675309/hookline/actions/runs/51850674108)), nothing released | All three builds passed. On both Macs 2,028 unit tests passed and 1 was skipped (Windows only). On the Apple-chip Mac (macOS 15.8.3, a virtual M1, drawn by Apple's Metal) the finished app in a shown window moved the map at 57 frames a second with 4 maps and at 61 with one map of 2048 x 1146 pixels at pixel ratio 2. The Intel Mac, which has no graphics card, opened the app and loaded live radar. Both `.dmg` files opened and passed. This was run after the rest of Part E was written. |
| Pictures of the real app | 55 pictures on live data from KBOX and 55 from TJUA (San Juan), by `scripts/review-shots.ts`. No page errors. First picture 6.5 seconds after the start at KBOX, as before (6.6). KBOX had no storms on the afternoon of the 25th, so the storm table, the storm list and storm-relative velocity were photographed at TJUA, which had 12. A chosen set is in `docs/review/after/`; files that begin with `tjua-` are from San Juan. |

### What changed, in plain words

**Colors (Part 2 of the work).** A Colors panel in both views. In the simple view the colors have
names ("Heavy rain or snow") and a click changes one. In the full view the color points have exact
values and can be added, moved and removed. Each product has built-in palettes, among them
color-blind friendly ones whose lightness only rises. The radar can be made see-through. Warning
outlines and the satellite picture have colors of their own. Everything is kept over a restart,
shows on the map and on the legend at once, and can be undone. Color table files (`.pal`) can be
imported and exported, and come back with the same colors. Proof:
`docs/review/after/tjua-colors-simple-heavy.jpg` (heavy rain made pink in the simple view, on the
map and on the legend), `docs/review/after/colors-full.jpg`, and the window tests in
`e2e/colors.spec.ts`, which restart the app and read the colors off the map.

**Reading the map.** Legends have values along the bar, or words in the simple view, and say "or
more" where data can go past the end. Every time names its zone, and the full view can write UTC.
The full view chooses its units. The reading under the pointer gives the ground distance, says
when a value is too weak to be drawn, and gives the speed limit of raw velocity. The words of the
simple view no longer claim more than the radar knows ("Moving toward the radar at 45 mph").

**Beginners.** A first start says what to do. "Tilt" is explained. The help of a product can be
read before choosing it. The storm list and the storm labels use plain words in the simple view.

**Experts.** Knots, m/s, km and nautical miles. Storm movement as "from 250° at 35 kt". A storm
table that sorts by any column. Storm-relative velocity with one chosen storm's movement or a
typed one. Frames per second and a hold time for loops. A radar chosen by typing. Keys for the
next map, the newest scan, the panels and lightning.

**Warnings.** The panel says which kinds it shows and which it leaves out. It counts and lists
what is near the chosen radar first. It says when a warning has not started, how many are hidden,
and when the list was last updated. After the computer slept, an outline that may have ended is
drawn differently and not counted. A notice on the map says when the outlines of now lie on a
past scan.

**Speed and memory.** A loop reads only the tilt on screen, holds only what was asked for, and
changes product from memory. The slow loops over each new picture are plain ones now, and a
loop step writes each heading once. The radar textures are made once per map and not per frame.

**Not losing things.** One unreadable settings file no longer wipes the others. The tilt, the
loop settings, the units, the panels' choices and the place of the map are kept. A lost
connection is noticed at once when it is back. Failed loads wait longer each time. Saved scans
stop at 500 MB and two days, and About shows and clears them.

**The Mac.** See its own section below.

### Before and after

| Before | After | What to look at |
|---|---|---|
| `before/full-REF.jpg` | `after/full-REF.jpg` | The legend: two numbers became ten. The time names its zone. The bar has the loop's speed and hold, and "1 map" where it said "1x". |
| `before/simple-REF.jpg` | `after/simple-REF.jpg`, `after/tjua-simple-REF.jpg` | The simple legend says Light, Steady, Heavy where it said "5 ... 80 dBZ". |
| `before/full-RAINT.jpg` | `after/full-RAINT.jpg` | The rain legend gives each amount the same room. |
| `before/full-CLASS.jpg` | `after/colors-warnings.jpg`, `after/full-CLASS.jpg` | Flash flood outlines are cyan and no longer the green of "Rain". No flash flood warning was in effect on the afternoon of the 25th, so the new color is shown in the Colors panel and not on a live outline. |
| `before/full-maps-8.jpg` | `after/full-maps-8.jpg` | Eight legends that can be read. |
| `before/warnings.jpg` | `after/warnings.jpg` | Which kinds are shown, what is near and what is elsewhere, and when the list was updated. |
| none | `after/tjua-storms-table.jpg` | 12 real storms as a table, in knots, nautical miles and UTC. |
| none | `after/tjua-full-SRV.jpg` | The heading says whose movement was taken out: "from 58° at 24 mph, average of 11 storms". |
| none | `after/search.jpg`, `after/units-reading.jpg`, `after/loop.jpg` | Typing a radar's name; a reading in nautical miles and UTC; a loop with its speed. |

### Scores again

The same scale. Where a score did not move, that is said.

| | Before | After | Why |
|---|---|---|---|
| Accuracy | 6 | 7 | The words now match what the radar knows (D7, D8, D16, D33, D34, D35), and the ends of the legends say when data goes further (D17, D18). Velocity is now compared with the radar's own, and that found a fault that is **not fixed**: at long range Hookline unfolds some gates the radar's own does not, up to 1.8% of the lowest tilt at KENX and 1.3% at KBOX today. KDP, VIL and echo tops made by Hookline are still unproven in strong storms. |
| Speed | 4 | 6 | Raised from 5 after GitHub's Apple-chip Mac moved the map at 57 to 61 frames a second in a shown window. It is not higher because the owner's own Mac, where 0.1.0 crawled, is still not measured. Real gains in loops (D29, D31) and in small things (D20, D21, D47). On this PC a single product draws as fast as before (16 to 640 ms, the slow ones are downloads), and the packaged app held 60 frames a second with a Retina-size canvas. But the score was low because of the Mac, and **the Mac is still not measured**. What changed is that the app now says what it runs on and how fast the map moved, so the next report from a Mac will name the cause. Several maps still copy the picture more often than needed (D30 partly, L4). |
| Readability | 5 | 7 | Legends, time zones, outline colors and the color-blind palettes. The usual palette still gets darker above 42 dBZ (D3 is only partly done: the honest palettes are a choice, not the start). Nothing was seen by eye in a visible window or with a Mac's fonts. |
| Ease for beginners | 6 | 7 | D22, D23, D24, D36, D37, D38 and the simple Colors panel. No beginner has tried it; this is judged from the screens. The simple view still shows six products whose pictures need explaining. |
| Depth for experts | 5 | 7 | D25, D26, D27, D43, D44, D45, D46. Still missing: a tilt, a radar or a place per map (L1), cross sections, and everything in phases 4 to 10 of the plan. |
| Customization | 2 | 6 | Colors, opacity, units, UTC, loop speed, and everything remembered. Not yet: the fixed cut-offs for storms and ages, line widths, the map's own style, text size (L2). |
| Warnings | 5 | 6 | D6, D9, D12, D13, D14, D15, D40: the panel is honest about what it covers and how fresh it is. It still has no watches, no county-based warnings, no sound and no notification (L3), and a tornado or severe thunderstorm outline was again only seen in tests: none was in effect anywhere on the 25th. |
| Reliability | 7 | 7 | More is guarded (D11, D19, D39, D41, quitting, saving) and far more is tested: 752 unit tests became 2,029 and 141 window tests became 218. It stays at 7 because the branch is more than 140 commits of new code that no person has used yet, none of it has run on a Mac, sleep and wake were only tested with a faked clock, and under heavy load a hidden test window sometimes died on this PC ("worker process exited unexpectedly", code 3221226505) for a reason that was not found. |

### What is still weak

1. **The Mac is unproven.** See below.
2. **Velocity unfolding at long range** differs from the radar's own in up to about 2 of 100 gates. `scripts/check-accuracy.ts` now reports it. Not fixed: the radar's own is an estimate too, and it needs a careful look at which one is right.
3. **The usual reflectivity palette** still breaks the rule that stronger is lighter. Changing the starting colors of the app is a choice for the owner.
4. **Live scans** still send every picture again for each new circle from the main process (D32 partly).
5. **Several maps** still cost more per frame than they should (D30 partly, L4).
6. **A hidden test window sometimes dies** when many tests run at once on this PC. It was seen four times during this work, each time while other test runs were going on at once, and never in a full run by itself. Not understood.
7. **`describeNone`** ("The radar gave no movement for storm A1 at this scan") is also shown when that scan's storm file is only missing. Small, found late, not changed.
8. **KCBW**, the one radar in the accuracy check that never answered, was never compared.

### What could not be checked

- **A Mac in front of a person, by me.** GitHub's Macs built it, ran the unit tests and opened the finished app (see the checks above). After this was written the owner checked it on an M5 with macOS 27: 60 frames a second or more with 1, 4 and 8 maps, and 7 window tests failed there, none of them a reason to hold the release. The results are in `docs/mac-check.md`.
- **A visible window.** All tests and pictures used the hidden one. Hover, the system's color picker and the file windows for `.pal` files were not seen.
- **The Windows installer.** Not run by this review. (The owner has 0.1.0 installed, so it has run at least once.)
- **Severe weather.** No tornado, severe thunderstorm or flash flood warning was in effect on the afternoon of the 25th, and no storm had hail or rotation.
- **Real sleep and wake.** Only with a faked clock.
- **The changes to the GitHub workflow.** They run only on GitHub.
- **A real person** who is a beginner, color-blind, or a forecaster.

### The Mac

No Mac was at hand while the work was done, so most of this part is reasoning and preparation. The one piece of proof came at the very end, from GitHub's Macs, and is in the checks above: the Apple-chip build draws at full speed there. That makes a fault in the drawing code less likely and the wrong file, or something particular to the owner's Mac, more likely.

*Why it was slow.* Reading the drawing code found no path that is slow on Apple graphics with one
map: nothing is read back from the graphics card, nothing repaints without a reason, and the
textures are ordinary. That leaves two causes that can make one map move at one frame a second:
the Intel file running translated on an Apple chip, or the map being drawn without the graphics
card at Retina size. Neither is proven.

*What was done about it.*
- The app says on the map when the Intel file runs on an Apple chip, and when no graphics card draws.
- About ends with a line for bug reports: system, chip, what draws the map, Chromium's graphics status, the screen, the size of the map, power and heat, and how fast the map last moved, with how long the page itself worked. That line tells the causes apart. `docs/mac-check.md` says how to read it.
- The map and the color bars follow a change of the screen's pixel ratio.
- A Mac menu bar, a dark title bar, settings saved on every way of quitting with a limit of three seconds, and a font for numbers that exists on a Mac.
- The README gives the first-open steps for current macOS and names macOS 13 as the oldest that works.
- The build on GitHub's Macs can now open the finished app in a shown window at Retina sharpness and print that line, and opens the `.dmg` itself. Both steps are new and cannot stop a release.

*What was checked from Windows.* The unit tests pass with Mac line endings in four time zones. No
file name differs from its import by letter case. Four reviewers then read the branch for anything
that passes on Windows and would fail or misbehave on a Mac. They found no unit test that
would fail there, nothing wrong in the times or the languages, and nothing in the menus, the keys,
the quitting or the fonts. They found three things. Nothing was prepared for the next version: done
since, see below. The test on GitHub's Intel Mac needs the radar KMHX to be on the air: unchanged,
and "Re-run failed jobs" gets past it. And one disputed point: a first window of 1440 by 900 is
taller than the free screen of a 13- or 14-inch MacBook, so the bar might open behind the Dock.
The second reader thinks that macOS cuts such a window to fit by itself. The first window is now
sized to the free screen anyway (`2c53225`), which is certain to help a narrow screen and a small
Windows laptop.

*What has to happen on a Mac.* `docs/mac-check.md` is the list: read the line, run the tests, look
at twelve things by hand.

### Left for the owner

Not started, because each is large, changes the release, or is a choice:

- **L1 to L4** in Part D.
- **One Mac download for both chips** (a universal build). It would end the wrong-file mistake for good, and makes the file about twice as large. The packaging tool can do it without a new library.
- **A larger largest canvas** for 5K and 6K screens. Today one map on such a screen is drawn a little less sharp than the screen.
- **The Mac icon's size**, which fills more of its square than Apple's icons do and so looks larger in the Dock. And Zoom In and Zoom Out in the Mac's View menu: left out, because each step makes a sharp screen draw many more pixels and the zoom is remembered.
- **Running the window tests on GitHub's Macs.** Today only the finished app's test runs there.
- **The settings folder on a Mac disk that tells capitals apart.** The app is now named "Hookline" with a capital letter. On such a disk (rare) 0.1.0's settings are not found. About six lines would look in the old folder.
- **Velocity unfolding at long range** (above).
- **The release itself.** The branch is prepared for 0.2.0 by one commit (`4130ab6`): the number, the notes in `docs/releases/0.2.0.md` and the README. Nothing is tagged. A tag without its notes now fails in the first step of its build and not in the last (`04f30dd`), and `tests/release.test.ts` fails when the number, the notes and the README disagree.

### Choices that could well be made the other way

- Flash flood outlines are cyan now; the old colors are the "Traditional" set.
- The ends of the velocity palette keep their hue and no longer fade to white.
- Saved scans stop at 500 MB and two days (0.1.0 kept up to 2 GB for ever).
- The full view starts in mph and miles, not knots.
- Storm movement in the full view is always "from N° at ...", as wind is written. The simple view keeps "toward the northeast".
- m/s keeps one decimal. A typed storm speed stops at 230 mph, 200 kt or 102 m/s.
- The simple view has no units choice and no UTC.
- Quitting waits at most three seconds for the settings to be written.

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
