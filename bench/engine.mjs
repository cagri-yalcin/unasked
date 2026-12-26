// Read JSON from stdin, answer with this tool's own opinion. Used by bench/agree.py.
import { asks, powers, warnings, compare } from "../site/unasked.js";
let t = ""; for await (const c of process.stdin) t += c;
const { pairs = [], single = [] } = JSON.parse(t);
console.log(JSON.stringify({
  pairs: pairs.map((h) => compare(h).map((s) => (s.asks ? "asks" : "silent"))),
  single: single.map((m) => [...warnings(powers(m))].sort()),
}));
