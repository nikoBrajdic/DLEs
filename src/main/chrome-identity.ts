/**
 * Browser identity import for DLE game partitions.
 *
 * Chrome App-Bound Encryption blocks reading the browser profile from the app.
 * Use the in-app Cookies dialog (or drop JSON under userData) — see
 * IMPORT-BROWSER-IDENTITY.md. The optional tools/chrome-dump script is a
 * best-effort fallback that usually fails under modern Chrome.
 *
 * Accepted shapes:
 * 1) App dump: { byUrl: { "https://host/": [ {name,value,domain,path,secure,expires} ] } }
 * 2) Flat array (EditThisCookie / Cookie-Editor export)
 * 3) Netscape cookies.txt
 * 4) Header map: { "centumth.com": "a=1; b=2" }
 */
import fs from "fs";
import path from "path";
import os from "os";
import { spawn } from "child_process";
import { app, session, type Session } from "electron";

export interface IdentityImportResult {
  cookiesSet: number;
  dumpPath: string | null;
  errors: string[];
}

export type NormalizedCookie = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number | null;
  httpOnly?: boolean;
  secure?: boolean;
};

export type CookieDump = {
  byUrl?: Record<string, NormalizedCookie[]>;
  errors?: string[];
  exportedAt?: string;
  source?: string;
};

const GAME_ORIGINS: Record<string, string> = {
  "centumth.com": "https://www.centumth.com/",
  "majoritygame.com": "https://www.majoritygame.com/",
  "maptap.gg": "https://maptap.gg/",
  "magnitudle.com": "https://magnitudle.com/",
  "topfivetrivia.com": "https://topfivetrivia.com/",
  "trivmount.com": "https://www.trivmount.com/",
};

export function dumpPath(): string {
  return path.join(app.getPath("userData"), "chrome-cookies.json");
}

export function manualCookiesPath(): string {
  return path.join(app.getPath("userData"), "manual-cookies.json");
}

export function manualLocalStoragePath(): string {
  return path.join(app.getPath("userData"), "manual-localstorage.json");
}

/** origin → key/value map */
export type LocalStorageDump = Record<string, Record<string, string>>;

/** Infer origin from well-known localStorage key prefixes. */
function inferOriginFromKeys(keys: string[]): string | null {
  const joined = keys.join(" ");
  if (/^maptap_|maptap_/m.test(joined) || keys.some((k) => k.startsWith("maptap_"))) {
    return "https://maptap.gg";
  }
  if (keys.some((k) => /centumth|supabase/i.test(k))) return "https://www.centumth.com";
  if (keys.some((k) => /majority/i.test(k))) return "https://www.majoritygame.com";
  if (keys.some((k) => /magnitudle|size-it-up|sizeItUp/i.test(k))) {
    return "https://magnitudle.com";
  }
  if (keys.some((k) => /topfive|top.?5/i.test(k))) return "https://topfivetrivia.com";
  if (keys.some((k) => /trivmount/i.test(k))) return "https://www.trivmount.com";
  return null;
}

/**
 * Repair a common paste mistake:
 *   { "origin": " "localStorage": { ... } }
 * → { "origin": "https://…", "localStorage": { ... } }
 */
export function repairLocalStorageJson(raw: string): string {
  let text = raw.replace(/^\uFEFF/, "").trim();
  // Missing origin URL + missing comma: "origin": " "localStorage"
  text = text.replace(
    /"origin"\s*:\s*"\s*"localStorage"\s*:/,
    '"origin": "https://maptap.gg", "localStorage":'
  );
  // Empty / whitespace-only origin with a proper comma still present
  text = text.replace(
    /"origin"\s*:\s*"\s*"\s*,\s*"localStorage"\s*:/,
    '"origin": "https://maptap.gg", "localStorage":'
  );
  return text;
}

