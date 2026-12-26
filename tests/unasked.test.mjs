import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { named, open, parse } from "../site/package.js";
import { compare, next, powers, site, unsaid, warnings } from "../site/unasked.js";

const p = (...permissions) => ({ permissions });
const h = (...host_permissions) => ({ host_permissions });
const all = h("<all_urls>");
const answer = (...ms) => compare(ms).map((s) => (s.asks ? "asks" : "silent"));

// Each line was first seen in a real Chromium 158 and hold in 161; bench/agree.py goes on checking with new ones.
const MEASURED = [
  ["every site, then cookies and more", all, { ...all, ...p("cookies", "scripting", "webRequest", "tabs") }, "silent"],
  ["every site, then proxy", all, { ...all, ...p("proxy") }, "silent"],
  ["every site, then debugger", all, { ...all, ...p("debugger") }, "asks"],
  ["every site, then history", all, { ...all, ...p("history") }, "asks"],
  ["storage, then history", p("storage"), p("storage", "history"), "asks"],
  ["history, then tabs", p("history"), p("history", "tabs", "topSites"), "silent"],
  ["tabs, then sessions", p("tabs"), p("tabs", "sessions"), "asks"],
  ["tabs, then every site", p("tabs"), all, "asks"],
  ["topSites, then tabs", p("topSites"), p("tabs"), "asks"],
  ["never asked: browsingData", {}, p("browsingData"), "silent"],
  ["optional stays optional", {}, { optional_permissions: ["history"], optional_host_permissions: ["<all_urls>"] }, "silent"],
  ["another ending", h("https://a.com/*"), h("https://a.net/*"), "silent"],
  ["another ending of two parts", h("https://x.co.uk/*"), h("https://x.com/*"), "silent"],
  ["github.io is not an ending", h("https://x.github.io/*"), h("https://x.com/*"), "asks"],
  ["one site, then its subdomains", h("https://a.com/*"), h("https://*.a.com/*"), "asks"],
  ["subdomains, then one of another ending", h("https://*.a.com/*"), h("https://x.a.net/*"), "silent"],
  ["www, then the bare name", h("https://www.a.com/*"), h("https://a.com/*"), "asks"],
  ["*.com is not every site", h("https://*.com/*"), all, "asks"],
  ["*.com, then *.net", h("https://*.com/*"), h("https://*.net/*"), "silent"],
  ["wildcard endings from the list", h("https://a.kawasaki.jp/*"), h("https://a.com/*"), "asks"],
  ["and their exceptions", h("https://city.kawasaki.jp/*"), h("https://city.com/*"), "silent"],
  ["files, though there is no warning text", {}, h("file:///*"), "asks"],
  ["proxy holds every site", p("proxy"), { ...p("proxy"), ...all }, "silent"],
  ["webAuthenticationProxy only says so", p("webAuthenticationProxy"), { ...p("webAuthenticationProxy"), ...h("https://a.com/*") }, "asks"],
  ["devtools page holds every site", { devtools_page: "a.html" }, all, "silent"],
  ["new tab page", all, { ...all, chrome_url_overrides: { newtab: "a.html" } }, "asks"],
  ["content script to host", { content_scripts: [{ matches: ["https://a.com/*"] }] }, h("https://a.com/*"), "silent"],
  ["punycode is the same name", h("https://xn--mnchen-3ya.de/*"), h("https://münchen.com/*"), "silent"],
];
for (const [name, a, b, want] of MEASURED) test(name, () => assert.deepEqual(answer(a, b), [want]));

test("a permission that was dropped comes back without a question", () => {
  const steps = compare([p("history"), {}, p("history")]);
  assert.deepEqual(steps.map((s) => s.asks), [false, false]);
  assert.equal(steps[1].gained[0].back, true);
});

