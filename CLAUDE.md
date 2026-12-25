# Hookline: project rules

- **Mac first, cross-platform always.** macOS is the main platform. Keep the code working on macOS, Windows and Linux. Never hardcode a file path: use `node:path`, `node:os` and Electron's `app.getPath`.
- **Check licenses before adding a library.** Read its license file and where its code came from, not only the `license` field in `package.json`. Do not add anything GPL, unclear or without credit. Then run `npm run licenses` to update `THIRD_PARTY_LICENSES.md`.
- **Never commit keys.** No API keys, tokens, passwords or `.env` files in the code, the tests or git.
- **Cite a source for every formula.** Put the paper, book or document in a comment beside it.
- **Never fake data.** Show real data or say that there is none. Made-up values belong only in automated tests, never in the app or in pictures of it.
- **Never use NWS or NOAA logos, and never make our estimates look official.** Say in the app which products come from the radar's own software or NOAA, and which are Hookline's own estimates.