export function parseLocalStorageInput(raw: string): {
  ok: boolean;
  dump: LocalStorageDump;
  errors: string[];
} {
  const errors: string[] = [];
  let text = repairLocalStorageJson(raw);
  if (!text) return { ok: false, dump: {}, errors: ["empty input"] };

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    return {
      ok: false,
      dump: {},
      errors: [
        `Not valid JSON (${String(err).replace(/^Error:\s*/, "")}). ` +
          `Common fix: use {"origin":"https://maptap.gg","localStorage":{...}} ` +
          `(comma after the origin URL; do not leave origin empty).`,
      ],
    };
  }

  const dump: LocalStorageDump = {};

  const add = (origin: string, map: unknown) => {
    if (!map || typeof map !== "object" || Array.isArray(map)) return;
    let host = (origin || "").trim().replace(/\/$/, "");
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
      if (v == null) continue;
      clean[k] = typeof v === "string" ? v : JSON.stringify(v);
    }
    if (!Object.keys(clean).length) return;
    if (!host || host === "https:" || host === "http:") {
      host = inferOriginFromKeys(Object.keys(clean)) || "";
    }
    if (!host) {
      errors.push("Could not infer origin — set \"origin\": \"https://maptap.gg\"");
      return;
    }
    dump[host] = { ...(dump[host] || {}), ...clean };
  };

  // Single console export: { origin, localStorage }
  if (
    data &&
    typeof data === "object" &&
    !Array.isArray(data) &&
    "localStorage" in (data as object)
  ) {
    const row = data as { origin?: string; localStorage: unknown };
    const origin =
      (row.origin && String(row.origin).trim()) ||
      inferOriginFromKeys(Object.keys((row.localStorage as object) || {})) ||
      "";
    add(origin, row.localStorage);
  } else if (Array.isArray(data)) {
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const r = row as { origin?: string; localStorage?: unknown };
      if (r.localStorage) {
        add(String(r.origin || ""), r.localStorage);
      }
    }
  } else if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const keys = Object.keys(obj);
    const httpKeys = keys.filter((k) => k.startsWith("http"));
    // Bare flat localStorage bag (maptap_stats, maptap_history, …)
    if (httpKeys.length === 0 && !("localStorage" in obj)) {
      add(inferOriginFromKeys(keys) || "", obj);
    } else {
      for (const [origin, map] of Object.entries(obj)) {
        if (origin === "origin" || origin === "localStorage") continue;
        add(origin, map);
      }
    }
  }

  if (!Object.keys(dump).length) {
    errors.push("No localStorage entries parsed");
    return { ok: false, dump, errors };
  }
  return { ok: true, dump, errors };
}

export function saveLocalStorageDump(dump: LocalStorageDump): string {
  const file = manualLocalStoragePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(dump, null, 2), "utf8");
  return file;
}

export function loadLocalStorageDump(): LocalStorageDump {
  const file = manualLocalStoragePath();
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as LocalStorageDump;
  } catch {
    return {};
  }
}

export function ingestManualLocalStorageText(raw: string): {
  ok: boolean;
  file: string;
  originCount: number;
  keyCount: number;
  errors: string[];
} {
  const parsed = parseLocalStorageInput(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      file: "",
      originCount: 0,
      keyCount: 0,
      errors: parsed.errors,
    };
  }
  // Merge with existing dump
  const existing = loadLocalStorageDump();
  const merged: LocalStorageDump = { ...existing };
  for (const [origin, map] of Object.entries(parsed.dump)) {
    merged[origin] = { ...(merged[origin] || {}), ...map };
  }
  const file = saveLocalStorageDump(merged);
  const keyCount = Object.values(merged).reduce((n, m) => n + Object.keys(m).length, 0);
  return {
    ok: true,
    file,
    originCount: Object.keys(merged).length,
    keyCount,
    errors: [],
  };
}

export function localStorageForOrigin(origin: string): Record<string, string> {
  const dump = loadLocalStorageDump();
  const want = origin.replace(/\/$/, "");
  if (dump[want]) return dump[want];
  // fuzzy: match by hostname
  let host = "";
  try {
    host = new URL(want).hostname.replace(/^www\./, "");
  } catch {
    host = want;
  }
  for (const [o, map] of Object.entries(dump)) {
    try {
      const h = new URL(o).hostname.replace(/^www\./, "");
      if (h === host) return map;
    } catch {
      if (o.includes(host)) return map;
    }
  }
  return {};
}

function findPython(): string | null {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Python314\\python.exe",
      "C:\\Python313\\python.exe",
      "C:\\Python312\\python.exe",
      path.join(
        process.env["LOCALAPPDATA"] || "",
        "Programs",
        "Python",
        "Python314",
        "python.exe"
      ),
      "py.exe",
      "python.exe",
    ];
    for (const c of candidates) {
      if (c.endsWith(".exe") && c.includes("\\") && !fs.existsSync(c)) continue;
      return c;
    }
  }
  return "python3";
}

function findDumpScript(): string | null {
  const candidates = [
    path.join(process.resourcesPath || "", "chrome-dump", "dump-cookies.py"),
    path.join(app.getAppPath(), "tools", "chrome-dump", "dump-cookies.py"),
    path.join(process.cwd(), "tools", "chrome-dump", "dump-cookies.py"),
    path.join(__dirname, "..", "..", "tools", "chrome-dump", "dump-cookies.py"),
  ];
  return candidates.find((p) => p && fs.existsSync(p)) ?? null;
}

