# Reference study

This folder holds our notes on how other games in Little Islands' style move, steer their cameras and pace their frames. The notes feed the current plan: no more hitches, click-a-spot walking, and richer light and water. Each note says what a game does, with numbers and units, so that a decision here can point at it.

| Note | Game | State |
| --- | --- | --- |
| [messenger-controls.md](messenger-controls.md) | Messenger (Abeto), live | Read from its shipped code. Live measurements are still to come. |
| [coastal-world.md](coastal-world.md) | Coastal World (Merci-Michel), offline since April 2026 | Read from archived bundles and published write-ups. The bundles' numbers are not yet cited by file, hash and offset (see its "Evidence"). |
| [kode-sports-club.md](kode-sports-club.md) | KODE Sports Club (Merci-Michel), live | Stub. The click-to-move study is still to run. |

## The rule

- We study behaviour only: what the player presses, what happens, how fast and for how long.
- Notes use our own words and our own numbers.
- No code, shaders, models, textures, animation data or sound from any studied game enters this repo (`docs/MVP-SCOPE.md`, line 3).
- Evidence is cited by file, hash and offset, never by quoting code. Short quotes from published articles are fine, with a link.
- Anything we build from a finding is written from scratch to our own design.
- One exception is older than this folder: the courier's current model and textures come from Messenger's files (`apps/client/src/courier/assets/avatar/README.md`). Replacing her is a separate job. Nothing here extends that exception.

## Where raw evidence lives

- Raw evidence stays outside the repo, in `D:/Projects/Game-3JA/analysis/messenger/evidence/<YYYY-MM-DD>/`. That covers screenshots, videos, `actions.json`, probe output and traces. Use a subfolder per game, such as `kode/` or `coastal-world/`.
- Never commit it, and never copy it into the repo.
- The local copy of Messenger's bundle, used for the hash check and the offsets, is in `D:/Projects/Game-3JA/analysis/messenger/sources/`.

## The study driver

`tools/abeto-movement-reference.mjs` launches its own browser and performs every input through Playwright.

- It runs the installed Chrome, headed, on the real GPU.
- Chrome's remote debugging listens on `127.0.0.1:9338`. The REA tool attaches there passively: it only observes, and the driver performs every input. Evidence gathered without REA is labelled "not REA".
- It reads one JSON command per line on stdin. Each command is logged to `actions.json` and followed by a screenshot.
- Typing `{"action":"close"}` ends the session and closes the browser. Running `--close-live` from a second terminal closes it from outside. Afterwards, check that port 9338 is free.

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--url <url>` | `https://messenger.abeto.co/` | The page the browser opens. |
| `--output <dir>` | `D:/Projects/Game-3JA/analysis/messenger/evidence/<today>` | Where evidence goes. The driver creates it. |
| `--viewport WxH` | `1280x720` | The page size in CSS pixels, at pixel ratio 1. |
| `--native` | off | No set viewport. The window is maximised, so the page gets the panel's own size and pixel ratio, as a player would. |
| `--headless` | off | No window. Frame timing is then not representative. |
| `--swiftshader` | off | Software WebGL, only for comparison with the browser test suite. |
| `--no-video` | off | No video. Use it whenever frame timing matters, because recording adds load. |
| `--bundle <path>` | `D:/Projects/Game-3JA/analysis/messenger/sources/App3D-DwM1eiaC.js` | The local copy of Messenger's bundle. `--probe` checks that the live file has the same SHA-256 (`sameSource`). |

### Running it

Run it from the repo root and wait for the `ready` line. Then type or paste commands, one per line. A file of commands can be piped in instead: `node tools/abeto-movement-reference.mjs < steps.jsonl` in Git Bash, or `Get-Content steps.jsonl | node tools/abeto-movement-reference.mjs` in PowerShell. The session then ends at the end of the file.

Messenger, at the default 1280×720:

```sh
# Terminal 1: open Messenger and keep the session open.
node tools/abeto-movement-reference.mjs --no-video
# Terminal 2: press Begin and click through the intro, then bind the probe and run its key sequence.
node tools/abeto-movement-reference.mjs --inspect-live --enter --dismiss-intro
node tools/abeto-movement-reference.mjs --probe --timing
```

Then, in terminal 1:

