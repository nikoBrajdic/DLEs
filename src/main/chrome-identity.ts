/**
 * Import browser identity (cookies) from a JSON dump produced by
 * tools/chrome-dump/dump-cookies.py (system Python + browser-cookie3).
 *
 * Streaks often also live in localStorage/IndexedDB — cookies alone may not
 * be enough. Close Chrome if the dump reports a locked DB, then relaunch DLE.
 */
import fs from "fs";
import path from "path";
import os from "os";
import { spawnSync } from "child_process";
import { app, session, type Session } from "electron";

export interface IdentityImportResult {
  cookiesSet: number;
  dumpPath: string | null;
  errors: string[];
}

function dumpPath(): string {
  return path.join(app.getPath("userData"), "chrome-cookies.json");
}

function findPython(): string | null {
  if (process.platform === "win32") {
    const candidates = [
      "C:\\Python314\\python.exe",
      "C:\\Python313\\python.exe",
      "C:\\Python312\\python.exe",
      path.join(process.env["LOCALAPPDATA"] || "", "Programs", "Python", "Python314", "python.exe"),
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

/** Run system-Python cookie dump (DPAPI via browser-cookie3). */
export function runChromeCookieDump(log: (m: string) => void): string | null {
  const script = findDumpScript();
  const out = dumpPath();
  if (!script) {
    log("chrome dump script missing — skip cookie import");
    return fs.existsSync(out) ? out : null;
  }
  const py = findPython();
  if (!py) {
    log("python not found — skip cookie dump");
    return fs.existsSync(out) ? out : null;
  }
  const args = py.endsWith("py.exe")
    ? ["-3", script, out]
    : [script, out];
  const exe = py.endsWith("py.exe") ? py : py;
  const r = spawnSync(exe, args, {
    encoding: "utf8",
    timeout: 120000,
    windowsHide: true,
  });
  if (r.status !== 0) {
    log(`cookie dump failed: ${r.stderr || r.stdout || r.error}`);
    return fs.existsSync(out) ? out : null;
  }
  log(`cookie dump ok → ${out}`);
  return out;
}

type CookieDump = {
  byUrl?: Record<
    string,
    Array<{
      name: string;
      value: string;
      domain?: string;
      path?: string;
      expires?: number | null;
      httpOnly?: boolean;
      secure?: boolean;
    }>
  >;
  errors?: string[];
};

async function applyCookiesFromDump(
  ses: Session,
  gameUrl: string,
  dump: CookieDump
): Promise<number> {
  const host = new URL(gameUrl).hostname.replace(/^www\./, "");
  let set = 0;
  for (const [url, cookies] of Object.entries(dump.byUrl || {})) {
    let uHost = "";
    try {
      uHost = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    if (uHost !== host && !host.endsWith(uHost) && !uHost.endsWith(host)) continue;
    for (const c of cookies || []) {
      try {
        const domain = (c.domain || uHost).replace(/^\./, "");
        const secure = c.secure !== false;
        await ses.cookies.set({
          url: `${secure ? "https" : "http"}://${domain.replace(/^\./, "")}${c.path || "/"}`,
          name: c.name,
          value: String(c.value),
          domain: c.domain,
          path: c.path || "/",
          secure,
          httpOnly: Boolean(c.httpOnly),
          expirationDate:
            typeof c.expires === "number" && c.expires > 0 ? c.expires : undefined,
        });
        set += 1;
      } catch {
        try {
          await ses.cookies.set({
            url: gameUrl,
            name: c.name,
            value: String(c.value),
            path: c.path || "/",
          });
          set += 1;
        } catch {
          // skip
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

  const file = dumpPath();
  result.dumpPath = file;
  if (!fs.existsSync(file)) {
    result.errors.push("no cookie dump yet");
    log(`identity ${gameUrl}: no dump at ${file}`);
    return result;
  }

  try {
    const dump = JSON.parse(fs.readFileSync(file, "utf8")) as CookieDump;
    if (dump.errors?.length) result.errors.push(...dump.errors);
    const ses = session.fromPartition(partition);
    result.cookiesSet = await applyCookiesFromDump(ses, gameUrl, dump);
    log(`identity ${gameUrl}: cookies=${result.cookiesSet}`);
  } catch (err) {
    result.errors.push(String(err));
    log(`identity ${gameUrl}: ${err}`);
  }
  return result;
}

export async function readChromeLocalStorage(
  _origin: string
): Promise<Record<string, string>> {
  return {};
}

export async function injectLocalStorage(
  _executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>,
  _entries: Record<string, string>
): Promise<number> {
  return 0;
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