test("warning texts", () => {
  const w = (m) => [...warnings(powers(m))];
  assert.deepEqual(w({ ...all, ...p("tabs", "sessions", "topSites", "favicon", "declarativeNetRequest") }), ["Read and change all your data on all websites"]);
  assert.deepEqual(w(h("https://b.com/*", "https://*.a.com/*", "https://c.com/*")), ["Read and change your data on all a.com sites, b.com, and c.com"]);
  assert.deepEqual(w(h(..."abcd".split("").map((c) => `https://${c}.com/*`))), ["Read and change your data on a number of websites"]);
  assert.deepEqual(w(h("https://google.de/*", "https://google.com/*")), ["Read and change your data on google.com"]);
  assert.deepEqual(w(p("clipboardRead", "clipboardWrite")), ["Read and modify data you copy and paste"]);
});

test("patterns that Chrome ignores", () => {
  for (const x of ["nonsense", "chrome://favicon/", "https://a.*/*", "https://a.com"]) assert.equal(site(x), null, x);
});

test("what could come next", () => {
  const n = next(powers(all));
  assert.ok(n.quiet.includes("cookies") && n.quiet.includes("proxy") && n.loud.includes("history") && !n.renamed.length);
  const one = next(powers(h("https://shop.com./*")));
  assert.ok(one.loud.includes("<all_urls>"));
  assert.deepEqual(one.renamed, ["shop"]);
  assert.ok(!next(powers({})).quiet.includes("cookies"), "cookies do nothing without a site");
});

test("what it already has and no warning named", () => {
  const u = (m) => unsaid(powers(m));
  assert.deepEqual(u({ ...all, ...p("cookies", "proxy", "tabs", "privacy", "management", "storage") }), ["cookies", "proxy", "tabs"]);
  assert.deepEqual(u(p("tabs", "webNavigation", "clipboardRead", "clipboardWrite")), []);
  assert.deepEqual(u(p("tabs", "debugger")), ["tabs"], "debugger hides the warning for tabs");
  assert.deepEqual(u(p("cookies", "browsingData")), ["browsingData"], "cookies do nothing without a site");
  assert.deepEqual(u(p("proxy")), ["proxy"]);
});

test("odd manifests do not break it", () => {
  for (const m of [{}, { permissions: null }, { permissions: [1, null, { usbDevices: [] }] }, { content_scripts: [null, {}] }, { host_permissions: "x" }]) {
    assert.deepEqual(answer(m, m), ["silent"]);
    next(powers(m));
    unsaid(powers(m));
  }
});

// ------------------------------------------------------------ packages

function zip(files) {
  const parts = [], dir = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), d = deflateRawSync(text), l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50); l.writeUInt16LE(8, 8); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(d.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, n, d); dir.push(c, n); at += 30 + n.length + d.length;
  }
  const c = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(c.length, 12); e.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, c, e]);
}
const manifest = (m) => JSON.stringify({ manifest_version: 3, name: "T", version: "1", ...m });
const bytes = (b) => new Uint8Array(b);

test("reads a zip and a crx, with the name from its language file", async () => {
  const z = zip({ "manifest.json": manifest({ name: "__MSG_App__", default_locale: "tr" }), "_locales/tr/messages.json": '{"app":{"message":"Defter"}}' });
  for (const b of [z, Buffer.concat([Buffer.from("Cr24\x03\0\0\0\x05\0\0\0hello", "latin1"), z])]) assert.equal((await open(bytes(b))).name, "Defter");
});

test("a manifest may have comments and a byte order mark", () => {
  assert.equal(parse('\uFEFF{ // hi\n"manifest_version": 3, "homepage_url": "https://a.com/x" }').homepage_url, "https://a.com/x");
});

