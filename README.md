> [!CAUTION]
> **EXPERIMENTAL. NOT FOR SAFETY DECISIONS. FOLLOW OFFICIAL NWS WARNINGS.**
>
> **This software is experimental and is provided for educational and informational purposes only. It is not an official source of weather information and is not affiliated with or endorsed by NOAA or the National Weather Service. Radar data and calculated products may be wrong, delayed, incomplete or unavailable. Do not rely on this software to protect life or property, or to make storm chasing, travel or shelter decisions. Always follow official National Weather Service warnings and local emergency officials. You use this software at your own risk. To the fullest extent allowed by law, the authors and all contributors are not liable for any injury, death, damage or loss resulting from its use, or from any decision based on it.**

> [!NOTE]
> **Hookline was partially made using Claude Opus and Claude Fable, which are AI models.** All functionality was reviewed by a meteorology and UX major. That does not make Hookline an official source, and it can still be wrong.

![Hookline: live weather radar for your desktop](docs/images/banner.png)

<p align="center">
  <a href="https://github.com/jmr8675309/hookline/releases/latest"><b>Download</b></a> &nbsp;·&nbsp;
  <a href="#what-it-shows">What it shows</a> &nbsp;·&nbsp;
  <a href="#open-it-the-first-time">Open it the first time</a> &nbsp;·&nbsp;
  <a href="#shortcuts">Shortcuts</a> &nbsp;·&nbsp;
  <a href="#about">About</a>
</p>

<p align="center">Version 0.3.0 &nbsp;·&nbsp; Windows and Mac &nbsp;·&nbsp; Free, MIT license &nbsp;·&nbsp; No account, no ads</p>

https://github.com/user-attachments/assets/ba7028dd-dc00-4bf3-834f-8c01d367bee9

![A loop of live radar over South Florida, with satellite, lightning and warnings](docs/images/loop.gif)

<p align="center"><i>Every picture on this page shows real data, from the night of December 24, 2026, and for the buoys from December 28. The trailer shows radar and warnings recorded on May 4, 2022.</i></p>

## What it shows

| | |
|---|---|
| **Live radar** | NEXRAD and airport radars, every tilt. New sweeps appear while the radar is still scanning. |
| **21 products** | From plain reflectivity to storm-relative velocity, precipitation type, hail size and rotation tracks. |
| **1, 2, 4 or 8 maps** | Side by side, each with its own product. |
| **Satellite** | GOES infrared, water vapor and visible, under any radar product. |
| **Lightning** | Flashes seen by the GOES satellites in the last 15 minutes. |
| **Warnings** | National Weather Service warnings on the map, with their full text. |
| **Hurricanes** | Cones, tracks and coastal watches and warnings from the National Hurricane Center, while a storm is active. Under Layers. |
| **Buoys** | Live wind, waves, water temperature and pressure from NOAA's buoys and coastal stations. Under Layers. |
| **Storms** | Tracks, hail and rotation, as found by the radar's own software. |
| **Loops** | 10 to 80 scans. Shorter with several maps. |
| **Two views** | *Simple*, in plain words, for people new to radar. *Full*, with everything. |
| **Your colors** | Built-in palettes, among them color-blind friendly ones, your own colors, and color table files (`.pal`). |
| **Your units** | In the full view: mph, knots or m/s, miles, km or nautical miles, and local time or UTC. |

### Eight maps at once

![Eight maps over eastern North Carolina, over infrared satellite](docs/images/eight.png)

### Four products of one storm system

![Four maps near Boston: reflectivity, storm-relative velocity, precipitation type and echo tops](docs/images/four.png)

### Warnings with their full text, and a clear sign when you look at the past

![Storm-relative velocity on a past scan near Miami, with the list of warnings](docs/images/past.png)

### Live buoys: wind, waves and water temperature

![Buoys and coastal stations off South Carolina, with the readings of one buoy](docs/images/buoys.png)

<details>
<summary><b>All 21 products, and who makes them</b></summary>

| Made by | Products |
|---|---|
| **Measured** by the radar | Reflectivity, raw velocity, correlation (CC), differential reflectivity (ZDR), differential phase, spectrum width |
| **The radar's own software** | Echo tops, VIL, precipitation type, rain rate, rain in the last hour, storm total rain, specific phase (KDP) |
| **NOAA MRMS** | Hail size now (MESH), hail swath of the last hour, rotation tracks of the last hour |
| **Hookline's own estimates** | Velocity (unfolded), storm-relative velocity, composite reflectivity, azimuthal shear, possible debris |

The app names the maker and the time above every map. Hookline's estimates are not official products.

</details>

## Download

