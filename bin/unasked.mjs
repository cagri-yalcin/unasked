#!/usr/bin/env node
import { readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs, stripVTControlCharacters } from "node:util";
import { accepted, compare, MEANING, next, powers, unsaid, warnings } from "../site/unasked.js";
import { named, NotAnExtension, open, parse } from "../site/package.js";

const HELP = `unasked                        what your installed extensions could gain without asking
unasked ext.crx                the same for one extension
unasked old.crx new.crx ...    what each update gained, and whether Chrome asks

An extension is a .crx, a .zip, a manifest.json or an unpacked folder. Oldest version first.

  --profile DIR      look for installed extensions in this browser profile folder
  --fail-on WHAT     exit with 1 if an update "asks" or is "silent" (silent: gained something quietly)
  --json             print the result as JSON
  --help             show this`;

// A name comes from the extension, so it must not be able to move the cursor or colour the screen.
const clean = (t) => stripVTControlCharacters(String(t)).replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200);
const means = (n) => MEANING[n] ?? "";

async function load(path) {
  if ((await stat(path)).isDirectory()) {
    const manifest = parse(await readFile(join(path, "manifest.json"), "utf8"));
    return { manifest, name: await named(manifest, (p) => readFile(join(path, p), "utf8").catch(() => null)) };
  }
  return open(new Uint8Array(await readFile(path)));
}

// ------------------------------------------------------------ installed extensions

function browsers() {
  const h = homedir(), local = process.env.LOCALAPPDATA ?? join(h, "AppData", "Local");
  const at = {
    win32: [["Chrome", local, "Google/Chrome/User Data"], ["Edge", local, "Microsoft/Edge/User Data"], ["Brave", local, "BraveSoftware/Brave-Browser/User Data"], ["Vivaldi", local, "Vivaldi/User Data"], ["Chromium", local, "Chromium/User Data"]],
    darwin: ["Google/Chrome", "Microsoft Edge", "BraveSoftware/Brave-Browser", "Vivaldi", "Chromium"].map((d) => [d.split(/[/ ]/).pop().replace("Brave-Browser", "Brave"), join(h, "Library/Application Support"), d]),
  }[process.platform] ?? [["Chrome", "google-chrome"], ["Edge", "microsoft-edge"], ["Brave", "BraveSoftware/Brave-Browser"], ["Vivaldi", "vivaldi"], ["Chromium", "chromium"]].map(([n, d]) => [n, join(h, ".config"), d]);
  return at.map(([name, base, dir]) => ({ name, dir: join(base, dir) }));
}

const json = async (f) => { try { return JSON.parse(await readFile(f, "utf8")); } catch { return {}; } };
const list = (d) => readdir(d).catch(() => []);
const RENAMED = { devtools: "devtools_page", newTabPageOverride: "newtab page" };

/** What Chrome wrote down as accepted. It can be more than today's manifest asks for. */
function recorded(g = {}) {
  const names = [...(g.api ?? []), ...(g.manifest_permissions ?? [])].map((x) => (typeof x === "string" ? x : Object.keys(x ?? {})[0])).filter(Boolean);
  return { api: new Set(names.map((n) => RENAMED[n] ?? n)), hosts: new Set(g.explicit_host ?? []), scripts: new Set(g.scriptable_host ?? []), optional: new Set() };
}

async function inProfile(dir, browser) {
  const settings = {};
  for (const f of ["Preferences", "Secure Preferences"]) Object.assign(settings, (await json(join(dir, f))).extensions?.settings);
  const out = [];
  for (const id of await list(join(dir, "Extensions"))) {
    if (!/^[a-p]{32}$/.test(id)) continue;
    const s = settings[id] ?? {};
    if (s.location === 5 || s.location === 10) continue; // part of the browser
    const versions = (await list(join(dir, "Extensions", id))).filter((v) => /^\d/.test(v))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    const now = versions.find((v) => String(s.path ?? "").replaceAll("\\", "/").endsWith(`${id}/${v}`)) ?? versions.at(-1);
    if (!now) continue;
    try {
      const { manifest, name } = await load(join(dir, "Extensions", id, now));
      if (manifest.theme || manifest.app) continue;
      const p = powers(manifest), g = recorded(s.granted_permissions);
      const granted = { ...p, api: new Set([...p.api, ...g.api]), hosts: new Set([...p.hosts, ...g.hosts]), scripts: new Set([...p.scripts, ...g.scripts]) };
      out.push({ browser, profile: basename(dir), id, name, version: manifest.version, warnings: [...warnings(granted)], unsaid: unsaid(granted), next: next(granted) });
    } catch (e) { out.push({ browser, profile: basename(dir), id, name: id, error: e.message }); }
  }
  return out;
}

