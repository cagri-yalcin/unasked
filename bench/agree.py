"""Random extensions, two opinions: this tool's and a real Chromium's. They must be the same.

python bench/agree.py --histories 1000 --manifests 5000 --seed 1
"""

import argparse
import json
import pathlib
import random
import signal
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from chromium import measure  # noqa: E402
from texts import warnings  # noqa: E402

LOUD = [
    "accessibilityFeatures.modify",
    "accessibilityFeatures.read",
    "bookmarks",
    "clipboardRead",
    "clipboardWrite",
    "contentSettings",
    "debugger",
    "declarativeNetRequest",
    "declarativeNetRequestFeedback",
    "desktopCapture",
    "downloads",
    "downloads.open",
    "favicon",
    "geolocation",
    "history",
    "identity.email",
    "management",
    "nativeMessaging",
    "notifications",
    "pageCapture",
    "privacy",
    "processes",
    "proxy",
    "readingList",
    "sessions",
    "system.storage",
    "tabCapture",
    "tabGroups",
    "tabs",
    "topSites",
    "transientBackground",
    "ttsEngine",
    "webAuthenticationProxy",
    "webNavigation",
]
QUIET = [
    "activeTab",
    "alarms",
    "background",
    "browsingData",
    "contextMenus",
    "cookies",
    "declarativeContent",
    "declarativeNetRequestWithHostAccess",
    "downloads.ui",
    "fontSettings",
    "gcm",
    "identity",
    "idle",
    "offscreen",
    "power",
    "scripting",
    "search",
    "sidePanel",
    "storage",
    "system.cpu",
    "system.display",
    "system.memory",
    "tts",
    "unlimitedStorage",
    "userScripts",
    "webRequest",
    "webRequestAuthProvider",
]
NAMES = ["a", "b", "shop.a", "x.shop.a", "www.a", "www.b", "mail"]
ENDINGS = [
    "com",
    "net",
    "org",
    "de",
    "com.tr",
    "co.uk",
    "github.io",
    "blogspot.com",
    "kawasaki.jp",
    "zzunk",
    "com.",
    "google",
]
ODD = [
    "<all_urls>",
    "*://*/*",
    "https://*/*",
    "http://*/*",
    "https://*.com/*",
    "https://*.com.tr/*",
    "*://*.net/*",
    "file:///*",
    "http://localhost/*",
    "http://*.localhost/*",
    "http://127.0.0.1/*",
    "http://10.0.0.1:8080/*",
    "https://city.kawasaki.jp/*",
    "https://city.com/*",
    "chrome://favicon/",
    "nonsense",
    "https://A.com/x/*",
    "https://xn--mnchen-3ya.de/*",
    "https://münchen.com/*",
    "http://[::1]/*",
    "https://*.github.io/*",
    "https://com/*",
]


def pattern(r: random.Random) -> str:
    if r.random() < 0.18:
        return r.choice(ODD)
    return f"{r.choice(['*', 'http', 'https'])}://{r.choice(['', '', '*.'])}{r.choice(NAMES)}.{r.choice(ENDINGS)}/*"


def change(r: random.Random, m: dict) -> dict:
    """The same extension a version later: something added, sometimes something dropped."""
    m = json.loads(json.dumps(m))
    for _ in range(r.choice([1, 1, 2, 3])):
        what = r.random()
        if what < 0.5:
            m.setdefault("permissions", []).append(r.choice(LOUD if r.random() < 0.7 else QUIET))
        elif what < 0.75:
            m.setdefault("host_permissions", []).append(pattern(r))
        elif what < 0.85:
            m["content_scripts"] = [{"matches": [script(r)], "js": ["a.js"]}]
        elif what < 0.88:
            m["devtools_page"] = "a.html"
        elif what < 0.9:
            m["chrome_url_overrides"] = {"newtab": "a.html"}
        elif what < 0.94:
            m.setdefault("optional_permissions", []).append(r.choice(["history", "bookmarks", "cookies"]))
        elif m:
            m.pop(r.choice(list(m)))
    if m.get("permissions") and r.random() < 0.2:
        m["permissions"].remove(r.choice(m["permissions"]))
    for k in ("permissions", "host_permissions", "optional_permissions"):
        if k in m:
            m[k] = list(dict.fromkeys(m[k]))
    m["optional_permissions"] = [p for p in m.get("optional_permissions", []) if p not in m.get("permissions", [])]
    return m


def script(r: random.Random) -> str:
    while True:  # an invalid pattern here stops the whole extension from loading
        p = pattern(r)
        if "://" in p and not p.startswith("chrome") or p == "<all_urls>":
            return p


def start(r: random.Random) -> dict:
    m: dict = {}
    for _ in range(r.choice([0, 1, 1, 2, 3])):
        m = change(r, m)
    return m


def engine(**q) -> dict:
    out = subprocess.run(
        ["node", str(pathlib.Path(__file__).parent / "engine.mjs")],
        input=json.dumps(q),
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return json.loads(out)


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--histories", type=int, default=300)
    a.add_argument("--manifests", type=int, default=2000)
    a.add_argument("--seed", type=int, default=int(time.time()))
    o = a.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # so that a stopped run still cleans up
    r = random.Random(o.seed)
    bad = 0

    t = time.time()
    single = [start(r) for _ in range(o.manifests)]
    version, real = warnings(single)
    if int(version) < 161:  # older ones write "a.com." with its dot; what they decide is the same
        kept = [(m, x) for m, x in zip(single, real, strict=True) if "com./" not in json.dumps(m)]
        single, real = [m for m, _ in kept], [x for _, x in kept]
    mine = engine(single=single)["single"]
    for m, x, y in zip(single, real, mine, strict=True):
        if sorted(x) != y:
            bad += 1
            if bad <= 15:
                print("WARNINGS", json.dumps(m, ensure_ascii=False), "\n  Chromium", sorted(x), "\n  Unasked ", y)
    print(f"warnings: {len(single) - bad} of {len(single)} manifests agree, {time.time() - t:.0f} s", flush=True)

    pairs = []
    for _ in range(o.histories):
        h = [start(r)]
        for _ in range(r.choice([1, 1, 2])):
            h.append(change(r, h[-1]))
        pairs.append(h)
    version, real2 = measure(pairs)
    mine2 = engine(pairs=pairs)["pairs"]
    count = {"silent": 0, "asks": 0}
    wrong = broken = 0
    for h, x, y in zip(pairs, real2, mine2, strict=True):
        for i, (p, q) in enumerate(zip(x, y, strict=True)):
            if p == "error":
                broken += 1
                print("NOT MEASURED", json.dumps(h, ensure_ascii=False))
                break
            count[p] += 1
            if p != q:
                wrong += 1
                if wrong <= 15:
                    print("UPDATE", i + 1, json.dumps(h, ensure_ascii=False), "\n  Chromium", p, " Unasked", q)
            if p == "asks":
                break  # it stays off until a person accepts, so later versions say nothing new
    total = sum(count.values())
    print(
        f"updates: {total - wrong} of {total} agree (Chromium {version}: {count['silent']} silent, "
        f"{count['asks']} asked), {broken} not measured, seed {o.seed}"
    )
    return bool(bad or wrong or broken or count["silent"] < total / 10 or count["asks"] < total / 10)


if __name__ == "__main__":
    sys.exit(main())
