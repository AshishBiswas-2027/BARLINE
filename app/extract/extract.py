"""Extracts one sheet into private records (types, members, fields). Prints counts only.

Usage: extract.py footings|columns|beams|grid <drawing.pdf> <page> <source-id> <alphabet.json> <out.json>
Checks inside the drawing can only move a field to review; they never change a value.
"""
import collections
import json
import re
import sys
import time

import pypdfium2 as pdfium

from reader import VERSION, Alphabet, PageReader, centre
from rules import fold
from strokes import PageMap, bounds, peak_mb

UNIT = {"depth": "mm", "dimension": "mm"}


class Output:
    def __init__(self, source, page):
        self.source, self.page = source, page
        self.types, self.members, self.fields = [], [], []

    def box(self, rect, role="value"):
        return {"source": self.source, "page": self.page, "rect": rect, "role": role}

    def field(self, owner, name, found, checks=(), blocking=True, gap="not found by the reader"):
        """found: phrases that make up one annotation; an empty list records an explicit unknown."""
        found = [p for p in found if p]
        record = {"id": f"{owner}.{name}", "owner": owner, "name": name, "unit": "text", "blocking": blocking}
        if not found:
            record.update(value=None, evidence=[], evidenceGap=gap, readings=[], failedChecks=[], issue="missing", status="needs-review")
        else:
            value = found[0]["value"] if len(found) == 1 else "+".join(str(p["value"]) for p in found)
            failed = [c for p in found for c in p["failed"]] + list(checks)
            if not all(p["certain"] for p in found):
                failed.append("character not certain")
            record.update(
                unit=UNIT.get(found[0]["kind"], "text"),
                value=value,
                evidence=[self.box(p["rect"]) for p in found],
                readings=[{"method": "vector", "version": VERSION, "raw": " ".join(p["text"] for p in found), "value": value}],
                failedChecks=failed,
                status="needs-review" if failed else "extracted",
            )
            if failed:
                record["issue"] = issue_of(failed)
        self.fields.append(record)
        return record


def issue_of(failed):
    """One reading that fails a comparison is not a conflict: a conflict needs a second value (ISS-056)."""
    if "character not certain" in failed:
        return "unreadable"
    return "dimension-not-matched" if any("not matched" in c for c in failed) else "uncorroborated"


def native_words(page, pattern):
    """Matches in the PDF's own text layer, with display centres and PDF boxes."""
    text, page_map = page.get_textpage(), PageMap(page)
    content = "".join(text.get_text_range(i, 1) or " " for i in range(text.count_chars()))
    out = []
    for m in re.finditer(pattern, content):
        boxes = [text.get_charbox(i) for i in range(m.start(), m.end()) if not content[i].isspace()]
        x0, y0, x1, y1 = bounds(boxes)
        out.append({"match": m, "at": page_map.display((x0 + x1) / 2, (y0 + y1) / 2), "rect": [round(v, 1) for v in (x0 - 1, y0 - 1, x1 + 1, y1 + 1)]})
    return out


def merge_lines(items):
    """Joins '+n-d TOR' continuation lines to the callout directly above."""
    items = sorted(items, key=lambda p: p["box"][1])
    out = []
    for p in items:
        above = next(
            (g for g in reversed(out) if 5 < p["box"][1] - g[-1]["box"][1] < 14 and p["box"][0] < g[-1]["box"][2] and p["box"][2] > g[-1]["box"][0]),
            None,
        )
        if above and p["text"].startswith("+"):
            above.append(p)
        else:
            out.append([p])
    return out