/**
 * Run the Chrome cookie dump without freezing Electron's UI thread.
 * (spawnSync used to block the main process mid-splash present on Windows.)
 */
export function runChromeCookieDump(
  log: (m: string) => void
): Promise<string | null> {
  const script = findDumpScript();
  const out = dumpPath();
  if (!script) {
    log("chrome dump script missing — skip auto cookie import");
    return Promise.resolve(fs.existsSync(out) ? out : null);
  }
  const py = findPython();
  if (!py) {
    log("python not found — skip cookie dump");
    return Promise.resolve(fs.existsSync(out) ? out : null);
  }
  const args = py.endsWith("py.exe") ? ["-3", script, out] : [script, out];
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    const child = spawn(py, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    let stdout = "";
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      log("cookie dump timed out");
      finish(fs.existsSync(out) ? out : null);
    }, 120000);
    child.on("error", (err) => {
      clearTimeout(timer);
      log(`cookie dump failed: ${err}`);
      finish(fs.existsSync(out) ? out : null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        log(`cookie dump failed: ${stderr || stdout || `exit ${code}`}`);
        finish(fs.existsSync(out) ? out : null);
        return;
      }
      log(`cookie dump ok → ${out}`);
      finish(out);
    });
  });
}

function originForDomain(domain: string): string | null {
  const d = domain.replace(/^\./, "").toLowerCase();
  for (const [suffix, origin] of Object.entries(GAME_ORIGINS)) {
    if (d === suffix || d.endsWith("." + suffix)) return origin;
  }
  return null;
}

function hostMatches(cookieDomain: string, host: string): boolean {
  const d = cookieDomain.replace(/^\./, "").toLowerCase();
  const h = host.replace(/^www\./, "").toLowerCase();
  return d === h || d.endsWith("." + h) || h.endsWith("." + d);
}

/** Parse EditThisCookie / Cookie-Editor / flat cookie objects. */
function normalizeFlatCookie(raw: Record<string, unknown>): NormalizedCookie | null {
  const name = String(raw.name ?? raw.Name ?? "");
  const value = String(raw.value ?? raw.Value ?? "");
  if (!name) return null;
  const domain = String(raw.domain ?? raw.Domain ?? "");
  const pathName = String(raw.path ?? raw.Path ?? "/");
  const secure = Boolean(raw.secure ?? raw.Secure ?? true);
  const httpOnly = Boolean(raw.httpOnly ?? raw.HttpOnly ?? false);
  let expires: number | null = null;
  const exp =
    raw.expirationDate ??
    raw.expires ??
    raw.Expires ??
    raw.expiry ??
    raw.ExpirationDate;
  if (typeof exp === "number" && exp > 0) {
    // Cookie-Editor sometimes uses ms
    expires = exp > 1e12 ? Math.floor(exp / 1000) : exp;
  } else if (typeof exp === "string" && exp) {
    const t = Date.parse(exp);
    if (!Number.isNaN(t)) expires = Math.floor(t / 1000);
  }
  return { name, value, domain, path: pathName || "/", secure, httpOnly, expires };
}

function parseNetscape(text: string): NormalizedCookie[] {
  const out: NormalizedCookie[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const parts = t.split("\t");
    if (parts.length < 7) continue;
    const [domain, , pathName, secure, expires, name, value] = parts;
    out.push({
      domain,
      path: pathName || "/",
      secure: /^TRUE$/i.test(secure),
      expires: Number(expires) > 0 ? Number(expires) : null,
      name,
      value,
    });
  }
  return out;
}

function parseHeaderMap(obj: Record<string, unknown>): CookieDump {
  const byUrl: Record<string, NormalizedCookie[]> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val !== "string") continue;
    const origin =
      originForDomain(key) ||
      (key.startsWith("http") ? key : null) ||
      `https://${key.replace(/^\./, "")}/`;
    const host = (() => {
      try {
        return new URL(origin).hostname;
      } catch {
        return key;
      }
    })();
    const cookies: NormalizedCookie[] = [];
    for (const part of val.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const name = part.slice(0, idx).trim();
      const value = part.slice(idx + 1).trim();
      if (!name) continue;
      cookies.push({
        name,
        value,
        domain: host,
        path: "/",
        secure: true,
      });
    }
    if (cookies.length) byUrl[origin] = cookies;
  }
  return { byUrl, source: "header-map" };
}

/**
 * Accept several common cookie export shapes and normalize to CookieDump.
 */
