"""Install real packed extensions in a real Chromium, update them, and read what the browser did.

Nothing here predicts anything. Every history is a list of manifests (version 1, 2, ...). The first
one is installed, the others arrive as ordinary updates from a server on 127.0.0.1, and Chromium
says after each one whether the extension is still running or was switched off to ask the user.

Linux only. It writes to /usr/share/chromium/extensions, where Chromium looks for packages that the
system wants installed, and cleans up after itself.
"""

import functools
import hashlib
import http.server
import io
import json
import pathlib
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import zipfile

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from playwright.sync_api import sync_playwright

EXTERNAL = pathlib.Path("/usr/share/chromium/extensions")
KEYS: list = []


def _field(number: int, data: bytes) -> bytes:
    def varint(n: int) -> bytes:
        out = b""
        while n > 127:
            out += bytes([n & 127 | 128])
            n >>= 7
        return out + bytes([n])

    return varint(number << 3 | 2) + varint(len(data)) + data


def key(i: int):
    while len(KEYS) <= i:
        k = rsa.generate_private_key(65537, 2048)
        pub = k.public_key().public_bytes(serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo)
        digest = hashlib.sha256(pub).digest()[:16]
        KEYS.append((k, pub, digest, "".join(chr(97 + int(c, 16)) for c in digest.hex())))
    return KEYS[i]


def pack(manifest: dict, i: int) -> bytes:
    """A signed CRX3 package holding the manifest and the files that it names."""
    k, pub, digest, _ = key(i)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps(manifest))
        z.writestr("a.js", "")
        z.writestr("a.html", "<title>a</title>")
    data = buf.getvalue()
    signed = _field(1, digest)
    sig = k.sign(
        b"CRX3 SignedData\0" + struct.pack("<I", len(signed)) + signed + data, padding.PKCS1v15(), hashes.SHA256()
    )
    head = _field(2, _field(1, pub) + _field(2, sig)) + _field(10000, signed)
    return b"Cr24" + struct.pack("<II", 3, len(head)) + head + data


def chromium_path() -> str:
    with sync_playwright() as p:
        return p.chromium.executable_path


def _port() -> int:
    import socket

    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def measure(histories: list[list[dict]], per_browser: int = 25) -> tuple[str, list[list[str]]]:
    """For every history, what Chromium did at each update: "silent", "asks" or "error"."""
    out, version = [], ""
    for at in range(0, len(histories), per_browser):
        version, got = _measure(histories[at : at + per_browser])
        out += got
    return version, out


def _measure(histories: list[list[dict]]) -> tuple[str, list[list[str]]]:
    work = pathlib.Path(tempfile.mkdtemp(prefix="unasked-"))
    web = work / "web"
    web.mkdir()
    port, cdp = _port(), _port()

    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Quiet, directory=str(web)))
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def publish(step: int) -> None:
        apps = []
        for i, h in enumerate(histories):
            v = min(step, len(h))
            m = {
                "manifest_version": 3,
                "name": f"t{i}",
                **h[v - 1],
                "version": str(v),
                "update_url": f"http://127.0.0.1:{port}/u.xml",
            }
            (web / f"{i}-{v}.crx").write_bytes(pack(m, i))
            apps.append(
                f"<app appid='{key(i)[3]}'><updatecheck version='{v}' "
                f"codebase='http://127.0.0.1:{port}/{i}-{v}.crx'/></app>"
            )
        (web / "u.xml").write_text(
            "<?xml version='1.0'?><gupdate xmlns='http://www.google.com/"
            f"update2/response' protocol='2.0'>{''.join(apps)}</gupdate>"
        )

    mine: list[pathlib.Path] = []
    browser = None
    try:
        publish(1)
        EXTERNAL.mkdir(parents=True, exist_ok=True)
        for i in range(len(histories)):
            f = EXTERNAL / f"{key(i)[3]}.json"
            f.write_text(json.dumps({"external_crx": str(web / f"{i}-1.crx"), "external_version": "1"}))
            mine.append(f)
        browser = subprocess.Popen(
            [
                "xvfb-run",
                "-a",
                chromium_path(),
                "--no-sandbox",
                "--no-first-run",
                f"--remote-debugging-port={cdp}",
                f"--user-data-dir={work / 'profile'}",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        with sync_playwright() as p:
            for _ in range(60):
                try:
                    b = p.chromium.connect_over_cdp(f"http://127.0.0.1:{cdp}")
                    break
                except Exception:
                    time.sleep(0.5)
            else:
                raise RuntimeError("Chromium did not start")
            page = b.contexts[0].new_page()
            page.goto("chrome://extensions")
            page.evaluate("chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true})")

            def state() -> dict:
                rows = page.evaluate(
                    "chrome.developerPrivate.getExtensionsInfo({includeDisabled:true,includeTerminated:true})"
                    ".then(l=>l.map(e=>[e.id,e.version,e.state]))"
                )
                return {r[0]: (int(r[1].split(".")[0]), r[2]) for r in rows}

            def settle(step: int) -> dict:
                last, still = None, 0
                for _ in range(150):
                    now = state()
                    if all(now.get(key(i)[3], (0,))[0] == min(step, len(h)) for i, h in enumerate(histories)):
                        page.wait_for_timeout(300)
                        return state()
                    still = still + 1 if now == last else 0
                    last = now
                    if still > 25:
                        break
                    page.wait_for_timeout(400)
                return last or {}

            now = settle(1)
            ok = [now.get(key(i)[3]) == (1, "ENABLED") for i in range(len(histories))]
            steps: list[list[str]] = [[] for _ in histories]
            for step in range(2, max(map(len, histories)) + 1):
                publish(step)
                page.evaluate("chrome.developerPrivate.autoUpdate()")
                now = settle(step)
                for i, h in enumerate(histories):
                    if step > len(h):
                        continue
                    v, s = now.get(key(i)[3], (0, ""))
                    good = ok[i] and v == step
                    steps[i].append({"ENABLED": "silent", "DISABLED": "asks"}.get(s, "error") if good else "error")
            version = b.version
            b.new_browser_cdp_session().send("Browser.close")
        browser.wait(20)
        return version, steps
    finally:
        for f in mine:
            f.unlink(missing_ok=True)
        if browser and browser.poll() is None:
            browser.terminate()
        server.shutdown()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    A = {"host_permissions": ["<all_urls>"]}
    t = time.time()
    print(
        measure(
            [
                [A, {**A, "permissions": ["cookies", "scripting", "webRequest", "tabs"]}],
                [{"permissions": ["storage"]}, {"permissions": ["storage", "history"]}],
                [{"permissions": ["history"]}, {}, {"permissions": ["history"]}],
                [{}, {"optional_permissions": ["history"], "optional_host_permissions": ["<all_urls>"]}],
                [{}, {"content_scripts": [{"matches": ["https://a.com/*"], "js": ["a.js"]}]}],
            ]
        ),
        round(time.time() - t, 1),
        "s",
    )
