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

### In the app

The right rail's tools section has a **Parse results** button. It opens the system file dialog for the WhatsApp export `.txt`, parses it, and then opens the system save dialog (default `YYYYMM-sheet.csv`, next to the export) for the simple spreadsheet-style CSV. The detailed CSV and the unparsed log are written automatically to `results/` (`YYYYMM.csv`, `YYYYMM.unparsed.log`) in the project folder when running from source, or under the app's `userData/results` folder when packaged. The month comes from the file name (`YYYYMM`) when the chat has messages in that month, otherwise from the busiest month in the chat. The shared code is `src/results/`; it is plain JavaScript compiled through `allowJs`.

## Features

- Borderless maximized window with left/right peek rails (game tabs + tools)
- Window controls on the right rail: minimize, windowed/maximized toggle, close
- One tab per game (config-driven)
- Auto-share when a game’s results UI appears; clipboard watch as backup
- **Parse results** button (right rail, tools section, next to reload): pick a WhatsApp export `.txt`, then save the simple daily-scores CSV through the system save dialog (see below)
- **Wrap-up** (captures clipboard first): each score + optional comment → **Copy for WhatsApp**
- Persistence: `scores/YYYY-MM-DD.json` under Electron `userData`

## Month results → CSV

`scripts/parse-whatsapp-results.js` turns a WhatsApp group export of the friends' daily results (`results/YYYYMM.txt`, copied in by hand and git-ignored) into one CSV row per person per game result.

```bash
node scripts/parse-whatsapp-results.js results/202611.txt
# or: npm run results:csv -- results/202611.txt
```

Writes `results/202611.csv` and `results/202611.unparsed.log` (a summary of what was found, then every fragment that looks like a result but no parser accepted — nothing is dropped silently). Options:

| Option | Meaning |
| --- | --- |
| `--out <file>` / `--log <file>` | Override the CSV / log paths |
| `--you <name>` | Person for the exporter's own `You:` lines (default `Niko Brajdić`) |
| `--alias "Exported Name=Short"` | Rename a sender (repeatable) |
| `--bom` | Write a UTF-8 BOM so Excel shows emoji and diacritics correctly |
| `--quiet` | Do not print the summary |

Tests: `npm run test:results` (Node's built-in test runner, no extra dependencies).

### Spreadsheet-style CSV

`scripts/make-sheet-csv.js` builds the simple daily-scores table from the friends' sheet (`dles - Listopad.csv`, left-hand table only: no running/avg rows, win tables or totals) as `results/YYYYMM-sheet.csv`, leaving the detailed CSV untouched. A day with no post for a person/game gets a `0` placeholder, except the Dokle columns, which are left empty for manual entry.

Day assignment: a printed puzzle date wins, then the puzzle number calibrated on the chat itself. One game is special-cased in `src/results/extract-results.js`: **Timeguessr** has one counter that does not reset at midnight, so its date comes from the hardcoded anchor #1267 = 2026-11-18.

```bash
node scripts/make-sheet-csv.js results/202610.txt        # -> results/202610-sheet.csv
node scripts/compare-sheet-csv.js results/202610-sheet.csv "results/dles - Listopad.csv"
```

Two header rows (game, person), then one row per day of the month with the day number first. Columns: Centumth total, Majority crowd sync %, Size It Up total, MapTap final, Timeguessr total as `F+K` (Filip's post) and `N+I` (Iva's post), and four Dokle columns (one per person) that are always present and always empty: Dokle shares are no longer parsed from WhatsApp (they are recognised and skipped, not reported as unparsed), and the scores are filled in by hand. Days or games nobody posted show `0`. If someone posts a game twice for one day the last post wins (`--pick first` to change it) and a warning is printed. People are matched in `src/results/sheet.js` (`Ona Neka Iva…` is Iva).

`compare-sheet-csv.js` reads only the left-hand table of a reference sheet and lists cells that differ, cells present on one side only, and `0` vs blank. Days the reference has no data for are skipped.

**How it reads the export.** iOS (`[11/1/26, 12:27:35 AM] Name: …`) and Android (`11/1/26, 12:27 - Name: …`) headers, 12h/24h clocks, month-first or day-first dates (decided from the data, then from the `YYYYMM` filename), multi-line messages, system lines, and media/deleted placeholders. Each game has its own parser in `src/results/game-parsers.js`, anchored on that game's own title line (the games' native share) or on the compact line this app's share formatter produces (Niko's wrap-ups, which have no title and often several games per message with comments between blocks). Comments are attached to the preceding result in the `comment` column. Dokle? shares are recognised and skipped, never parsed. Games parsed: Centumth, Majority, MapTap, Size It Up (Magnitudle), Top 5, Trivmount, Framed, GuessMyArt, Oddling and Farflung (detailed CSV only, not the simple sheet), plus Bandle, TimeGuessr and Poople, which friends post but the app does not host.

**CSV columns.**

| Column | Meaning |
| --- | --- |
| `date`, `date_source` | Puzzle day. `puzzle_date` = printed in the share; `puzzle_no` = derived from the puzzle number (calibrated on the file itself); `message` = message date (Niko's app format has neither) |
| `message_date`, `time` | When it was posted (the export's local time) |
| `person`, `game`, `format` | `format` is `native` (the game's own text) or `app` (this app's compact format) |
| `puzzle_no`, `puzzle_date` | As printed in the share, when present |
| `score`, `max_score` | Primary result (see below) |
| `pct` | Majority crowd sync %, GuessMyArt "beat %" |
| `s1`…`s5` | Per-round points (Centumth, MapTap, Size It Up, TimeGuessr); blank = ❌ |
| `grid`, `solved`, `extra` | Emoji grid; 1/0 where the game has a win state; `key=value; …` extras (route, streak, category, …) |
| `comment`, `dup`, `notes`, `raw`, `source_line` | Free text after the result; `k/n` when the same person/game/day appears more than once; variants and consistency warnings; the original share text; line in the export |

`score` per game: Centumth total (/490); Majority stars (/5); MapTap final (/1000, rounds weighted 1,1,2,3,3); Size It Up total (/500); Top 5 items found (/5, `extra.misses` = ⬜); Trivmount 🟧 reached (/12); Framed the guess that hit 🟩 (1–6, blank if missed); GuessMyArt 🟩 count (/5 or /7); Bandle solving guess (/6); TimeGuessr total (/50,000); Poople the N in `N/6` (6 is par).

## Manual cookies & localStorage (streaks / identity)

Chrome blocks automatic profile reads (App-Bound Encryption), so import is manual. Step-by-step:

→ **[IMPORT-BROWSER-IDENTITY.md](IMPORT-BROWSER-IDENTITY.md)** (also in the Project store as `docs/import-browser-identity.md`)

Short version: in the app open **Cookies**, paste cookie JSON and/or localStorage JSON, **Import & reload**. Or drop files at `%APPDATA%\dle-score-app\manual-cookies.json` and `manual-localstorage.json`.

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

- Share button selectors break often; prefer `doneSelectors` + clipboard patterns (wrap-up also captures the clipboard).
- MapTap and some WebGL games may be heavy under WSL; if a tab is blank, use Reload.
- Electron needs a graphical session (`DISPLAY=:0` on WSLg).