def footings(page, reader, out):
    labels = native_words(page, r"F(\d{1,2})\s*/\s*C(\d{1,2})(?!\d)")
    seen = collections.Counter()
    for word in labels:
        mark = f"F{word['match'][1]}"
        seen[mark] += 1
        x, y = word["at"]
        out.members.append(
            {"id": f"{mark}#{seen[mark]}", "kind": "footing", "typeId": f"type:{mark}", "place": f"plan {x:.0f},{y:.0f}; column C{word['match'][2]}",
             "inScope": True, "evidence": [out.box(word["rect"])]}
        )
    # Every column on the plan, also those on a raft, lift or combined footing; only the bare label shows them.
    count = collections.Counter()
    for word in native_words(page, r"C(\d{1,2})(?!\d)"):
        x, y = word["at"]
        on = next((w["match"][0] for w in labels if abs(w["at"][0] - x) < 25 and abs(w["at"][1] - y) < 8), None)
        mark = f"C{word['match'][1]}"
        count[mark] += 1
        out.members.append({"id": f"{mark}#{count[mark]}", "kind": "column", "typeId": f"type:{mark}", "place": f"plan {x:.0f},{y:.0f}; {'footing ' + on.split('/')[0].strip() if on else 'not on an isolated footing'}",
                            "inScope": True, "evidence": [out.box(word["rect"])]})
    written, rows, dimensions = {}, 0, reader.of("dimension") + reader.of("dimension", turned=True)
    for number in range(1, 15):
        owner = f"type:F{number}"
        out.types.append({"id": owner, "kind": "footing"})
        row, best = [], None
        for mark in (p for p in reader.phrases if fold(p["text"]) == f"F{number}" and not p["turned"]):
            right = sorted(
                (p for p in reader.phrases if p["kind"] and not p["turned"] and abs(centre(p)[1] - centre(mark)[1]) < 6 and p["box"][0] > mark["box"][2]),
                key=lambda p: p["box"][0],
            )
            if len(right) > len(row):
                row, best = right, mark
        kinds = [p["kind"] for p in row]
        sizes, depth = [p for p in row if p["kind"] == "size"], [p for p in row if p["kind"] == "depth"]
        steel = [p for p in row if p["kind"] == "spacing"]
        rows += best is not None and kinds == ["size", "size", "depth", "spacing", "spacing"]
        size = sizes[1] if len(sizes) == 2 else None
        if len(sizes) == 1 and depth and any(len(re.findall(r"\d", p["text"])) >= 6 and best["box"][2] < p["box"][0] < sizes[0]["box"][0] and abs(centre(p)[1] - centre(best)[1]) < 6 and p is not sizes[0] for p in reader.phrases):
            size = sizes[0]  # the excavation cell is there but was not readable, so the one size left is the RCC size
        written[number] = (sizes, size, depth, steel)
    for number, (sizes, size, depth, steel) in written.items():
        owner = f"type:F{number}"
        checks, on_plan = [], []
        if size:
            b, l = (int(v) for v in size["value"].split("x"))
            # the plan repeats B and L beside each occurrence; larger footings carry them further from the label
            near = {}
            for p in dimensions:
                x, y = centre(p)
                close = min(labels, key=lambda w: max(abs(w["at"][0] - x), abs(w["at"][1] - y)))
                for word in labels:
                    apart = max(abs(word["at"][0] - x), abs(word["at"][1] - y))
                    # a dimension nearer to another footing still counts here if that footing's own size does not contain it
                    other = written.get(int(close["match"][1]), (None, None))[1]
                    foreign = other is not None and str(p["value"]) in other["value"].split("x")
                    if word["match"][1] == str(number) and (apart < 62 or apart < 130 and (word is close or not foreign)):
                        near.setdefault(p["value"], p)
            if {b, l} <= set(near):
                on_plan = [near[b], near[l]]
            else:
                checks.append("plan size not matched")
            if len(sizes) == 2 and [int(v) for v in sizes[0]["value"].split("x")] != [b + 150, l + 150]:
                checks.append("excavation size not 75 mm larger each side")
        out.field(owner, "size", [size], checks)["evidence"] += [out.box(p["rect"], "context") for p in on_plan]
        out.field(owner, "depth", depth[:1])
        out.field(owner, "steelParallelB", steel[:1] if len(steel) == 2 else [])
        out.field(owner, "steelParallelL", steel[1:2] if len(steel) == 2 else [])
    return {"labels": len(labels), "complete rows": rows}


