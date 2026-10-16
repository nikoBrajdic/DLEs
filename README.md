# DLE daily score app

Local Electron (Chromium) app for playing today’s DLE-type games in tabs, capturing each game’s share clipboard string, adding optional comments, and copying a WhatsApp-ready wrap-up.

## Requirements

- Linux (WSL2 + WSLg on Windows is fine) with a display (`DISPLAY` set)
- Node.js 20+ (a local Node under `~/.local/node` works)

## Run (recommended: native Windows)

Running Electron **inside WSL/WSLg** is laggy (software GPU) and DPI often looks unlike Chrome at 100%. Prefer the Windows build:

```bat
cd /d C:\Users\brajd\repos\dle
npm install
npm run start:win
```

Or double-click the portable exe after packaging:

```bat
cd /d C:\Users\brajd\repos\dle
npm install
npm run dist:win
```

Output: `release\DLE-Scores-0.1.0-portable.exe`

Prefer **`release\win-unpacked\DLE Scores.exe`** while iterating (portable is a self-extractor; the console prompt returns immediately even when the app is open).

If a window still does not appear, open `%APPDATA%\dle-score-app\boot.log` — a working start logs `window shown`.

From WSL, sync sources to that Windows folder first:

```bash
export PATH="$HOME/.local/node/bin:$PATH"
cd ~/repos/dle
node scripts/sync-to-windows.js
```

### Run inside WSL (dev only)

```bash
export PATH="$HOME/.local/node/bin:$PATH"
cd ~/repos/dle
npm install
npm start
```

Expect poorer performance and possible zoom/DPI mismatch vs Chrome. Games still load in Chromium `BrowserView`s (same engine as Chrome tabs / iframes).

### WSL / missing Chromium libs

If Linux Electron fails with `libnspr4.so: cannot open shared object file` and you cannot `sudo apt install`, extract libs into `~/.local/electron-libs/root` (see prior notes) or install `libnss3 libnspr4 libasound2t64`.

## Features

- Borderless maximized window with visible game tabs
- Custom top-right controls: minimize, windowed/maximized toggle, close
- One tab per game (config-driven)
- Clipboard watch: when a game’s Share button copies text matching known patterns, the score is stored for today
- Manual **Share** (clicks the game’s share control) and **Capture** (reads clipboard now)
- **Wrap-up** dialog: each score + optional comment → **Copy for WhatsApp**
- Persistence: `scores/YYYY-MM-DD.json` under Electron `userData`

## Manual cookies (streaks / identity)

Automatic Chrome import often fails (App-Bound Encryption). You can supply cookies yourself:

1. In the app, click **Cookies**, paste an export, **Import & reload**.
2. Or drop a file at `%APPDATA%\dle-score-app\manual-cookies.json` (see `config/manual-cookies.example.json`).

Accepted formats:

- App `byUrl` JSON (example above)
- EditThisCookie / Cookie-Editor JSON array
- Netscape `cookies.txt`
- Domain → header string map, e.g. `{ "maptap.gg": "a=1; b=2" }`

**Note:** many games also store streaks in **localStorage**. Cookies alone may not restore everything; after you play once inside DLE Scores, the app’s own profile keeps state.

## Add / remove games

Edit [`config/games.json`](config/games.json). Each entry needs:

| Field | Purpose |
| --- | --- |
| `id` | Stable key for persistence |
| `name` | Tab label |
| `url` | Play URL |
| `shareButtonSelector` | CSS selector for the Share control (fragile) |
| `doneSelectors` | Selectors that mean “results/share UI is up” |
| `clipboardPatterns` | Regexes that identify that game’s share string |

Restart the app after config changes.

## Share string shapes (verified from game JS, Oct 2026)

1. **Centumth** — modal Share copies  
   `Centumth <date> - <topic>\n<emoji rank cells>\nTotal: N/490\n\n<url>`
2. **Majority** — recap Share copies  
   `Majority #N\n⭐/☆…\nK/5 majorities · P% crowd sync\nhttps://www.majoritygame.com`
3. **MapTap** — `#share-button` copies  
   `www.maptap.gg <Month> <Day> <5 emoji scores> Final score: N`
4. **Magnitudle Size It Up** — post-game Share copies  
   `Size It Up\nOverall Score N\n\n<🟥/⬜ bars per round>\nhttps://magnitudle.com/size-it-up`
5. **Top 5** — results modal Share copies  
   `Top 5 <category> (#N)\n<emoji grid>` (+ optional URL)
6. **Trivmount** — “Share result” copies  
   `Trivmount #N ⛰️ SUMMIT|K/12\n<🟧🟥⬛ row>\nhttps://trivmount.com`

Done-signals are share/recap UI presence (polled) plus clipboard pattern match.

## Notes / blockers

- Share button selectors break often; prefer clipboard patterns + the manual Share/Capture buttons.
- MapTap and some WebGL games may be heavy under WSL; if a tab is blank, use Reload.
- Electron needs a graphical session (`DISPLAY=:0` on WSLg).
