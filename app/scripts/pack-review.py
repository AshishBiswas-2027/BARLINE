"""Puts one validated project into one private HTML file that opens without a server and without a connection.

Usage, from app/: ../.venv/Scripts/python.exe scripts/pack-review.py <project.json> <release label> <out.html>
Run scripts/build-private.mjs first. The output goes only to output/private-release/ and an existing file is never replaced.
The file holds the project in plain encoding: it is private. It holds no PDF. From the supplied kit (prompts/P011H2_kit/pack-review.py).
"""
import base64
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BUILD, RELEASE = ROOT / "output" / "private-build", ROOT / "output" / "private-release"
if len(sys.argv) != 4:
    sys.exit(__doc__)
source, label, dest = Path(sys.argv[1]).resolve(), sys.argv[2], Path(sys.argv[3]).resolve()
if dest.suffix != ".html" or dest.parent != RELEASE:
    sys.exit("The review file may only be written to output/private-release/.")
if dest.exists():
    sys.exit("This file exists already. Give the new release a new name.")
if not re.fullmatch(r"[\w .-]{1,40}", label):
    sys.exit("The release label may hold letters, digits, spaces, dots and dashes.")

raw = source.read_bytes()
if len(raw) > 48 * 1024**2:
    sys.exit("The project is larger than the reader accepts.")
project = json.loads(raw.decode("utf-8-sig"))
if not isinstance(project, dict) or project.get("version") != 1 or not all(project.get(k) for k in ("sources", "members", "groups", "fields")):
    sys.exit("This is not a project file.")
if any(k in project for k in ("revisions", "approvals", "files", "bytes")):
    sys.exit("Only a project may be packed, without a review history or drawings.")
pack = json.dumps({"kind": "barline-review", "version": 1, "release": label, "project": project}, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
css = (BUILD / "app.css").read_text(encoding="utf-8")
if "</style" in css.lower() or "@import" in css.lower() or not css.strip():
    sys.exit("The stylesheet must stand on its own.")
b64 = lambda data: base64.b64encode(data).decode("ascii") if data else sys.exit("An input is empty.")

POLICY = "default-src 'none'; script-src blob: 'unsafe-inline'; worker-src blob:; connect-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"
html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="{POLICY}">
<title>Barline private review</title><style>{css}</style></head><body>
<div id="root"><p class="loading">Opening the review. If nothing happens, open the hosted Barline page and choose this file there together with both drawings.</p></div>
<script id="barline-snapshot-v1" type="application/octet-stream">{b64(pack)}</script>
<script id="bl-worker" type="application/octet-stream">{b64((BUILD / "worker.js").read_bytes())}</script>
<script id="bl-client" type="application/octet-stream">{b64((BUILD / "app.js").read_bytes())}</script>
<script>
function blURL(id) {{
  const tag = document.getElementById(id), bytes = Uint8Array.from(atob(tag.textContent), (c) => c.charCodeAt(0))
  tag.remove()
  return URL.createObjectURL(new Blob([bytes], {{ type: 'text/javascript' }}))
}}
window.barlineWorkerURL = blURL('bl-worker')
import(blURL('bl-client')).catch(() => {{ document.querySelector('#root p').textContent = 'The review could not start in this browser. Open the hosted Barline page and choose this file there together with both drawings.' }})
</script></body></html>"""
if len(html.encode("utf-8")) > 80 * 1024**2:
    sys.exit("The review file is too large.")
RELEASE.mkdir(parents=True, exist_ok=True)
with dest.open("x", encoding="utf-8", newline="\n") as f:
    f.write(html)
print("private review file written; not yet tested")