export function parseCookieInput(raw: string): CookieDump {
  const text = raw.replace(/^\uFEFF/, "").trim();
  if (!text) return { byUrl: {}, errors: ["empty input"] };

  // Netscape
  if (text.includes("# Netscape") || /^\S+\tTRUE\t/m.test(text) || /^\S+\tFALSE\t/m.test(text)) {
    const flat = parseNetscape(text);
    const byUrl: Record<string, NormalizedCookie[]> = {};
    for (const c of flat) {
      const origin = originForDomain(c.domain || "") || `https://${(c.domain || "").replace(/^\./, "")}/`;
      (byUrl[origin] ||= []).push(c);
    }
    return { byUrl, source: "netscape", exportedAt: new Date().toISOString() };
  }

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { byUrl: {}, errors: ["Not valid JSON or Netscape cookies.txt"] };
  }

  // App dump
  if (data && typeof data === "object" && !Array.isArray(data) && "byUrl" in (data as object)) {
    const dump = data as CookieDump;
    dump.source = dump.source || "byUrl";
    dump.exportedAt = dump.exportedAt || new Date().toISOString();
    return dump;
  }

  // Flat array (EditThisCookie / Cookie-Editor)
  if (Array.isArray(data)) {
    const byUrl: Record<string, NormalizedCookie[]> = {};
    for (const row of data) {
      if (!row || typeof row !== "object") continue;
      const c = normalizeFlatCookie(row as Record<string, unknown>);
      if (!c) continue;
      const origin =
        originForDomain(c.domain || "") ||
        `https://${(c.domain || "localhost").replace(/^\./, "")}/`;
      (byUrl[origin] ||= []).push(c);
    }
    return {
      byUrl,
      source: "flat-array",
      exportedAt: new Date().toISOString(),
    };
  }

  // Header map or mixed object of domain → cookie string / array
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    const stringVals = Object.values(obj).every(
      (v) => typeof v === "string" || v == null
    );
    if (stringVals) return parseHeaderMap(obj);

    const byUrl: Record<string, NormalizedCookie[]> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (!Array.isArray(val)) continue;
      const origin =
        key.startsWith("http") ? key : originForDomain(key) || `https://${key}/`;
      for (const row of val) {
        if (!row || typeof row !== "object") continue;
        const c = normalizeFlatCookie(row as Record<string, unknown>);
        if (c) (byUrl[origin] ||= []).push(c);
      }
    }
    if (Object.keys(byUrl).length) {
      return { byUrl, source: "domain-arrays", exportedAt: new Date().toISOString() };
    }
  }

  return { byUrl: {}, errors: ["Unrecognized cookie format"] };
}

export function saveCookieDump(dump: CookieDump, file = manualCookiesPath()): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const payload: CookieDump = {
    ...dump,
    exportedAt: dump.exportedAt || new Date().toISOString(),
    source: dump.source || "manual",
  };
  fs.writeFileSync(file, JSON.stringify(payload, null, 2), "utf8");
  // Also mirror to the auto path so existing import path picks it up
  fs.writeFileSync(dumpPath(), JSON.stringify(payload, null, 2), "utf8");
  return file;
}

export function loadBestCookieDump(): CookieDump | null {
  for (const file of [manualCookiesPath(), dumpPath()]) {
    if (!fs.existsSync(file)) continue;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as CookieDump;
    } catch {
      // try next
    }
  }
  return null;
}

async function setOneCookie(
  ses: Session,
  gameUrl: string,
  c: NormalizedCookie
): Promise<boolean> {
  const hostFallback = new URL(gameUrl).hostname;
  const domain = (c.domain || hostFallback).replace(/^\./, "");
  const secure = c.secure !== false;
  const pathName = c.path || "/";
  // Chromium requires SameSite=None (+ Secure) for many CMP / ad cookies.
  const sameSite = secure ? ("no_restriction" as const) : ("lax" as const);
  const expirationDate =
    typeof c.expires === "number" && c.expires > 0 ? c.expires : undefined;
  try {
    await ses.cookies.set({
      url: `${secure ? "https" : "http"}://${domain}${pathName}`,
      name: c.name,
      value: String(c.value),
      domain: c.domain?.startsWith(".") ? c.domain : domain,
      path: pathName,
      secure,
      httpOnly: Boolean(c.httpOnly),
      sameSite,
      expirationDate,
    });
    return true;
  } catch {
    try {
      await ses.cookies.set({
        url: gameUrl,
        name: c.name,
        value: String(c.value),
        path: pathName,
        secure,
        httpOnly: Boolean(c.httpOnly),
        sameSite,
        expirationDate,
      });
      return true;
    } catch {
      return false;
    }
  }
}

