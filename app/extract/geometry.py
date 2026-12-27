"""Records the visible area and rotation of every page, as PDF.js reports them: crop box inside media box, unrotated points.

Usage: python extract/geometry.py <shared.json> <folder with the PDFs> <out.json>. No page is rendered. Prints counts only.
"""
import hashlib
import json
import sys
from pathlib import Path

import quiet  # noqa: F401  hides private numbers
from quiet import count
import pypdfium2 as pdfium

shared, folder, out = json.loads(Path(sys.argv[1]).read_text(encoding="utf8")), Path(sys.argv[2]), Path(sys.argv[3])
result, rotated, cropped = {}, [], []
for source in shared["sources"]:
    path = next((p for p in folder.rglob("*.pdf") if hashlib.sha256(p.read_bytes()).hexdigest() == source["sha256"]), None)
    if path is None:
        sys.exit(f"{source['id']}: no PDF with the recorded fingerprint")
    doc, pages = pdfium.PdfDocument(path), {}
    for i in range(len(doc)):
        page = doc[i]
        m, c = page.get_mediabox(), page.get_cropbox(fallback_ok=True)
        view = [max(m[0], c[0]), max(m[1], c[1]), min(m[2], c[2]), min(m[3], c[3])]
        pages[i + 1] = {"view": [round(v, 3) for v in view], "rotate": page.get_rotation() % 360}
        if pages[i + 1]["rotate"]:
            rotated.append((source["id"], i + 1))
        if list(m) != view:
            cropped.append((source["id"], i + 1))
        page.close()
    doc.close()
    result[source["id"]] = pages
out.write_text(json.dumps(result), encoding="utf8")
print("pages", count([p for s in result.values() for p in s]), "| rotated", count(rotated), "| cropped", count(cropped))
