// Read the manifest out of a .crx, a .zip or a manifest.json. Works in a browser and in Node.

const LIMIT = 4 << 20; // no manifest or language file is near this
export class NotAnExtension extends Error {}

async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Uint8Array(await new Blob(parts).arrayBuffer());
    if ((size += value.length) > LIMIT) { await reader.cancel(); throw new NotAnExtension("a file in it is too large to be a manifest"); }
    parts.push(value);
  }
}

/** Names and places of the files in a zip, which may have a CRX header before it. */
function contents(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new NotAnExtension("it is not a .crx, .zip or manifest.json");
  const size = v.getUint32(end + 12, true), start = end - size - v.getUint32(end + 16, true);
  const files = new Map();
  for (let p = end - size, n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new NotAnExtension("the package is damaged");
    const name = v.getUint16(p + 28, true);
    files.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + name)),
      { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: start + v.getUint32(p + 42, true) });
    p += 46 + name + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (path) => {
    const f = files.get(path);
    if (!f) return null;
    if (f.size > LIMIT) throw new NotAnExtension("a file in it is too large to be a manifest");
    const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true);
    const data = b.subarray(from, from + f.size);
    return new TextDecoder().decode(f.method ? await inflate(data) : data);
  };
}

/** JSON as Chrome takes it: a byte order mark and // comments are fine. */
export function parse(text) {
  const plain = text.replace(/^\uFEFF/, "").replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === '"' ? m : ""));
  let m;
  try { m = JSON.parse(plain); } catch (e) { throw new NotAnExtension(`its manifest is not valid JSON (${e.message})`); }
  if (!m || typeof m !== "object" || !("manifest_version" in m)) throw new NotAnExtension("it has no manifest_version, so it is not an extension's manifest");
  return m;
}

/** The name people see: "__MSG_name__" stands for a line in _locales. */
export async function named(manifest, read) {
  const key = /^__MSG_(.+)__$/.exec(manifest.name ?? "")?.[1]?.toLowerCase();
  if (!key) return String(manifest.name ?? "Unnamed");
  for (const lang of ["en", "en_US", manifest.default_locale]) {
    try {
      const t = lang && (await read(`_locales/${lang}/messages.json`));
      const hit = t && Object.entries(JSON.parse(t.replace(/^\uFEFF/, ""))).find(([k]) => k.toLowerCase() === key);
      if (hit) return String(hit[1].message);
    } catch { /* a broken language file only costs the name */ }
  }
  return "Unnamed";
}

export async function open(bytes) {
  const first = new TextDecoder().decode(bytes.subarray(0, 64)).replace(/^\uFEFF/, "").trimStart();
  if (/^[{/]/.test(first)) {
    const manifest = parse(new TextDecoder().decode(bytes));
    return { manifest, name: await named(manifest, async () => null) };
  }
  let text, read;
  try {
    read = contents(bytes);
    text = await read("manifest.json");
  } catch (e) { throw e instanceof NotAnExtension ? e : new NotAnExtension("the package is damaged"); }
  if (text === null) throw new NotAnExtension("there is no manifest.json at the top of the package");
  const manifest = parse(text);
  return { manifest, name: await named(manifest, read) };
}
