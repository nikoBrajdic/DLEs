#!/usr/bin/env python3
"""Export Chrome/Edge cookies for DLE game hosts → JSON for the Electron app.

Modern Chrome may use App-Bound Encryption (ABE). If decryption fails, close
Chrome and retry, or accept that streaks will live in the DLE app profile after
the first play-through inside the app.
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

URLS = [
    "https://www.centumth.com/",
    "https://www.majoritygame.com/",
    "https://maptap.gg/",
    "https://magnitudle.com/",
    "https://topfivetrivia.com/",
    "https://www.trivmount.com/",
]

HOST_SUFFIXES = [
    "centumth.com",
    "majoritygame.com",
    "maptap.gg",
    "magnitudle.com",
    "topfivetrivia.com",
    "trivmount.com",
]


def ensure_browser_cookie3():
    try:
        import browser_cookie3  # type: ignore
        return browser_cookie3
    except ImportError:
        import subprocess

        subprocess.check_call(
            [sys.executable, "-m", "pip", "install", "--user", "browser-cookie3"],
            stdout=sys.stderr,
        )
        import browser_cookie3  # type: ignore
        return browser_cookie3


def host_matches(cookie_domain: str, suffix: str) -> bool:
    d = (cookie_domain or "").lstrip(".").lower()
    s = suffix.lower()
    return d == s or d.endswith("." + s)


def main() -> int:
    bc = ensure_browser_cookie3()
    out = Path(
        sys.argv[1]
        if len(sys.argv) > 1
        else Path(os.environ.get("APPDATA", ".")) / "dle-score-app" / "chrome-cookies.json"
    )
    out.parent.mkdir(parents=True, exist_ok=True)

    errors: list[str] = []
    all_cookies: list = []

    for name, loader in (
        ("chrome", getattr(bc, "chrome", None)),
        ("edge", getattr(bc, "edge", None)),
    ):
        if loader is None:
            continue
        try:
            jar = loader()
            batch = list(jar)
            print(f"{name}: loaded {len(batch)} cookies", file=sys.stderr)
            all_cookies.extend(batch)
        except Exception as exc:  # noqa: BLE001
            msg = f"{name}: {exc}"
            errors.append(msg)
            print(msg, file=sys.stderr)

    by_url: dict[str, list[dict]] = {u: [] for u in URLS}
    seen: set[tuple[str, str, str]] = set()

    for c in all_cookies:
        for url in URLS:
            suffix = urlparse(url).hostname or ""
            suffix = suffix[4:] if suffix.startswith("www.") else suffix
            if not host_matches(c.domain, suffix):
                continue
            key = (url, c.domain, c.name)
            if key in seen:
                continue
            seen.add(key)
            by_url[url].append(
                {
                    "name": c.name,
                    "value": c.value,
                    "domain": c.domain,
                    "path": c.path or "/",
                    "secure": bool(c.secure),
                    "expires": int(c.expires) if c.expires else None,
                }
            )

    for url, cookies in by_url.items():
        print(f"ok {url} ({len(cookies)} cookies)", file=sys.stderr)

    if not all_cookies and errors:
        errors.append(
            "Chrome cookie decryption failed (often App-Bound Encryption). "
            "Streaks will still persist inside DLE Scores after you play once here."
        )

    payload = {
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "byUrl": by_url,
        "errors": errors,
    }
    out.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(str(out))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
