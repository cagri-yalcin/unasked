// What can an extension gain in an update without Chrome asking? This file decides.
// The page and the command line both use it, and bench/ checks it against a real Chromium.
import SUFFIXES from "./suffixes.js";

const suffixes = new Set(SUFFIXES.split(" "));

// ---------------------------------------------------------------- warnings

const HISTORY = ["tabs", "webNavigation", "processes", "declarativeNetRequestFeedback"];
// These carry access to every site, though no site is named in the manifest.
// webAuthenticationProxy only shows the text: Chrome does not count it as holding the sites.
const EVERY_SITE = ["debugger", "devtools_page", "pageCapture", "proxy", "tabCapture"];
const ALL = "all sites";
const ALL_TEXT = "Read and change all your data on all websites";

// [text, permissions that show it, permissions that make it disappear]
// The first rule that matches a text's permissions takes them, as in Chromium.
const RULES = [
  ["Access the page debugger backend", ["debugger"], []],
  ["Block content on any page", ["declarativeNetRequest"], [ALL]],
  ["Read the icons of the websites you visit", ["favicon"], [ALL, "history", ...HISTORY]],
  ["Read a list of your most frequently visited websites", ["topSites"], [ALL, "history", ...HISTORY]],
  ["Read and change your bookmarks", ["bookmarks"], []],
  ["Change and grant access to features such as geolocation, microphone, camera, cookies, etc., for all your websites and extensions, including this extension.", ["contentSettings"], []],
  ["Capture content of your screen", ["desktopCapture"], []],
  ["Manage your downloads", ["downloads"], []],
  ["Open downloaded files", ["downloads.open"], []],
  ["Detect your physical location", ["geolocation"], []],
  ["Read and change your browsing history on all your signed-in devices", ["history"], []],
  ["Know your email address", ["identity.email"], []],
  ["Manage your apps, extensions, and themes", ["management"], []],
  ["Communicate with cooperating native applications", ["nativeMessaging"], []],
  ["Display notifications", ["notifications"], []],
  ["Change your privacy-related settings", ["privacy"], []],
  ["Read and change entries in the reading list", ["readingList"], []],
  ["Identify and eject storage devices", ["system.storage"], []],
  ["View and manage your tab groups", ["tabGroups"], []],
  ["Run in the background when requested by a cooperating native application", ["transientBackground"], []],
  ["Read all text spoken using synthesized speech", ["ttsEngine"], []],
  ["Replace the page you see when opening a new tab", ["newtab page"], []],
];

/** The warnings for a set of permissions, without the ones that name sites. */
function apiWarnings(api, everySite) {
  const has = (p) => (p === ALL ? everySite : api.has(p));
  const out = new Set(RULES.filter(([, on, off]) => on.some(has) && !off.some(has)).map(([t]) => t));
  const pair = (a, b, both, onlyA, onlyB) => {
    if (has(a) && has(b)) out.add(both);
    else if (has(a)) out.add(onlyA);
    else if (has(b)) out.add(onlyB);
  };
  pair("accessibilityFeatures.read", "accessibilityFeatures.modify",
    "Read and change your accessibility settings", "Read your accessibility settings", "Change your accessibility settings");
  pair("clipboardRead", "clipboardWrite",
    "Read and modify data you copy and paste", "Read data you copy and paste", "Modify data you copy and paste");
  if (!has("history")) {
    if (everySite) return out; // said already
    if (has("tabs") && has("sessions")) out.add("Read your browsing history on all your signed-in devices");
    else if (HISTORY.some(has)) out.add("Read your browsing history");
  }
  return out;
}

// ---------------------------------------------------------------- sites

/** Length of the public ending of a host ("co.uk" in "a.co.uk"), or 0 if it has none we know. */
function ending(host) {
  const p = host.split(".");
  for (let i = 0; i < p.length; i++) {
    const rest = p.slice(i).join(".");
    if (suffixes.has("!" + rest)) return p.slice(i + 1).join(".").length;
    if (suffixes.has(rest) || (i + 1 < p.length && suffixes.has("*." + p.slice(i + 1).join(".")))) return rest.length;
  }
  return 0;
}

