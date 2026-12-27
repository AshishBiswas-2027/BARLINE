"""Builds a private, offline page where a person types what the drawing says. The reader's values are never shown.

Usage: reference_form.py <drawing.pdf> <out.html> <sheet.json> [...] [also=<mark>]
Every schedule row and three beams per sheet are included: the most doubtful, the most confidently read and one between.
The saved JSON is the "confirmed" reference file for benchmark.py. Keep both files private.
"""
import base64
import collections
import html
import io
import json
import sys

import pypdfium2 as pdfium

from strokes import PageMap, bounds

ASK = {
    "footings": [("size", "Footing size B x L (mm), not the excavation size"), ("depth", "Footing depth (mm)"),
                 ("steelParallelB", "Steel parallel to B"), ("steelParallelL", "Steel parallel to L")],
    "columns": [("bars", "Main bars, ground floor"), ("rings", "Rings, both lines as one"), ("ringSets", "Sets and links, e.g. 1+1")],
    "beams": [("topThrough", "Top bars along the whole beam"), ("topExtra", "Extra top bars, left to right, commas between"),
              ("bottomExtra", "Extra bottom bars, left to right, commas between"), ("bottomThrough", "Bottom bars along the whole beam"),
              ("stirrups", "Stirrups")],
}
LISTS = {"topExtra", "bottomExtra"}
MARGIN = {"footings": (45, 10, 25, 10), "columns": (110, 25, 25, 25), "beams": (70, 25, 70, 22)}  # left, top, right, bottom in points

PAGE = """<!doctype html><meta charset="utf-8"><title>Private reference readings</title>
<style>body{font:16px/1.5 system-ui;max-width:1150px;margin:24px auto;padding:0 16px;color:#1b2733}section{border-top:1px solid #cdd5dd;padding:18px 0}
img{max-width:100%;border:1px solid #cdd5dd;background:#fff}label{display:flex;gap:12px;margin:6px 0;align-items:center}label span{flex:0 0 380px}
input{flex:1;font:16px ui-monospace,monospace;padding:6px 8px}header{position:sticky;top:0;background:#fff;padding:10px 0;display:flex;gap:16px;align-items:center}
button{font:inherit;padding:8px 16px}</style>
<h1>What does the drawing say?</h1>
<p>Type each value exactly as drawn, without using an AI tool. Type <b>none</b> if the drawing shows nothing there and <b>?</b> if you cannot read it.
Leave a box empty to skip it. If a picture does not show the named member, type <b>?</b> in every box. Your entries stay on this computer.</p>
<header><button id="save">Save readings</button><span id="count" role="status"></span></header>
__BODY__
<script>
const KEY = 'reference-readings', inputs = [...document.querySelectorAll('input')]
let old = {}
try { old = JSON.parse(localStorage.getItem(KEY)) || {} } catch {}
const show = () => count.textContent = inputs.filter(i => i.value.trim()).length + ' of ' + inputs.length + ' filled'
for (const i of inputs) {
  i.value = old[i.name] || ''
  i.oninput = () => { old[i.name] = i.value; try { localStorage.setItem(KEY, JSON.stringify(old)) } catch {} show() }
}
show()
save.onclick = () => {
  const out = { status: 'confirmed', by: 'Ashish, typed from the drawing', fields: {}, members: {}, unreadable: [] }
  for (const i of inputs) {
    const v = i.value.trim()
    if (!v) continue
    if (v === '?') out.unreadable.push(i.name)
    else if (i.dataset.kind === 'count') out.members[i.name] = Number(v)
    else if (i.dataset.kind === 'list') out.fields[i.name] = /^none$/i.test(v) ? [] : v.split(',').map(x => x.trim()).filter(Boolean)
    else out.fields[i.name] = /^none$/i.test(v) ? null : v
  }
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }))
  a.download = 'reference_confirmed.json'
  a.click()
}
</script>
"""


def choose(kind, owners, also=()):
    if kind != "beams":
        return list(owners)
    doubt = lambda o: sum(f["status"] != "extracted" for f in owners[o]) / len(owners[o])
    order = sorted((o for o in owners if len(owners[o]) > 4), key=lambda o: (doubt(o), -len(owners[o])))
    picked = [order[0], order[len(order) // 2], order[-1]] if len(order) >= 3 else order
    return picked + [o for o in owners if o in also and o not in picked]


def main():
    pdf, target, *rest = sys.argv[1:]
    also = {"type:" + a[5:] for a in rest if a.startswith("also=")}
    paths = [a for a in rest if not a.startswith("also=")]
    doc, body, pictures = pdfium.PdfDocument(pdf), [], 0
    sheets = []
    for path in paths:
        with open(path, encoding="utf-8") as f:
            sheets.append(json.load(f))
    sheets.sort(key=lambda s: s["run"]["kind"] != "beams")  # beams have no other reference yet, so they come first
    for sheet in sheets:
        kind, number = sheet["run"]["kind"], sheet["run"]["page"]
        page = doc[number - 1]
        page_map = PageMap(page)
        owners = collections.defaultdict(list)
        for f in sheet["fields"]:
            owners[f["owner"]].append(f)
        for owner in choose(kind, owners, also):
            rects = [b["rect"] for f in owners[owner] for b in f["evidence"]]
            if not rects:
                continue
            corners = [page_map.display(r[i], r[j]) for r in rects for i, j in ((0, 1), (2, 3))]
            x0, y0, x1, y1 = bounds([(x, y, x, y) for x, y in corners])
            left, top, right, bottom = MARGIN[kind]
            if kind == "beams":
                y0 = min(y0, y1 - 175)  # the whole detail above the title, so a missed callout is visible too
            x0, y0, x1, y1 = max(0, x0 - left), max(0, y0 - top), min(page_map.width, x1 + right), min(page_map.height, y1 + bottom)
            image = page.render(scale=min(2.5, 1800 / (x1 - x0)), crop=(x0, page_map.height - y1, page_map.width - x1, y0)).to_pil().convert("L")
            data = io.BytesIO()
            image.save(data, "PNG", optimize=True)
            image.close()
            pictures += 1
            name = html.escape(owner.removeprefix("type:"))
            rows = "".join(
                f'<label><span>{html.escape(text)}</span><input name="{html.escape(owner)}.{field}" data-kind="{"list" if field in LISTS else "one"}" autocomplete="off"></label>'
                for field, text in ASK[kind]
            )
            body.append(f'<section><h2>{name} <small>({kind}, PDF page {number})</small></h2><img alt="Drawing region for {name}" '
                        f'src="data:image/png;base64,{base64.b64encode(data.getvalue()).decode()}">{rows}</section>')
        if sheet["members"]:
            rows = "".join(
                f'<label><span>{html.escape(t["id"].removeprefix("type:"))}</span><input name="{html.escape(t["id"])}" data-kind="count" inputmode="numeric" autocomplete="off"></label>'
                for t in sheet["types"]
            )
            body.append(f"<section><h2>How many of each on the plan? (PDF page {number})</h2><p>Open the drawing itself and count.</p>{rows}</section>")
        page.close()
    with open(target, "w", encoding="utf-8") as f:
        f.write(PAGE.replace("__BODY__", "\n".join(body)))
    print("pictures", pictures, "inputs", sum(s.count("<input") for s in body))


if __name__ == "__main__":
    main()