async function installed(profile) {
  if (profile) return inProfile(profile, "");
  const out = [];
  for (const b of browsers()) for (const p of await list(b.dir)) if (/^(Default|Profile \d+)$/.test(p)) out.push(...await inProfile(join(b.dir, p), b.name));
  return out;
}

// ------------------------------------------------------------ words

const wrap = (names) => names.map((n) => `    ${n === "<all_urls>" ? "every site" : n}`.padEnd(42) + means(n));

function future(n, held) {
  const out = held.length ? ["  It already has these, and no warning named them:", ...wrap(held)] : [];
  if (n.quiet.length) out.push("  The next update could add these, and Chrome would not ask:", ...wrap(n.quiet));
  if (n.renamed.length) out.push(`  It could also move to the same name under another ending: ${n.renamed.map((r) => `${clean(r)}.net`).join(", ")}, and so on.`);
  if (n.loud.length) out.push(`  Chrome would ask first for: ${n.loud.map((x) => (x === "<all_urls>" ? "every site" : x)).join(", ")}`);
  return out;
}

function say(step) {
  const out = [`${clean(step.from)} -> ${clean(step.to)}: ${step.asks ? "CHROME ASKS. The extension is off until the user accepts." : step.gained.length ? "PASSES WITHOUT ASKING" : "nothing gained"}`];
  for (const w of step.warnings) if (step.asks) out.push(`  shows   ${clean(w)}`);
  for (const g of step.gained) {
    const what = g.kind === "script" ? "Runs its code on these pages" : g.kind === "site" ? "Access to this site" : means(g.name);
    out.push(`  gained  ${clean(g.name)}`.padEnd(46) + what + (g.back ? " (accepted before, so never asked again)" : ""));
  }
  if (step.later.length) out.push(`  may ask later  ${step.later.map(clean).join(", ")}`);
  if (step.unsure) out.push("  not judged  chrome_settings_overrides (home page, search engine): Chrome only applies it on Windows and macOS");
  return out;
}

// ------------------------------------------------------------ main

async function main() {
  const { values: o, positionals: files } = parseArgs({ allowPositionals: true, options: {
    json: { type: "boolean" }, help: { type: "boolean", short: "h" }, profile: { type: "string" }, "fail-on": { type: "string" } } });
  if (o.help) return void console.log(HELP);
  const fail = o["fail-on"];
  if (fail !== undefined && !["asks", "silent"].includes(fail)) throw new TypeError('--fail-on takes "asks" or "silent"');
  if (fail && files.length < 2) throw new TypeError("--fail-on needs two versions to compare");

  if (!files.length) {
    const all = await installed(o.profile);
    if (o.json) return void console.log(JSON.stringify(all, null, 2));
    if (!all.length) return void console.log("No installed extensions found. Give a profile folder with --profile, or a .crx file.");
    all.sort((a, b) => (b.next?.quiet.length ?? 0) - (a.next?.quiet.length ?? 0) || a.name.localeCompare(b.name));
    for (const e of all) {
      console.log(`${clean(e.name)} ${clean(e.version ?? "")}  ${[e.browser, e.profile].filter(Boolean).join(", ")}  ${e.id}`);
      if (e.error) { console.log(`  could not be read: ${clean(e.error)}\n`); continue; }
      console.log(`  You accepted: ${e.warnings.length ? e.warnings.join("; ") : "nothing, Chrome shows no warning for it"}`);
      console.log(future(e.next, e.unsaid).join("\n") + "\n");
    }
    console.log("This is what they could do, not what they do. The store still reviews updates.");
    return;
  }

  const found = [];
  for (const f of files) {
    try { found.push(await load(f)); } catch (e) {
      const why = e instanceof NotAnExtension ? e.message : e.code === "ENOENT" ? "there is no such file" : e.message;
      throw new TypeError(`${f}: ${why}`, { cause: e });
    }
  }
  const manifests = found.map((x) => x.manifest), granted = accepted(manifests);
  const result = { name: found.at(-1).name, version: manifests.at(-1).version, updates: compare(manifests), warnings: [...warnings(granted)], unsaid: unsaid(granted), next: next(granted) };
  if (o.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.log(`${clean(result.name)} ${clean(result.version)}\n`);
    for (const s of result.updates) console.log(say(s).join("\n") + "\n");
    if (files.length === 1) console.log(`  Chrome shows: ${result.warnings.length ? result.warnings.join("; ") : "no warning"}`);
    console.log(future(result.next, result.unsaid).join("\n"));
  }
  if (result.updates.some((s) => (fail === "asks" ? s.asks : fail === "silent" && !s.asks && s.gained.length))) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`unasked: ${clean(e.message)}`);
  process.exitCode = 2;
});
