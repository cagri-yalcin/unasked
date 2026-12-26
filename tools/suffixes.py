"""Build site/suffixes.js from the ICANN part of the Public Suffix List (publicsuffix.org, MPL 2.0)."""

import pathlib
import sys

text = pathlib.Path(sys.argv[1]).read_text("utf-8")
icann = text.split("===BEGIN ICANN DOMAINS===")[1].split("// ===END ICANN DOMAINS===")[0]
rules = []
for line in icann.splitlines():
    line = line.strip()
    if line and not line.startswith("//"):
        mark = line[0] if line[0] == "!" else ""
        rules.append(mark + ".".join(p if p == "*" else p.encode("idna").decode() for p in line.lstrip("!").split(".")))
version = next(x.split("VERSION: ")[1] for x in text.splitlines() if "VERSION: " in x)
out = pathlib.Path(__file__).parent.parent / "site" / "suffixes.js"
out.write_text(
    f"// Public Suffix List, ICANN section, {version}. https://publicsuffix.org, MPL 2.0.\n"
    f'export default "{" ".join(rules)}";\n',
    "utf-8",
)
print(len(rules), "rules", out.stat().st_size, "bytes")