```json
{"action":"press-hold","button":"right","x":640,"y":360,"ms":450,"samples":0,"name":"right-450ms"}
{"action":"press-hold","button":"right","x":640,"y":360,"ms":550,"samples":0,"name":"right-550ms"}
{"action":"pointer","button":"left","type":"down","x":640,"y":200,"name":"walk-held"}
{"action":"click","button":"right","x":640,"y":200,"name":"jump-while-walking"}
{"action":"pointer","button":"left","type":"up","x":640,"y":200,"name":"walk-released"}
{"action":"close"}
```

To measure Messenger's frame spacing and render scale as a player sees them, add `--native`.

KODE Sports Club:

```sh
node tools/abeto-movement-reference.mjs --native --no-video --url https://www.kodeclubs.com --output D:/Projects/Game-3JA/analysis/messenger/evidence/<YYYY-MM-DD>/kode
```

A Wayback Machine snapshot (Coastal World; see the protocol in `coastal-world.md`):

```sh
node tools/abeto-movement-reference.mjs --native --no-video --url https://web.archive.org/web/20250403090825/https://coastalworld.com/ --output D:/Projects/Game-3JA/analysis/messenger/evidence/<YYYY-MM-DD>/coastal-world
```

### Commands

Positions are CSS pixels in the page. `button` is `left` or `right`, and defaults to `left`.

| Command | Fields | What it does |
| --- | --- | --- |
| `click` | `x`, `y`, `button` | Presses and releases at one point. |
| `pointer` | `type` (`down`, `up` or `move`), `x`, `y`, `button` | Moves to the point, then presses or releases. A button stays held between commands, so a `move` while it is held is a drag. |
| `press-hold` | `x`, `y`, `button`, `ms`, `samples` (default 0) | Presses, holds for `ms`, and releases. The release is timed from the press. With `samples`, it takes up to that many screenshots spread over the hold. It skips a screenshot when less time is left before the release than the slowest one so far took. Even so, a screenshot can run past the release time and delay it, so read the true hold from the `pointerdown` and `pointerup` stamps in the record's `inputs`. |
| `drag` | `from` `[x, y]`, `to` `[x, y]`, `button`, `ms`, `steps` (default 10) | Presses at `from`, moves to `to` in even steps over `ms`, and releases. |
| `move` | `keys`, `ms`, `samples` | Holds keys (Playwright names, such as `w` or `Shift`) for `ms`, with screenshots. |
| `sequence` | `steps`: `[{ "keys", "ms", "capture" }]` | Runs key steps back to back, after clearing the frame log. |
| `inspect` | none | Prints the page's text, likely game globals and its scripts. |
| `rig` | none | Messenger only, after `--probe`: prints her skeleton. Evidence only. |
| `close` | none | Ends the session and closes the browser. |

Every command also takes `name` (the screenshot prefix; default `action-<n>`) and `settle` (milliseconds to wait before the closing screenshot; default 200).

Each record in `actions.json` holds the command's fields, plus:
- `started` and `ended`: the driver's clock around the command, in milliseconds since 1970;
- `frames`: the last 240 animation-frame stamps, on the page's clock, in milliseconds;
- `inputs`: every pointer and key event the page received since the last record, with its page-clock stamp, button, held buttons and position.

Inputs and frames share the page's clock, so an input's time lines up with the frames around it.

### Messenger-only modes

Run these from a second terminal while the driver's browser shows messenger.abeto.co. Each one refuses any other page.

| Mode | What it does |
| --- | --- |
| `--inspect-live [--enter] [--dismiss-intro]` | Prints the page's text and scripts. It can press Begin and click through the intro. The fixed click points assume the default 1280×720. |
| `--probe [--timing]` | Checks the live bundle against `--bundle` (`sameSource`). It binds to the player once through a breakpoint, runs a fixed key sequence, and samples her position, heading, speed and camera every frame. It writes `live-motion.json`, or `live-timing.json` with `--timing`. |
| `--measure-stride`, `--inspect-rig`, `--inspect-cycle` | Read joint positions from her skeleton and animation clips. That output is animation data: it stays in the evidence folder and never feeds our figure. This round does not need these modes. |
| `--close-live` | Closes the driver's browser, whatever it shows, and frees port 9338. |

### Before a timing run

- Use mains power and best-performance mode, close other apps, and pass `--no-video`.
- Keep hands off the mouse during scripted runs. A stray movement shows up in `inputs`.