def columns(reader, out, numbers):
    marks = {}
    for p in reader.phrases:
        m = re.fullmatch(r"C(\d{1,2})", fold(p["text"]))
        if m and not p["turned"] and int(m[1]) in numbers:
            marks.setdefault(int(m[1]), []).append(p)
    # ground floor and first floor share the zoned ring note; the ground floor one is further left
    rings = [p for p in reader.phrases if re.fullmatch(r"\d{1,2}T0R\d{1,2}@\d{2,3}\+@?", fold(p["text"])) and not p["turned"]]
    complete = 0
    for number in numbers:
        owner = f"type:C{number}"
        out.types.append({"id": owner, "kind": "column"})
        options = []
        for mark in marks.get(number, []):
            y = centre(mark)[1]
            row = sorted((r for r in rings if -32 < centre(r)[1] - y < 12 and r["box"][0] > mark["box"][2]), key=lambda r: r["box"][0])
            if len(row) >= (1 if number == 18 else 2):
                options.append((row[0], y))
        if len(options) != 1:
            for name in ("size", "bars", "rings", "ringSets"):
                out.field(owner, name, [], gap="row not identified")
            continue
        ring, y = options[0]
        x0 = ring["box"][0]
        second = [p for p in reader.phrases if not p["turned"] and abs(p["box"][0] - x0) < 14 and 5 < p["box"][1] - ring["box"][1] < 16]
        whole = None
        if len(second) == 1:
            from rules import parse

            text = ring["text"].rstrip("@") + ("@" if ring["text"].endswith("@") else "") + second[0]["text"]
            parsed = parse(text)
            if parsed and parsed[0] == "zones":
                whole = dict(ring, text=text, kind="zones", value=parsed[1], failed=parsed[2], certain=ring["certain"] and second[0]["certain"],
                             rect=[min(ring["rect"][0], second[0]["rect"][0]), min(ring["rect"][1], second[0]["rect"][1]),
                                   max(ring["rect"][2], second[0]["rect"][2]), max(ring["rect"][3], second[0]["rect"][3])])
        bars = sorted((p for p in reader.of("bars") if -5 < x0 - p["box"][2] < 30 and -32 < centre(p)[1] - y < 26), key=lambda p: p["box"][1])
        sets = [p for p in reader.of("sets") if abs(p["box"][0] - x0) < 30 and -12 < centre(p)[1] - y < 30]
        sizes = [p for p in reader.of("size") if 80 < x0 - p["box"][0] < 160 and abs(centre(p)[1] - y) < 34]
        sizes.sort(key=lambda p: abs(centre(p)[1] - y))
        # neighbouring rows are at least 40 points apart, so a second candidate must be clearly further away
        clear = sizes and (len(sizes) == 1 or abs(centre(sizes[1])[1] - y) > abs(centre(sizes[0])[1] - y) + 12)
        out.field(owner, "size", sizes[:1] if clear else [], gap="no single width x depth beside this mark")
        a = out.field(owner, "bars", bars)
        b = out.field(owner, "rings", [whole])
        c = out.field(owner, "ringSets", sets[:1] if len(sets) == 1 else [])
        complete += all(f["value"] is not None for f in (a, b, c))
    return {"complete rows": complete, "of": len(numbers)}


ZONES = [("topThrough", -165, -118), ("topExtra", -118, -94), ("bottomExtra", -94, -58), ("bottomThrough", -58, -27)]


def beams(reader, out):
    titles, sections = [], {}
    for p in reader.phrases:
        if p["turned"] or p["size"] < 7.5:
            continue
        section = re.fullmatch(r"(\d{1,2}[A-HX]?)-(\d{1,2}[A-HX]?)", p["text"])
        if section and section[1] == section[2]:
            sections[section[1]] = p
        elif re.fullmatch(r"L?B\d{1,2}[A-HX]?", p["text"]):
            titles.append(p)
    counts = collections.Counter(p["text"] for p in titles)
    bars = reader.of("bars")
    stirrups = reader.of("spacing", "zones")
    stats = collections.Counter(titles=len(titles), sections=len(sections), repeated=sum(n - 1 for n in counts.values()))
    used = collections.Counter()
    for title in titles:
        mark = title["text"]
        used[mark] += 1
        repeat = used[mark] > 1  # the same mark drawn twice, or a misread mark: a person decides
        owner = f"type:{mark}" + (f"#{used[mark]}" if repeat else "")
        cx, ty = centre(title)
        out.types.append({"id": owner, "kind": "beam"})
        out.field(owner, "mark", [dict(title, value=mark, kind="mark")], ["mark appears more than once"] if counts[mark] > 1 else [])
        # the dimension line above the title carries ticks at the support faces
        base = [l for l in reader.lines if l[3] - l[1] < 0.7 and l[0] <= cx <= l[2] and 5 < ty - l[1] < 26]
        span = None
        if base:
            level = max(base, key=lambda l: l[1])[1]
            ticks = sorted({round(t[0], 1) for t in reader.ticks if t[1] - 0.5 <= level <= t[3] + 0.5})
            left, right = [t for t in ticks if t < cx - 8], [t for t in ticks if t > cx + 8]
            if left and right:
                span = (left[-1], right[0])
        if span is None:
            stats["span not found"] += 1
            for name in ("topThrough", "bottomThrough", "stirrups"):
                out.field(owner, name, [], gap="beam extent on the detail not identified")
            continue
        inside = [p for p in bars if span[0] - 22 <= centre(p)[0] <= span[1] + 22]
        section = sections.get(mark.lstrip("LB"))
        seen_in_section = []
        if section:
            sx, sy = centre(section)
            seen_in_section = merge_lines([p for p in bars if -48 < centre(p)[0] - sx < 85 and -165 < centre(p)[1] - sy < -27])
        for name, low, high in ZONES:
            found = merge_lines([p for p in inside if low <= p["box"][1] - ty < high])
            if name.endswith("Through"):
                checks = []
                if len(found) > 1:
                    checks.append("more than one callout in this position")
                if found and section:
                    stats["section comparisons"] += 1
                    ends = seen_in_section and (seen_in_section[0] if name == "topThrough" else seen_in_section[-1])
                    if ends and [p["value"] for p in ends] == [p["value"] for p in found[0]]:
                        stats["section agrees"] += 1
                    else:
                        checks.append("section callout differs or unread")
                out.field(owner, name, found[0] if found else [], checks)
            else:
                for i, item in enumerate(sorted(found, key=lambda g: g[0]["box"][0]), 1):
                    out.field(owner, f"{name}{i}", item)
        found = [p for p in stirrups if span[0] - 30 <= centre(p)[0] <= span[1] + 30 and -27 <= p["box"][1] - ty < 0]
        found.sort(key=lambda p: abs(centre(p)[0] - (span[0] + span[1]) / 2))
        out.field(owner, "stirrups", found[:1], ["more than one callout in this position"] if len(found) > 1 else [])
    return dict(stats)