/** "xn--mnchen-3ya.de" as people write it (RFC 3492). */
function readable(host) {
  return host.split(".").map((label) => {
    if (!label.startsWith("xn--")) return label;
    const cut = label.lastIndexOf("-"), out = cut > 3 ? [...label.slice(4, cut)] : [];
    let n = 128, i = 0, bias = 72, at = cut > 3 ? cut + 1 : 4;
    while (at < label.length) {
      const start = i;
      for (let w = 1, k = 36; ; k += 36) {
        const c = label.charCodeAt(at++), digit = c < 58 ? c - 22 : c - 97;
        i += digit * w;
        const t = Math.min(26, Math.max(1, k - bias));
        if (digit < t || at > label.length) break;
        w *= 36 - t;
      }
      let d = start ? (i - start) >> 1 : Math.floor(i / 700), k = 0;
      d += Math.floor(d / (out.length + 1));
      for (; d > 455; k += 36) d = Math.floor(d / 35);
      bias = k + Math.floor((36 * d) / (d + 38));
      n += Math.floor(i / (out.length + 1));
      i %= out.length + 1;
      out.splice(i++, 0, String.fromCodePoint(n));
    }
    return out.join("");
  }).join(".");
}

/** Read one match pattern. Returns null for what Chrome ignores. */
export function site(pattern) {
  if (pattern === "<all_urls>") return { every: true, all: true };
  const m = /^(\*|https?|file|ftp|wss?):\/\/([^/]*)\/.*$/i.exec(pattern);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  if (scheme === "file") return { file: true, key: "", text: "file:///", name: "files on this computer" };
  let host = m[2].replace(/:(\d+|\*)$/, "");
  if (host === "*") return { every: true, all: true };
  const wild = host.startsWith("*.");
  if (wild) host = host.slice(2);
  if (!host || host.includes("*")) return null;
  let shown;
  try {
    host = new URL("http://" + host + "/").hostname.replace(/\.$/, "");
    shown = readable(host);
  } catch { return null; }
  const ip = /^[\d.]+$|^\[/.test(host);
  const end = ip ? 0 : ending(host);
  if (wild && end === host.length) return { all: true, wild, key: "*.", host, name: `all .${shown} sites` };
  // Chrome leaves the ending out when it compares: a.com and a.net are the same to it.
  const key = end && end < host.length ? host.slice(0, -end) : host;
  return { wild, key: (wild ? "*." : "") + key, bare: key, host, shown, text: `${scheme}://${wild ? "*." : ""}${shown}/`, name: wild ? `all ${shown} sites` : shown };
}

const covers = (have, want) => have.key === want.key
  || (have.wild && have.bare !== undefined && want.bare !== undefined
      && (want.bare === have.bare || want.bare.endsWith("." + have.bare)));

const rank = (h) => ["com", "net", "org"].indexOf(h.split(".").pop()) + 1 || 9;

function siteWarning(sites) {
  if (sites.some((s) => s.all)) return ALL_TEXT;
  const best = new Map();
  // Of names that count as the same site Chrome shows .com, .net, .org, or else the first pattern.
  for (const s of [...sites].sort((a, b) => (a.text < b.text ? -1 : 1))) {
    if (s.file) continue;
    const old = best.get(s.key);
    if (!old || rank(s.shown) < rank(old.shown)) best.set(s.key, s);
  }
  const names = [...best.values()].sort((a, b) => !!b.wild - !!a.wild || (a.shown < b.shown ? -1 : 1)).map((s) => s.name);
  if (!names.length) return null;
  if (names.length > 3) return "Read and change your data on a number of websites";
  const list = names.length < 3 ? names.join(" and ") : `${names[0]}, ${names[1]}, and ${names[2]}`;
  return `Read and change your data on ${list}`;
}

// ---------------------------------------------------------------- manifests

const list = (x) => (Array.isArray(x) ? x : []);
const isPattern = (x) => typeof x === "string" && (x === "<all_urls>" || x.includes("://"));

/** What a manifest holds from the moment it is installed. */
export function powers(manifest) {
  const plain = list(manifest.permissions).map((p) => (p && typeof p === "object" ? Object.keys(p)[0] : p)).filter((p) => typeof p === "string");
  const api = new Set(plain.filter((p) => !isPattern(p)));
  if (typeof manifest.devtools_page === "string") api.add("devtools_page");
  if (manifest.chrome_url_overrides?.newtab) api.add("newtab page");
  const hosts = new Set([...plain.filter(isPattern), ...list(manifest.host_permissions).filter((p) => typeof p === "string")]);
  const scripts = new Set(list(manifest.content_scripts).flatMap((c) => list(c?.matches)).filter((p) => typeof p === "string"));
  const optional = new Set([...list(manifest.optional_permissions), ...list(manifest.optional_host_permissions)].filter((p) => typeof p === "string"));
  return { api, hosts, scripts, optional };
}

const sitesOf = (p) => [...p.hosts, ...p.scripts].map(site).filter(Boolean);
const holdsAll = (p) => EVERY_SITE.some((x) => p.api.has(x));
const saysAll = (p) => holdsAll(p) || p.api.has("webAuthenticationProxy") || sitesOf(p).some((s) => s.all);

/** Every warning Chrome shows for these powers. */
export function warnings(p) {
  const sites = sitesOf(p);
  const all = saysAll(p);
  const out = apiWarnings(p.api, all);
  const w = all ? ALL_TEXT : siteWarning(sites);
  if (w) out.add(w);
  return out;
}

const union = (a, b) => ({
  api: new Set([...a.api, ...b.api]), hosts: new Set([...a.hosts, ...b.hosts]),
  scripts: new Set([...a.scripts, ...b.scripts]), optional: new Set(b.optional),
});

/** Does moving from what was accepted to what is wanted make Chrome stop and ask? */
export function asks(granted, wanted) {
  const have = sitesOf(granted), want = sitesOf(wanted);
  if (!(holdsAll(granted) || have.some((s) => s.every))) {
    if (holdsAll(wanted) || want.some((s) => s.every)) return true;
    if (want.some((w) => !have.some((h) => covers(h, w)))) return true;
  }
  const all = saysAll(granted), allNow = all || saysAll(wanted);
  if (allNow && !all) return true;
  const before = apiWarnings(granted.api, all);
  const total = apiWarnings(new Set([...granted.api, ...wanted.api]), allNow);
  return [...total].some((t) => !before.has(t));
}

const minus = (a, b) => [...a].filter((x) => !b.has(x));

/**
 * Walk through the versions of one extension, oldest first.
 * The first one is taken as accepted; so is every later one, once Chrome has asked.
 */
export function compare(manifests) {
  let granted = powers(manifests[0]);
  return manifests.slice(1).map((m, i) => {
    const old = powers(manifests[i]), now = powers(m);
    const ask = asks(granted, now), total = union(granted, now);
    const before = warnings(granted);
    const gained = [
      ...minus(now.api, old.api).map((name) => ({ kind: "permission", name, back: granted.api.has(name) })),
      ...minus(now.hosts, old.hosts).filter(site).map((name) => ({ kind: "site", name, back: granted.hosts.has(name) })),
      ...minus(now.scripts, old.scripts).filter(site).map((name) => ({ kind: "script", name, back: granted.scripts.has(name) })),
    ];
    const step = {
      from: String(manifests[i].version ?? "?"), to: String(m.version ?? "?"),
      asks: ask, gained,
      warnings: [...warnings(total)].filter((t) => !before.has(t)),
      lost: [...minus(old.api, now.api), ...minus(old.hosts, now.hosts), ...minus(old.scripts, now.scripts)],
      later: minus(now.optional, old.optional),
      unsure: m.chrome_settings_overrides && JSON.stringify(m.chrome_settings_overrides) !== JSON.stringify(manifests[i].chrome_settings_overrides),
    };
    granted = total;
    return step;
  });
}

// ---------------------------------------------------------------- what could come next

// Powers worth knowing about, and what they allow in plain words.
export const MEANING = {
  "<all_urls>": "Read and change everything on every site you open",
  browsingData: "Delete your history, cookies, cache and saved form data",
  cookies: "Read and change cookies, sign-in cookies included, on the sites it has",
  scripting: "Put code of its own into the pages of the sites it has",
  webRequest: "Watch what the browser sends to and gets from the sites it has",
  declarativeNetRequestWithHostAccess: "Block or redirect requests and change their headers on the sites it has",
  declarativeNetRequest: "Block requests on any page",
  proxy: "Send the browser's traffic through a server it chooses",
  webAuthenticationProxy: "Answer passkey and security key requests in the browser's place",
  webRequestAuthProvider: "Answer when a site or proxy asks for a user name and password",
  tabCapture: "Record picture and sound of a tab you use it on",
  pageCapture: "Save a complete copy of an open page",
  tabs: "See the address and title of every open tab",
  webNavigation: "See each page you go to, as you go",
  topSites: "See the sites you visit most",
  favicon: "Look up site icons, which shows where you have been",
  history: "Read and delete your browsing history",
  bookmarks: "Read and change your bookmarks",
  downloads: "Start downloads and see the ones you made",
  clipboardRead: "Read what you copied",
  clipboardWrite: "Replace what you copied",
  debugger: "Control a tab the way developer tools do",
  desktopCapture: "Capture your screen, after you pick what to share",
  management: "List your other extensions and switch them off",
  nativeMessaging: "Talk to a program installed on this computer",
  geolocation: "Know where you are",
  "identity.email": "Know the email address you use in Chrome",
  privacy: "Change privacy settings",
  contentSettings: "Give sites the camera, microphone, location and more",
  "newtab page": "Replace the new tab page",
  background: "Keep running after you close the last window",
  userScripts: "Run scripts it got after installation, once you allow that in its settings",
  sessions: "See and reopen tabs you closed lately",
  devtools_page: "Add panels to developer tools",
  notifications: "Show notifications",
  "system.storage": "See and eject storage devices",
  readingList: "Read and change your reading list",
  tabGroups: "See and change your tab groups",
  ttsEngine: "Hear all text that is read aloud",
  "accessibilityFeatures.read": "See your accessibility settings",
  "accessibilityFeatures.modify": "Change your accessibility settings",
  "downloads.open": "Open downloaded files",
  processes: "See the browser's processes",
  declarativeNetRequestFeedback: "See which requests its blocking rules matched",
  transientBackground: "Be started by a program on this computer",
  storage: "Keep its own settings", alarms: "Wake itself up on a timer", activeTab: "Use the open page after you click it",
  contextMenus: "Add entries to the right-click menu", unlimitedStorage: "Store more data", identity: "Start a sign-in window",
  offscreen: "Open a hidden page of its own", idle: "Notice when you are away", sidePanel: "Show a side panel",
};
const NEXT = ["<all_urls>", "browsingData", "cookies", "scripting", "webRequest", "declarativeNetRequestWithHostAccess", "proxy",
  "webAuthenticationProxy", "webRequestAuthProvider", "tabCapture", "pageCapture", "tabs", "webNavigation", "topSites", "history",
  "bookmarks", "downloads", "clipboardRead", "debugger", "desktopCapture", "management", "nativeMessaging", "geolocation",
  "identity.email", "privacy", "contentSettings"];
// These do nothing without a site to use them on.
const NEEDS_SITE = ["cookies", "scripting", "webRequest", "declarativeNetRequestWithHostAccess", "webRequestAuthProvider"];

/** Which powers the next version could add quietly, and which would make Chrome ask. */
export function next(granted) {
  const quiet = [], loud = [];
  const sites = sitesOf(granted), any = holdsAll(granted) || sites.length > 0;
  const every = holdsAll(granted) || sites.some((s) => s.every);
  for (const name of NEXT) {
    if (name === "<all_urls>" ? sites.some((s) => s.every) : granted.api.has(name)) continue;
    if (NEEDS_SITE.includes(name) && !any) continue;
    const more = name === "<all_urls>" ? { ...granted, hosts: new Set([...granted.hosts, name]) } : { ...granted, api: new Set([...granted.api, name]) };
    (asks(granted, more) ? loud : quiet).push(name);
  }
  const renamed = every ? [] : [...new Set(sites.filter((s) => s.bare !== undefined && s.bare !== s.host).map((s) => s.bare.replace(/\.$/, "")))];
  return { quiet, loud, renamed };
}

/** Powers it already holds that the warnings you saw do not name. */
export function unsaid(granted) {
  const shown = warnings(granted), any = holdsAll(granted) || sitesOf(granted).length > 0;
  return NEXT.filter((name) => {
    if (!granted.api.has(name) || (NEEDS_SITE.includes(name) && !any)) return false;
    const own = [...apiWarnings(new Set([name]), false)];
    if (own.length && own.every((t) => shown.has(t))) return false;
    const without = warnings({ ...granted, api: new Set([...granted.api].filter((x) => x !== name)) });
    return [...shown].every((t) => t === ALL_TEXT || without.has(t));
  });
}

/** Everything accepted over a list of versions. */
export const accepted = (manifests) => manifests.map(powers).reduce(union);