Open **[Releases](https://github.com/jmr8675309/hookline/releases/latest)** and choose the file for your computer.

| Computer | File |
|---|---|
| **Windows** 10 or 11 | [Hookline-0.3.0-Windows-Setup.exe](https://github.com/jmr8675309/hookline/releases/download/v0.3.0/Hookline-0.3.0-Windows-Setup.exe) |
| **Mac with an Apple chip** (M1, M2, M3, M4, M5), macOS 13 (Ventura) or newer | [Hookline-0.3.0-Mac-**arm64**.dmg](https://github.com/jmr8675309/hookline/releases/download/v0.3.0/Hookline-0.3.0-Mac-arm64.dmg) |
| **Older Mac with an Intel processor**, macOS 13 (Ventura) or newer | [Hookline-0.3.0-Mac-**x64**.dmg](https://github.com/jmr8675309/hookline/releases/download/v0.3.0/Hookline-0.3.0-Mac-x64.dmg) |

**On a Mac, check first:** open the Apple menu and choose **About This Mac**. If it says **Chip: Apple M**-something, take **arm64**.
The x64 file is only for Intel Macs. It may also open on an Apple chip, but it is the wrong one there.
The same window names your macOS. Hookline needs macOS 13 (Ventura) or newer and does not open on an older one.

### Open it the first time

Hookline is not signed with a paid Microsoft or Apple certificate, so your computer warns you once.

- **Windows:** open the file. If a blue window says that Windows protected your PC, choose **More info**, then **Run anyway**.
- **Mac:** open the file and drag Hookline to Applications. Open it. macOS says that it could not check the app: choose
  **Done**, not **Move to Trash**. Then open **System Settings**, **Privacy & Security**, scroll down to **Security** and
  choose **Open Anyway**. macOS asks once more: choose **Open Anyway** again (the button can also say **Open**) and type
  the password you log in to the Mac with. After that it opens like any app. The **Open Anyway** button stays for about
  an hour. If it is gone, open Hookline again first. On macOS 13 or 14 the windows can have other buttons and may not ask
  for the password. Never choose **Move to Trash**. There you can also hold the **Control** key, click Hookline in the
  Applications folder, choose **Open**, and then **Open** once more.

Then click a radar on the map. That is all.

## Shortcuts

| Key | What it does |
|---|---|
| `Space` | Plays or stops the loop |
| `,` and `.` | One scan back or forward |
| `N` | Back to the newest scan |
| `[` and `]` | Lower or higher tilt |
| `1` to `6` | The first products of the list |
| `/` | Choose a radar by typing its ID or name |
| `M` and `Shift`+`M` | With several maps: go to the next map, or the one before. The product buttons change that map |
| `S`, `W` and `C` | Open or close Storms, Warnings and Colors |
| `L` | Lightning on or off |
| `Esc` | Closes a panel |

## About

Hookline is made by two people who like looking at storms.

It is an original app with its own name, look and code. It is not affiliated with or endorsed by NOAA, the National
Weather Service or any other radar app.

### Where the data comes from

- **Radar:** NOAA National Weather Service, through Unidata's public feed.
- **Hail and rotation maps:** NOAA/NSSL MRMS.
- **Satellite pictures and lightning:** NOAA GOES-19 and GOES-18, through the NOAA Open Data Dissemination program.
- **Warnings:** NOAA National Weather Service.
- **Hurricanes:** NOAA National Hurricane Center and Central Pacific Hurricane Center.
- **Buoys and coastal stations:** NOAA National Data Buoy Center and the owners it names.
- **Map:** OpenFreeMap, OpenMapTiles and OpenStreetMap contributors.

### Good to know

- Hookline is still new. If something looks wrong, [tell us](https://github.com/jmr8675309/hookline/issues), best with a picture and the time.
- Version 0.2.0 was checked on one real Mac, an Apple M5 with macOS 27. Version 0.3.0 opened on live radar on GitHub's
  test Macs, but no person has looked at it on a Mac yet. On an Intel Mac it opened and loaded live
  radar, but that test Mac had no graphics card, so the map itself has not been seen there yet.
- If the map moves slowly on your Mac, open **About** in the app and send us the line that starts with **For bug reports**.
- The hurricane cones were tested with real advisories of past storms. No storm was active when they were made, so they
  have not been seen with a live one yet.
- There is no Linux download. The code is meant to run there but has not been tried.

## For people who want to change it

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm install
npm run build
npx electron .
```

| Command | What it does |
|---|---|
| `npm run dev` | Runs the app and reloads it as you change the code |
| `npm test` | Runs the unit tests |
| `npm run e2e` | Runs the window tests. Build first |
| `npm run package` | Makes an app you can open with a double click, in `dist/`. A Mac app can only be made on a Mac |
| `npm run installer` | Makes the file to download, in `dist/downloads/`. Package first |
| `npm run typecheck` | Checks the types |
| `npm run licenses` | Updates `THIRD_PARTY_LICENSES.md` |

## License

[MIT](LICENSE). Copyright (c) 2026 The Hookline authors.
Libraries and map data keep their own licenses, listed in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).
The full [disclaimer](DISCLAIMER.md) applies.