def grid(page, out):
    """Architectural gridline dimensions from native text, checked against the printed overall length."""
    words = native_words(page, r"(?<!\d)\d{3,5}(?!\d)")
    rows = collections.defaultdict(list)
    for word in words:
        x, y = word["at"]
        rows["h", round(y / 3)].append((x, word))
        rows["v", round(x / 3)].append((y, word))
    values = {int(w["match"][0]) for w in words}
    chains = []
    for (axis, _), row in rows.items():
        row.sort(key=lambda r: r[0])
        numbers = [int(w["match"][0]) for _, w in row]
        # the longest run of six or more neighbours that adds up to a total printed on the sheet
        runs = [(j - i, i, j) for i in range(len(row)) for j in range(i + 6, len(row) + 1) if sum(numbers[i:j]) in values]
        if runs:
            _, i, j = max(runs)
            chains.append((axis, numbers[i:j], row[i:j]))
    out.types.append({"id": "type:grid", "kind": "grid"})
    for i, (axis, numbers, row) in enumerate(chains, 1):
        for k, (_, word) in enumerate(sorted(row, key=lambda r: r[0]), 1):
            value = int(word["match"][0])
            out.fields.append(
                {"id": f"type:grid.{axis}{i}.{k}", "owner": "type:grid", "name": f"{axis}{i}.{k}", "unit": "mm", "value": value, "evidence": [out.box(word["rect"])],
                 "readings": [{"method": "text", "version": "1", "raw": word["match"][0], "value": value}], "failedChecks": [], "blocking": True, "status": "extracted"}
            )
    pairs = collections.Counter((axis, tuple(numbers)) for axis, numbers, _ in chains)
    pairs.update(collections.Counter((axis, tuple(reversed(numbers))) for axis, numbers, _ in chains if numbers != numbers[::-1]))
    return {"dimension words": len(words), "chains that add up": len(chains), "chains printed twice identically": sum(n > 1 for n in pairs.values()) // 2}


def main():
    kind, pdf, number, source, alphabet, target = sys.argv[1:7]
    start = time.perf_counter()
    page = pdfium.PdfDocument(pdf)[int(number) - 1]
    out = Output(source, int(number))
    if kind == "grid":
        stats = grid(page, out)
    else:
        reader = PageReader(page, Alphabet.load(alphabet))
        if kind == "footings":
            stats = footings(page, reader, out)
        elif kind == "columns":
            stats = columns(reader, out, [20] if number == "3" else list(range(1, 20)))
        else:
            stats = beams(reader, out)
        stats["phrases"] = len(reader.phrases)
        stats["recognised notation"] = sum(p["kind"] is not None for p in reader.phrases)
    result = {"kind": kind, "source": source, "page": int(number), "seconds": round(time.perf_counter() - start, 1), "peakMB": peak_mb(), "stats": stats}
    with open(target, "w", encoding="utf-8") as f:
        json.dump({"run": result, "types": out.types, "members": out.members, "fields": out.fields}, f)
    status = collections.Counter(("unknown" if x["value"] is None else x["status"]) for x in out.fields)
    print(kind, "page", number, json.dumps(result), "fields:", dict(status))
    print("   review reasons:", dict(collections.Counter(c for x in out.fields for c in x["failedChecks"])))


if __name__ == "__main__":
    main()
