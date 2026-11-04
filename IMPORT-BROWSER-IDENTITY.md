# Copy cookies & localStorage into DLE Scores

Chrome won’t let the app read your profile automatically (App-Bound Encryption). Do this once per browser profile; then DLE Scores keeps its own copy.

Sites:

| Game | Open this URL |
| --- | --- |
| Centumth | https://www.centumth.com/play |
| Majority | https://www.majoritygame.com/play |
| MapTap | https://maptap.gg/ |
| Size It Up | https://magnitudle.com/size-it-up |
| Top 5 | https://topfivetrivia.com/ |
| Trivmount | https://www.trivmount.com/play |
| Framed | https://framed.wtf |
| GuessMyArt | https://guessmyart.com |
| Dokle? | https://dokle.eu |

### Dokle? (Google login)

Dokle uses **Supabase Auth + Google** (`@supabase/ssr`). After a successful login the session lives in **cookies on `dokle.eu`** (names like `sb-gjutimwdpdojhkzoljkk-auth-token`, sometimes chunked `.0` / `.1`), not as a lasting Google cookie you can usefully copy.

**Preferred:** open Dokle in this app, sign in with Google once. OAuth popups/redirects use the same `persist:game-dokle` partition, so the Supabase session should stick across restarts — no import needed.

**If you must import from Chrome:** export cookies for `https://dokle.eu` while logged in (include all `sb-gjutimwdpdojhkzoljkk-*` cookies). Importing `accounts.google.com` cookies will not keep you logged into Google inside Electron and is unnecessary once Dokle’s own Supabase cookies are present. localStorage is secondary for Dokle auth (SSR cookie session).

---

## 0. One-time prep

1. Install a cookie export extension in Chrome (pick one):
   - [Cookie-Editor](https://chromewebstore.google.com/detail/cookie-editor/hlkenndednhfkahkedjlnhajepobiehd)
   - or [EditThisCookie (reworked)](https://chromewebstore.google.com/)
2. Prefer the **same Chrome profile** you normally play with (streaks live there).
3. Open a notepad (or empty JSON files) ready for paste — you’ll collect **cookies** and **localStorage** separately, then import both into DLE Scores.

---

## 1. Cookies (per site)

Repeat for **each** URL in the table.

1. Open the game URL in Chrome and wait until the page fully loads (logged-in / streak UI visible if you have one).
2. Click the **Cookie-Editor** (or EditThisCookie) icon in the toolbar.
3. **Export** → choose **JSON** (not “Header string” if both exist).
4. Paste into a running collection:
   - Easiest: keep one big JSON **array** and append each site’s objects into the same `[...]` list, **or**
   - Export each site to its own file and merge later.
5. When all six are collected, open DLE Scores → **Cookies** → paste the JSON → **Import & reload**.

### What good cookie JSON looks like

```json
[
  {
    "domain": ".maptap.gg",
    "name": "some_cookie",
    "value": "…",
    "path": "/",
    "secure": true,
    "expirationDate": 1893456000
  }
]
```

Also accepted:

- Netscape `cookies.txt`
- App format with `byUrl` (see `config/manual-cookies.example.json` in the repo)
- Domain map: `{ "maptap.gg": "a=1; b=2" }`

### File drop (optional)

Save the same JSON as:

`%APPDATA%\dle-score-app\manual-cookies.json`

Then restart DLE Scores (or use **Cookies → Import** once so sessions reload).

---

## 2. localStorage (per site)

Cookies alone often aren’t enough — many DLE games store streaks in **localStorage**.

Repeat for **each** URL:

1. Open the game URL in Chrome.
2. Press `F12` (DevTools) → **Console** tab.
3. Paste this **exactly**, then Enter:

```js
copy(JSON.stringify({
  origin: location.origin,
  localStorage: Object.fromEntries(
    Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])
  )
}, null, 2))
```

4. It’s now on your clipboard. Paste into a text file.
5. Build one combined file with **all** sites:

```json
{
  "https://www.centumth.com": { "key1": "value1" },
  "https://www.majoritygame.com": { "key1": "value1" },
  "https://maptap.gg": { "key1": "value1" },
  "https://magnitudle.com": { "key1": "value1" },
  "https://topfivetrivia.com": { "key1": "value1" },
  "https://www.trivmount.com": { "key1": "value1" }
}
```

How to merge from the console export:

- From each paste, take `origin` as the key and `localStorage` as the object value.
- Use the origin **without** a trailing path (`https://www.centumth.com`, not `/play`).

6. In DLE Scores open **Cookies** (Identity) → switch to / paste into the **localStorage** box → **Import & reload**,  
   **or** save as:

   `%APPDATA%\dle-score-app\manual-localstorage.json`

### Alternate DevTools UI (no console)

1. `F12` → **Application** → **Local storage** → click the site origin.
2. You can screenshot or manually note keys — for a full dump the console `copy(...)` snippet above is much faster.

---

## 3. Site-by-site checklist

For each row: open URL → export cookies JSON → run localStorage `copy(...)` → tick off.

- [ ] Centumth — `centumth.com`
- [ ] Majority — `majoritygame.com`
- [ ] MapTap — `maptap.gg`
- [ ] Size It Up — `magnitudle.com`
- [ ] Top 5 — `topfivetrivia.com`
- [ ] Trivmount — `trivmount.com`

---

## 4. Import into DLE Scores

1. Quit and reopen **DLE Scores** (unpacked or portable).
2. Click **Cookies**.
3. Paste **cookie JSON** → Import.
4. Paste **localStorage JSON** (combined `origin → object` map) → Import.
5. Confirm tabs reload; streaks / “already played” state should match Chrome where those games used cookies/localStorage.

Files on disk (if you prefer not to paste):

| What | Path |
| --- | --- |
| Cookies | `%APPDATA%\dle-score-app\manual-cookies.json` |
| localStorage | `%APPDATA%\dle-score-app\manual-localstorage.json` |

---

## 5. Troubleshooting

| Symptom | What to try |
| --- | --- |
| Import says 0 cookies | Wrong format — need JSON array of cookie objects with `domain`/`name`/`value`. |
| Streak still missing | That game likely uses **localStorage** or IndexedDB — re-check localStorage dump for that origin. |
| MapTap / auth weirdness | Export again while logged in on maptap.gg; include all cookies for `.maptap.gg`. |
| Works once then reset | Don’t clear `%APPDATA%\dle-score-app`; partitions live there. |
| IndexedDB-only games | Not covered by this guide; play once inside DLE Scores to seed its own profile. |

---

## 6. Privacy note

Cookie/localStorage dumps can include session tokens. Keep the JSON files private; don’t commit them to git or share the paste.
