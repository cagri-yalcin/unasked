"""Ask a real Chromium which warnings it shows for a list of manifests."""

import json
import pathlib
import tempfile

from playwright.sync_api import sync_playwright


def warnings(manifests: list[dict]) -> tuple[str, list[list[str]]]:
    d = pathlib.Path(tempfile.mkdtemp())
    (d / "manifest.json").write_text(
        json.dumps(
            {
                "manifest_version": 3,
                "name": "probe",
                "version": "1",
                "permissions": ["management"],
                "background": {"service_worker": "b.js"},
            }
        )
    )
    (d / "b.js").write_text("")
    with sync_playwright() as p:
        c = p.chromium.launch_persistent_context(
            "", channel="chromium", headless=True, args=[f"--disable-extensions-except={d}", f"--load-extension={d}"]
        )
        w = c.service_workers[0] if c.service_workers else c.wait_for_event("serviceworker")
        out = w.evaluate(
            """async ms=>{const o=[];for(const m of ms)o.push(await chrome.management
               .getPermissionWarningsByManifest(JSON.stringify(m)).catch(e=>['ERROR '+e.message]));return o}""",
            [{"manifest_version": 3, "name": "t", "version": "1", **m} for m in manifests],
        )
        version = w.evaluate("navigator.userAgent.match(/Chrome.(\\d+)/)[1]")
        c.close()
    return version, out