export async function applyCookiesFromDump(
  ses: Session,
  gameUrl: string,
  dump: CookieDump
): Promise<number> {
  const host = new URL(gameUrl).hostname.replace(/^www\./, "");
  let set = 0;

  // Prefer byUrl buckets that match this game
  for (const [url, cookies] of Object.entries(dump.byUrl || {})) {
    let uHost = "";
    try {
      uHost = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      uHost = url.replace(/^www\./, "");
    }
    if (!hostMatches(uHost, host) && !hostMatches(host, uHost)) continue;
    for (const c of cookies || []) {
      if (await setOneCookie(ses, gameUrl, c)) set += 1;
    }
  }

  // Also scan all buckets for cookies whose domain matches (flat exports)
  if (set === 0) {
    for (const cookies of Object.values(dump.byUrl || {})) {
      for (const c of cookies || []) {
        if (c.domain && hostMatches(c.domain, host)) {
          if (await setOneCookie(ses, gameUrl, c)) set += 1;
        }
      }
    }
  }

  await ses.cookies.flushStore();
  return set;
}

export async function importIdentityForGame(
  partition: string,
  gameUrl: string,
  log: (m: string) => void
): Promise<IdentityImportResult> {
  const result: IdentityImportResult = {
    cookiesSet: 0,
    dumpPath: null,
    errors: [],
  };

  const dump = loadBestCookieDump();
  result.dumpPath = manualCookiesPath();
  if (!dump) {
    result.errors.push("no cookie dump yet — use Cookies dialog or drop a JSON file");
    log(`identity ${gameUrl}: no dump`);
    return result;
  }
  if (dump.errors?.length) result.errors.push(...dump.errors);

  try {
    const ses = session.fromPartition(partition);
    result.cookiesSet = await applyCookiesFromDump(ses, gameUrl, dump);
    log(`identity ${gameUrl}: cookies=${result.cookiesSet} source=${dump.source || "?"}`);
  } catch (err) {
    result.errors.push(String(err));
    log(`identity ${gameUrl}: ${err}`);
  }
  return result;
}

/** Save pasted/imported text and return parse + save summary. */
export function ingestManualCookieText(raw: string): {
  ok: boolean;
  file: string;
  cookieCount: number;
  origins: string[];
  errors: string[];
  dump: CookieDump;
} {
  const dump = parseCookieInput(raw);
  const origins = Object.keys(dump.byUrl || {});
  const cookieCount = origins.reduce(
    (n, o) => n + (dump.byUrl?.[o]?.length || 0),
    0
  );
  const errors = [...(dump.errors || [])];
  if (!cookieCount) {
    return {
      ok: false,
      file: "",
      cookieCount: 0,
      origins: [],
      errors: errors.length ? errors : ["No cookies parsed for DLE game hosts"],
      dump,
    };
  }
  const file = saveCookieDump(dump);
  return { ok: true, file, cookieCount, origins, errors, dump };
}

export async function readChromeLocalStorage(
  origin: string
): Promise<Record<string, string>> {
  return localStorageForOrigin(origin);
}

export async function injectLocalStorage(
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>,
  entries: Record<string, string>
): Promise<number> {
  if (!entries || !Object.keys(entries).length) return 0;
  const payload = JSON.stringify(entries);
  const code = `(() => {
    const data = ${payload};
    let n = 0;
    for (const [k, v] of Object.entries(data)) {
      try { localStorage.setItem(k, String(v)); n++; } catch (e) {}
    }
    return n;
  })()`;
  try {
    const n = (await executeJavaScript(code, true)) as number;
    return n || 0;
  } catch {
    return 0;
  }
}

export function chromeUserDataHint(): string {
  if (process.platform === "win32") {
    return path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "Google",
      "Chrome",
      "User Data",
      "Default"
    );
  }
  return "(chrome profile)";
}

export function exampleManualCookieJson(): string {
  return JSON.stringify(
    {
      byUrl: {
        "https://www.centumth.com/": [
          {
            name: "YOUR_COOKIE_NAME",
            value: "YOUR_COOKIE_VALUE",
            domain: ".centumth.com",
            path: "/",
            secure: true,
          },
        ],
        "https://maptap.gg/": [
          {
            name: "YOUR_COOKIE_NAME",
            value: "YOUR_COOKIE_VALUE",
            domain: ".maptap.gg",
            path: "/",
            secure: true,
          },
        ],
      },
    },
    null,
    2
  );
}
