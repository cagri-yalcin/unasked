"""Uses the page in Chromium, on a desk and on a phone, and asks axe-core about it.

python bench/check_page.py [axe.min.js] [--pictures]
"""

from __future__ import annotations

import functools
import json
import pathlib
import sys
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import Page, expect, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
CARD = """
  .top > div, .examples, .stop, .facts, .how, footer, #answer, #desk h3:first-of-type, #agreed {
    display: none !important }
  main { padding: 0 60px } .top { display: block; padding-top: 48px } h1 { font-size: 82px }
  .desk { display: block; margin-top: 34px } .slip { padding: 14px 40px } .slip h2 { display: none }
  .signed { margin-top: 0 } #quiet { grid-template-columns: repeat(3, 1fr); gap: 4px 24px } #quiet b { font-size: 26px }
  #quiet li > span, #quiet li:nth-child(5) { display: none }
"""


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *_: object) -> None:
        pass


def packed(file: str, **m: object) -> dict:
    return {
        "name": file,
        "mimeType": "application/json",
        "buffer": json.dumps({"manifest_version": 3, "name": "Mine", "version": "1", **m}).encode(),
    }


def use(page: Page, address: str) -> None:
    answer = page.locator("#answer")
    page.goto(address)
    expect(answer).to_have_text("The next update could add 13 powers without a question.")
    expect(page.locator("#quiet")).to_contain_text("proxy")
    page.get_by_role("button", name="Reads one site").click()
    expect(page.locator("#renamed")).to_contain_text("example.net")
    page.get_by_role("button", name="An update, before and after").click()
    expect(answer).to_have_text("1 of 2 updates gained something without asking.")
    expect(page.locator(".step")).to_have_count(2)
    expect(page.locator("#held")).to_contain_text("proxy")

    every = {"host_permissions": ["<all_urls>"]}
    files = page.locator("#files")
    files.set_input_files(
        [packed("b.json", version="1.10", permissions=["cookies"], **every), packed("a.json", version="1.9", **every)]
    )
    expect(page.locator(".step")).to_have_count(1)
    expect(page.locator(".step b")).to_have_text("1.9 to 1.10")
    expect(page.locator(".step mark")).to_have_text("Passes without asking")
    files.set_input_files(packed("x.json", name="<img src=x onerror=alert(1)>"))
    expect(page.locator("#slip-title")).to_contain_text("<img src=x")
    files.set_input_files({"name": "no.crx", "mimeType": "", "buffer": b"hello"})
    expect(answer).to_contain_text("no.crx could not be read")
    expect(page.locator("#desk")).to_be_hidden()
    page.get_by_role("button", name="Reads every site").click()
    expect(page.locator("#desk")).to_be_visible()


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT / "site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/"
    axe = [a for a in sys.argv[1:] if a.endswith(".js")]
    with sync_playwright() as play:
        browser = play.chromium.launch()
        for width, height in ((1280, 900), (390, 844), (320, 640)):
            page = browser.new_context(viewport={"width": width, "height": height}, bypass_csp=bool(axe)).new_page()
            said: list[str] = []
            page.on("console", lambda m, said=said: said.append(m.text))
            page.on("pageerror", lambda e, said=said: said.append(str(e)))
            outside: list[str] = []
            page.on("request", lambda r, o=outside: None if r.url.startswith((address, "data:")) else o.append(r.url))
            use(page, address)
            for example in ("every", "update"):
                page.locator(f"[data-example={example}]").click()
                assert page.evaluate("document.documentElement.scrollWidth") <= width, f"wider than {width}"
                if axe:
                    page.evaluate(pathlib.Path(axe[0]).read_text("utf-8"))
                    found = page.evaluate("axe.run().then(r => r.violations.map(v => [v.id, v.nodes[0].html]))")
                    assert not found, found
            assert not said, said
            assert not outside, outside
            print(f"{width} x {height}: fine")
        if "--pictures" in sys.argv:
            card = browser.new_context(viewport={"width": 1200, "height": 630}, bypass_csp=True).new_page()
            card.goto(address)
            card.add_style_tag(content=CARD)
            card.evaluate("document.fonts.ready")
            card.screenshot(path=str(ROOT / "site" / "card.png"))
            demo = browser.new_page(viewport={"width": 1280, "height": 1060})
            demo.goto(address)
            demo.evaluate("document.fonts.ready")
            demo.screenshot(path=str(ROOT / "docs" / "demo.png"))
        browser.close()


if __name__ == "__main__":
    main()
