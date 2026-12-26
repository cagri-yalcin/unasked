import { accepted, compare, MEANING, next, unsaid, warnings } from "./unasked.js";
import { open } from "./package.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "", kind = "") => {
  const e = document.createElement(tag);
  e.textContent = text;
  if (kind) e.className = kind;
  return e;
};

// Made up for this page. None of them is a real extension.
const EXAMPLES = {
  every: [{ name: "Example reader", version: "1.0", host_permissions: ["<all_urls>"], permissions: ["storage"] }],
  one: [{ name: "Example for one site", version: "1.0", host_permissions: ["https://example.com/*"], permissions: ["storage"] }],
  tabs: [{ name: "Example tab list", version: "1.0", permissions: ["tabs", "storage"] }],
  update: [
    { name: "Example reader", version: "1.0", host_permissions: ["<all_urls>"], permissions: ["storage"] },
    { name: "Example reader", version: "1.1", host_permissions: ["<all_urls>"], permissions: ["storage", "cookies", "scripting", "proxy"] },
    { name: "Example reader", version: "1.2", host_permissions: ["<all_urls>"], permissions: ["storage", "cookies", "scripting", "proxy", "history"] },
  ],
};

const called = (n) => (n === "<all_urls>" ? "every site" : n);
const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

function power(name) {
  const li = make("li"), b = make("b");
  b.append(make("span", called(name)));
  li.append(b, make("span", MEANING[name]));
  return li;
}

function step(s) {
  const li = make("li", "", "step"), body = make("div");
  li.append(make("b", `${s.from} to ${s.to}`), body);
  const way = make("p", "", `way${s.asks ? " asks" : ""}`);
  if (s.asks) way.textContent = "Chrome asks";
  else if (s.gained.length) way.append(make("mark", "Passes without asking"));
  else way.textContent = "Nothing gained";
  body.append(way);
  if (s.asks && s.warnings.length) body.append(make("p", `New warning: ${s.warnings.join("; ")}`));
  if (s.gained.length) {
    const dl = make("dl");
    for (const g of s.gained) {
      const what = g.kind === "script" ? "Runs its code on these pages" : g.kind === "site" ? "Access to this site" : MEANING[g.name] ?? "Added";
      dl.append(make("dt", g.name), make("dd", what + (g.back ? ". Accepted before, so it is not asked again" : "")));
    }
    body.append(dl);
  }
  if (s.later.length) body.append(make("p", `May ask for these later, while you use it: ${s.later.join(", ")}`));
  if (s.unsure) body.append(make("p", "Not judged here: a change of home page or search engine, which Chrome applies on Windows and macOS only."));
  return li;
}

function show(found) {
  const manifests = found.map((f) => f.manifest), last = found.at(-1);
  const granted = accepted(manifests), steps = compare(manifests), n = next(granted), all = [...warnings(granted)];
  $("steps").replaceChildren(...steps.map(step));
  $("steps").hidden = !steps.length;
  $("desk").hidden = false;
  $("slip-title").textContent = `${last.name} ${last.manifest.version ?? ""}`;
  $("agreed").replaceChildren(...(all.length ? all : ["Nothing. Chrome shows no warning for it."]).map((t) => make("li", t)));
  $("when").textContent = steps.some((s) => s.asks) ? "Accepted when it was installed, and when Chrome asked" : "Accepted when it was installed";
  const held = unsaid(granted);
  $("held").hidden = !held.length;
  $("held-list").replaceChildren(...held.map(power));
  $("quiet").replaceChildren(...n.quiet.map(power));
  $("renamed").textContent = n.renamed.length
    ? `It can also move to the same name under another ending, whoever owns it: ${n.renamed.slice(0, 3).map((r) => `${r}.net`).join(", ")} and the like.` : "";
  $("loud").replaceChildren(...n.loud.map((name) => make("li", MEANING[name])));
  document.querySelector(".stop").hidden = !n.loud.length;
  const quietly = steps.filter((s) => !s.asks && s.gained.length).length;
  $("answer").className = "";
  $("answer").textContent = steps.length
    ? `${quietly} of ${plural(steps.length, "update")} gained something without asking.`
    : `The next update could add ${plural(n.quiet.length, "power")} without a question.`;
}

function wrong(text) {
  $("answer").className = "wrong";
  $("answer").textContent = text;
  $("steps").hidden = $("desk").hidden = true;
}

const press = (name) => {
  for (const b of document.querySelectorAll("[data-example]")) b.setAttribute("aria-pressed", String(b.dataset.example === name));
};

const age = (a, b) => String(a.manifest.version).localeCompare(String(b.manifest.version), "en", { numeric: true });

async function take(files) {
  if (!files.length) return;
  press("");
  const found = [];
  for (const f of files) {
    try {
      if (f.size > 500 << 20) throw new Error("it is too large");
      found.push(await open(new Uint8Array(await f.arrayBuffer())));
    } catch (e) { return wrong(`${f.name} could not be read: ${e.message}.`); }
  }
  show(found.sort(age));
}

for (const b of document.querySelectorAll("[data-example]")) {
  b.addEventListener("click", () => {
    press(b.dataset.example);
    show(EXAMPLES[b.dataset.example].map((m) => ({ name: m.name, manifest: { manifest_version: 3, ...m } })));
  });
}
$("files").addEventListener("change", async (e) => { await take([...e.target.files]); e.target.value = ""; });
addEventListener("dragover", (e) => { e.preventDefault(); $("give").classList.add("over"); });
addEventListener("dragleave", (e) => { if (!e.relatedTarget) $("give").classList.remove("over"); });
addEventListener("drop", (e) => { e.preventDefault(); $("give").classList.remove("over"); take([...e.dataTransfer.files]); });

const asked = new URLSearchParams(location.hash.slice(1)).get("example");
document.querySelector(`[data-example="${asked in EXAMPLES ? asked : "every"}"]`).click();
