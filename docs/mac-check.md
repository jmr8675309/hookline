# Checking Hookline on a Mac

Written on December 25, 2026, for whoever sits at a Mac with this branch (`review-and-colors`).
Everything on the branch was written and tested on a Windows PC. Since then GitHub's Macs have built and
tested it once (see the next section). The owner then checked it on a real Mac and it passed (see the section after that). This page says what to run, what
to look at, and how to read what the app says about itself.

The background is in `docs/review.md` (Part E has a section on the Mac) and in
`implementation_plan.md` ("Where things stand").

## What GitHub's Macs showed (December 25, 2026)

The Downloads workflow was started by hand on the branch at commit `4a722a6`: [the run](https://github.com/jmr8675309/hookline/actions/runs/51850674108).
It released nothing. All three builds passed, and so did both new Mac steps.

- **Unit tests on both Macs:** 2,028 passed, 1 skipped (it is for Windows only).
- **Apple chip** (macOS 15.8.3, "Apple M1 (Virtual)", drawn by "ANGLE Metal Renderer: Apple Paravirtual device"),
  the finished app in a **shown window** on live radar: 57 frames a second with 4 maps, 57 with 4 maps at
  pixel ratio 2, and 61 with one map of 2048 x 1146 pixels at pixel ratio 2. In the hidden window it read
  32 to 52. No graphics process crashed, and the page worked 3 ms at most in a slow frame.
- **The first window** came out 1024 x 653 on that Mac's 1024 x 768 screen, so the new sizing ran and kept the
  window inside the free part of the screen.
- **Intel Mac** (no graphics card): the app opened, said that it cannot draw the map, and loaded live radar and
  the satellite picture, hidden and shown.
- **The `.dmg`** of both: the seal is whole, the app inside is made for the right chip, and it opens and passes
  the same test straight from the file.

What this does and does not say: the `arm64` build draws at full speed with Apple's Metal graphics on macOS 15,
in a virtual machine. It says nothing certain about an M5 with macOS 27. But it makes the first cause below
more likely than a fault in the drawing code.

## What the owner's Mac showed (December 25, 2026)

Commit `7e8869a` was checked on a MacBook with an Apple M5, macOS 27.0.1, the built-in Retina screen, on
battery. **It passes: nothing was found that should stop the release.**

- **Map speed** (packaged `arm64` app, real window, live radar): 62 frames a second with 1 map of 2880 x 1458
  pixels, 62 with 4 maps, 60 with 8 maps. No frame of the page took 50 ms or more. Drawn by "ANGLE Metal
  Renderer, Apple M5"; the graphics process crashed 0 times.
- **The one frame a second of 0.1.0 did not appear.** Likely cause, not proven: file times suggest that the
  Intel build of 0.1.0 was run on this Mac first and the `arm64` build was installed about five minutes later.
- **Checks:** typecheck, build and packaging pass. Unit tests: 2,028 passed, 1 skipped (Windows only).
  `packed.spec` in a shown window with `arm64` and graphics required: passes. The app's seal is whole.
- **Window tests:** 210 passed, 7 failed, 1 skipped. None of the 7 stops a release:
  - `products.spec.ts:249`, `radar.spec.ts:53`, `reading.spec.ts:159`: with one map the velocity color bar
    shows only its end numbers and 0. The Mac's font is wider: the space between "≤-135" and "-90" is about
    5.5 px and `GAP` in `src/renderer/legend.ts` is 6. Seen in the real window too. Not fixed yet.
  - `products.spec.ts:625`: long product names are shortened more than the test allows (for example
    "Differential reflectivity (ZDR)" loses 116 of 195 px at 900 px wide with 8 maps). No buttons overlap.
  - `kept.spec.ts:156`: fails now and then; it reads settings.json before the save that waits 250 ms. A
    fault of the test. With a poll it passed 5 of 5.
  - `staying-up.spec.ts:29`: needs SwiftShader, and WebGL2 does not start with it on this Mac. The app
    rightly says that it cannot draw the map. A fault of the test.
  - `speed.spec.ts:88`: the map ran at 60 frames a second although the test asked for 5. Not looked into.
- **By hand, all work:** the first window above the Dock with the safety line visible; dark title bar and
  export window; the menu bar and About; Cmd+C, V, H, W, Q and full screen; settings kept after Cmd+Q; the
  red button quits the app; the color picker; 8 maps in a 900 px window in the Simple view.
- **Memory with 8 maps:** about 1.1 GB, added up over all processes, which may count shared memory twice.
- **Not checked:** saving and importing a .pal file through the real file windows, sleep with a loop on
  screen, moving the window between two screens, the first opening of the downloaded `.dmg`, and the
  settings of 0.1.0 carried over to 0.2.0.

## The open question

*Answered for this Mac by the section above. Kept for the next Mac that is slow.*

On the owner's Mac (Apple M5), version 0.1.0 moved the map at about one frame a second. The cause
was never found. Reading the drawing code gave two causes that can make one map that slow, and
neither is proven:

1. **The Intel file (`x64`) was installed on an Apple chip.** macOS then translates the whole app.
2. **The map was drawn without the graphics card** (in software), at the full size of a Retina screen.

With one map the drawing code itself has no slow path on Apple graphics that reading could find:
nothing is read back from the graphics card, nothing repaints without a reason, and the textures
are of ordinary kinds. With several maps the picture is copied a few times per frame, which costs
more on a Retina screen (`docs/review.md`, items D30 and L4).

The app can now tell these apart. That is the first thing to read.

## 1. Read the line for bug reports

Open Hookline, drag the map around for a few seconds, then open **About** and scroll to the end.
The last line begins with "For bug reports". On this Windows PC it reads:

> Hookline 0.1.0 · win32 10.0.26300 x64, AMD Ryzen 7 5800X 8-Core Processor · graphics: ANGLE
> (NVIDIA, NVIDIA GeForce RTX 5060 Ti ... Direct3D11) · Chromium: webgl, compositing, raster,
> 2D canvas enabled; graphite disabled_off; graphics process crashed 0 times · screen: scale 1,
> 144 Hz · map: 1 map of 2880 x 1640 pixels, at pixel ratio 2 · power: not on battery · map speed:
> 62 frames a second while the map last moved (23 pictures in 0.4 seconds, no frame of the page of
> 50 ms or more)

How to read it on a Mac:

| The line says | It means | What to do |
|---|---|---|
| `darwin ... x64, translated for an ARM chip` | The Intel file runs on an Apple chip | Install the `arm64` file. This alone can explain one frame a second. The app also says so in a notice on the map. |
| `graphics:` names SwiftShader, llvmpipe or "(no graphics card in use)" | The processor draws the map | Look at the `Chromium:` part for what is switched off, and at `graphics process crashed N times`. A crashed graphics process falls back to software. |
| `graphics: ANGLE (Apple, ANGLE Metal Renderer: Apple M5 ...)` | The graphics card draws | Good. Go on to the speed. |
| `map: ... drawn at D of pixel ratio R` | The map is drawn smaller than the screen asks for | The canvas hit its largest size (4096 pixels a side). Expected on a 5K or 6K screen with one map. |
| `map speed: 55 frames a second ...` and more | Fine | Try 4 and 8 maps too. |
| `map speed:` a low rate, and `page drew and ran scripts for N ms on average` with N large | The page itself is busy | The fault is in Hookline's own drawing code. Send the whole line. |
| `map speed:` a low rate, and `no frame of the page of 50 ms or more` | The page is idle and still gets few pictures | The wait is outside the page: the graphics process or the screen. Send the whole line. |
| `3 pictures in 4.2 seconds of moving, no two in a row` | Too few pictures to give a rate | As slow as before. Send the whole line. |
| `power: on battery` or a heat word other than `nominal` | macOS may be holding the Mac back | Try again on the charger. |

Read it three times: with **1 map**, with **4 maps** and with **8 maps** (drag the map each time
before opening About, and close and open About again: it asks anew each time).

## 2. Run the tests

```
npm ci
npm run typecheck
npm test
npm run build
npx playwright test
```

- `npm test` is 2,029 unit tests. They passed here on a copy with Mac line endings in the time
  zones UTC, Tokyo, St. John's and Auckland. If one fails on the Mac, that is a real finding: it
  would also stop the release, because GitHub's Macs run the same tests.
- `npx playwright test` is the window tests (19 files, about 218 tests). **They have never run on a
  Mac.** GitHub does not run them either, so failures here do not stop a release, but each one is
  worth reading. Expect differences in fonts and in keys. One step in `e2e/kept.spec.ts` is skipped
  on a Mac on purpose (arrow keys on a closed menu).
- On this PC the windows of the tests are kept hidden with `HOOKLINE_HIDDEN=1`. On the Mac that is
  the owner's choice.

Then the finished app:

```
npm run package
HOOKLINE_APP="$PWD/dist/Hookline-darwin-arm64/Hookline.app/Contents/MacOS/Hookline" HOOKLINE_EXPECT_ARCH=arm64 HOOKLINE_EXPECT_GRAPHICS=1 HOOKLINE_SHOWN=1 npx playwright test packed.spec
```

This opens the packaged app in a real window on live radar, moves the map with 4 maps and with
1 map at Retina sharpness, and prints the line for bug reports for each. It fails when the app
was made for the wrong chip or when no graphics card draws the map. Its pictures land in
`test-results/`.

## 3. Look at these by hand

None of these could be seen from Windows.

- **The menu bar.** Hookline's own menus, with "About Hookline" opening Hookline's own About.
  Cmd+Q, Cmd+W, Cmd+H, Cmd+C and Cmd+V in a text field, full screen. Zoom In and Zoom Out were
  left out of the View menu on purpose.
- **Closing and quitting.** Change a setting (the number of maps, a color), press Cmd+Q at once,
  open the app again: the setting has to be there. Close the window with the red button and click
  the Dock icon.
- **The first window.** Remove or rename the settings folder (`~/Library/Application Support/Hookline`) and open
  the app: the whole window, with the bar and the safety line at its bottom, has to be above the Dock. The window
  is now sized to the free part of the screen. That line of code has never run in a shown window.
- **The title bar** is dark.
- **Numbers** in the bar and the legends are not all bold. On Windows they use the font
  Bahnschrift; a Mac has none, and takes the system font.
- **The bottom bar** with long words: Storms with a count, Warnings with "+N hidden", 8 maps, at
  the narrowest window (900 pixels wide), in both views. Nothing may lie over anything else. This
  was tested here with letters made wider as a stand-in for the Mac's font, not with the real one.
- **Menus** open next to their button, also after the window was made narrower.
- **Two screens.** Drag the window from a Retina screen to an ordinary one and back. The map and
  the color bars have to become sharp again each time.
- **The color picker and the file windows.** In Colors, click a color (the Mac's own picker
  opens). Export a `.pal` file and import it again. The file windows may be light though the app
  is dark: that was not looked at.
- **Sleep.** Close the lid for a few minutes with a loop on screen. After waking, the scan time
  and the warnings have to be current within about a minute, and nothing may claim to be live
  that is not.
- **Opening it the first time**, following the steps in `README.md` word for word on this macOS.
- **The settings of 0.1.0.** The app is now called "Hookline" with a capital letter. On an
  ordinary Mac disk the settings folder stays the same. On a disk formatted to tell capitals
  apart it is a new folder, and the app starts as if new.

## 4. What GitHub's Macs test, and what can stop a release

`.github/workflows/downloads.yml` runs on an Apple-chip Mac, an Intel Mac and Windows. It can be
started by hand (Actions, Downloads, Run workflow) on any branch without releasing anything; only
a tag such as `v0.2.0` makes a release.

| Step | Can stop a release? |
|---|---|
| Typecheck, unit tests, packaging | Yes |
| "Open the finished app on live radar" (hidden window; on the Intel Mac without drawing, because it has no graphics card) | Yes. It needs the radar KMHX to be sending scans. If only this fails, use "Re-run failed jobs". |
| "Open it again in a window on the screen, as on a Mac" | No. Ran once and passed. Read its output: it prints the line for bug reports from a real Mac. |
| Making the `.dmg` | Yes |
| "Open the file that Mac users download and check the app inside it" | No. New, never run. |

Started by hand, the run also keeps the pictures of the app for a day ("picture-..." and
"shown-..." under Artifacts).

## 5. What a release needs

The branch is prepared for version 0.2.0 by its commit "Prepare version 0.2.0": the number in `package.json`
and `package-lock.json`, the notes in `docs/releases/0.2.0.md`, and the version and the three download links in
`README.md`. `tests/release.test.ts` fails when these disagree. For another number, change those four places.

What is left is the owner's to do:

1. Get the branch onto `main`. The README that people see is the one on `main`.
2. Put the tag `v0.2.0` on that commit and push it. The tag starts the build, and the build makes the release.
3. If only the Intel Mac job fails at "Open the finished app on live radar", the radar KMHX was silent: use
   "Re-run failed jobs" on the same run. No new tag is needed.
4. Read the "Known limits" in the notes once more after the Mac was checked. They say that no maker has seen
   this version on a real Mac. If that is no longer true, say what was seen.