test("says why a file cannot be read", async () => {
  await assert.rejects(open(bytes(Buffer.from("hello"))), /not a \.crx/);
  await assert.rejects(open(bytes(zip({ "a.txt": "x" }))), /no manifest\.json/);
  await assert.rejects(open(bytes(zip({ "manifest.json": "{" }))), /not valid JSON/);
  await assert.rejects(open(bytes(zip({ "manifest.json": " ".repeat(5 << 20) }))), /too large/);
  await assert.rejects(open(bytes(Buffer.from("{}"))), /manifest_version/);
  const z = zip({ "manifest.json": manifest() });
  for (let i = 0; i < z.length; i++) { // no single wrong byte may escape as another kind of error
    const b = Buffer.from(z); b[i] ^= 0xff;
    await open(bytes(b)).catch((e) => assert.equal(e.constructor.name, "NotAnExtension", `byte ${i}: ${e}`));
  }
  assert.equal(await named({ name: "__MSG_x__" }, async () => "broken"), "Unnamed");
});

// ------------------------------------------------------------ command line

const tmp = mkdtempSync(join(tmpdir(), "unasked-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));
const run = (...a) => spawnSync(process.execPath, ["bin/unasked.mjs", ...a], { encoding: "utf8" });
const file = (name, m) => { const f = join(tmp, name); writeFileSync(f, manifest(m)); return f; };

test("compares two versions and sets the exit code", () => {
  const a = file("1.json", all), b = file("2.json", { version: "2", ...all, ...p("cookies") }), c = file("3.json", { version: "3", ...all, ...p("cookies", "history") });
  const r = run(a, b, c);
  assert.match(r.stdout, /1 -> 2: PASSES WITHOUT ASKING/);
  assert.match(r.stdout, /2 -> 3: CHROME ASKS/);
  assert.equal(r.status, 0);
  assert.equal(run(a, b, "--fail-on", "silent").status, 1);
  assert.equal(run(a, b, "--fail-on", "asks").status, 0);
  assert.equal(run(b, c, "--fail-on", "asks").status, 1);
  assert.equal(JSON.parse(run(a, b, "--json").stdout).updates[0].asks, false);
});

test("a mistake is one clear line and exit code 2", () => {
  for (const a of [["nothing.crx"], ["--fail-on", "maybe"], ["--what"], ["package.json"]]) {
    const r = run(...a);
    assert.equal(r.status, 2, a.join(" "));
    assert.match(r.stderr, /^unasked: .+\n$/);
  }
});

test("an extension's name cannot move the cursor", () => {
  const r = run(file("evil.json", { name: "\u001b[2JHi\u202e\r" }));
  assert.ok(r.stdout.startsWith("Hi 1\n"), JSON.stringify(r.stdout.slice(0, 20)));
});

test("reads installed extensions, with what Chrome wrote down as accepted", () => {
  const id = "a".repeat(32), built = "b".repeat(32), d = join(tmp, "Default");
  for (const [i, v, m] of [[id, "9_0", {}], [id, "10_0", { name: "Now", version: "10" }], [built, "1_0", {}]]) {
    mkdirSync(join(d, "Extensions", i, v), { recursive: true });
    writeFileSync(join(d, "Extensions", i, v, "manifest.json"), manifest(m));
  }
  writeFileSync(join(d, "Secure Preferences"), JSON.stringify({ extensions: { settings: { [id]: { location: 1, granted_permissions: { api: ["history"], explicit_host: ["<all_urls>"] } }, [built]: { location: 5 } } } }));
  const r = JSON.parse(run("--profile", d, "--json").stdout);
  assert.equal(r.length, 1);
  assert.equal(r[0].name, "Now");
  assert.ok(r[0].next.quiet.includes("cookies") && !r[0].next.loud.includes("history"));
  assert.match(run("--profile", d).stdout, /You accepted: Read and change your browsing history/);
});

test("the page names every font and script it needs, and nothing from outside", () => {
  const all = ["index.html", "app.js", "style.css"].map((f) => readFileSync(`site/${f}`, "utf8")).join("\n");
  assert.ok(!/(src|href|url\(|from|import)\s*[=(]?\s*["']?https?:\/\/(?!cagri-yalcin|github\.com)/.test(all));
  assert.ok(execFileSync(process.execPath, ["bin/unasked.mjs", "--help"], { encoding: "utf8" }).startsWith("unasked"));
});
