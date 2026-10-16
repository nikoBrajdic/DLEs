# DLE daily score app

Local Electron (Chromium) app for playing today’s DLE-type games in tabs, capturing each game’s share clipboard string, adding optional comments, and copying a WhatsApp-ready wrap-up.

## Requirements

- Linux (WSL2 + WSLg on Windows is fine) with a display (`DISPLAY` set)
- Node.js 20+ (a local Node under `~/.local/node` works)

## Run

```bash
export PATH="$HOME/.local/node/bin:$PATH"   # if using the local Node install
cd ~/repos/dle
npm install
npm start
```

`npm start` compiles TypeScript, copies static assets, then launches Electron via `scripts/run-electron.js`.

### WSL / missing Chromium libs

If Electron fails with `libnspr4.so: cannot open shared object file` and you cannot `sudo apt install`, download and extract the libs into a user prefix (once):

```bash
mkdir -p ~/.local/electron-libs/{debs,root}
cd ~/.local/electron-libs/debs
apt-get download libnspr4 libnss3 libasound2t64
dpkg-deb -x libnspr4_*.deb ../root
dpkg-deb -x libnss3_*.deb ../root
dpkg-deb -x libasound2t64_*.deb ../root
```

`npm start` prepends `~/.local/electron-libs/root/...` to `LD_LIBRARY_PATH` automatically. Prefer `sudo apt install libnss3 libnspr4 libasound2t64` when you have admin rights.

## Features

- Borderless maximized window with visible game tabs
- Custom top-right controls: minimize, windowed/maximized toggle, close
- One tab per game (config-driven)
- Clipboard watch: when a game’s Share button copies text matching known patterns, the score is stored for today
- Manual **Share** (clicks the game’s share control) and **Capture** (reads clipboard now)
- **Wrap-up** dialog: each score + optional comment → **Copy for WhatsApp**
- Persistence: `scores/YYYY-MM-DD.json` under Electron `userData`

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
