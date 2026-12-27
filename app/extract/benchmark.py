"""Scores extracted sheets against reference values. Prints counts only, never a value.

Usage: benchmark.py <drawing.pdf> <labels.json> <reference.json> <sheet.json> [...]
reference.json: {"status": "provisional" | "confirmed", "by": "...", "fields": {field id: value or null}, "members": {type id: count}}
"provisional" results are labelled as such and are not evidence of accuracy. Cells used for teaching are never scored.
"""
import collections
import json
import re
import sys

import pypdfium2 as pdfium

from rules import fold
from strokes import PageMap

GROUPS = {"footings": "schedules", "columns": "schedules", "beams": "beams", "grid": "dimensions"}


def plain(value):
    """Same notation written differently compares equal: '8TOR@150C/C-2LEGGED' and '8@150 2-legged'."""
    text = re.sub(r"(C/C)?[\s-]*(\d)-?LEGG?E?0?", r"L\2", fold(str(value).upper()))
    return re.sub(r"T0R|THR0UGH|5ET5?|L1NK5?|50L10|MM|C/C|\s", "", text)


def expand(truth, by_id):
    """Turns a list for one position (extra bars, left to right) into numbered fields, so missed and invented ones both show."""
    out = {}
    for key, value in truth.items():
        if not isinstance(value, list):
            out[key] = value
            continue
        found = sum(re.fullmatch(re.escape(key) + r"\d+", k) is not None for k in by_id)
        for i in range(1, max(len(value), found) + 1):
            out[f"{key}{i}"] = value[i - 1] if i <= len(value) else None
    return out


def digits(value):
    return re.findall(r"\d+", plain(value))


def percent(part, whole):
    return f"{part}/{whole}" + (f" ({100 * part / whole:.0f}%)" if whole else "")


def taught_fields(pdf, labels, sheets):
    """Fields whose evidence overlaps a cell that was typed in to teach the reader."""
    out, maps = set(), {}
    doc = pdfium.PdfDocument(pdf)
    cells = collections.defaultdict(list)
    for cell in labels:
        if cell["page"] not in maps:
            maps[cell["page"]] = PageMap(doc[cell["page"] - 1])
        cells[cell["page"]].append(maps[cell["page"]].pdf_rect(cell["box"], pad=0))
    for sheet in sheets:
        if sheet["run"]["kind"] == "grid":
            continue  # native text of another drawing
        for f in sheet["fields"]:
            for box in f["evidence"]:
                a = box["rect"]
                if any(a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3] for b in cells[box["page"]]):
                    out.add(f["id"])
    return out


def main():
    pdf, labels, reference, *paths = sys.argv[1:]
    load = lambda p: json.load(open(p, encoding="utf-8"))
    sheets, reference = [load(p) for p in paths], load(reference)
    taught = taught_fields(pdf, load(labels), sheets)
    print(f"REFERENCE: {reference['status'].upper()} ({reference['by']})")

    by_group = collections.defaultdict(list)
    for sheet in sheets:
        for f in sheet["fields"]:
            by_group["beam marks" if f["name"] == "mark" else GROUPS[sheet["run"]["kind"]]].append(f)
    found_ids = {f["id"] for s in sheets for f in s["fields"]}
    truth = expand(reference["fields"], found_ids)
    wrong_ids = []
    for group, fields in by_group.items():
        read = [f for f in fields if f["value"] is not None]
        accepted = [f for f in fields if f["status"] == "extracted"]
        print(f"\n{group}: {len(fields)} records, read {percent(len(read), len(fields))}, accepted without a flag {percent(len(accepted), len(fields))}")
        print(f"  manual work: {len(fields) - len(accepted)} fields to settle ({len(read) - len(accepted)} flagged, {len(fields) - len(read)} unknown)")
        scored = [f for f in fields if f["id"] in truth and f["id"] not in taught]
        n = collections.Counter(scored=len(scored))
        for f in scored:
            want, got = truth[f["id"]], f["value"]
            right = got is not None and want is not None and plain(got) == plain(want)
            right = right or (got is None and want is None)
            n["exact"] += right
            n["numbers"] += got is not None and want is not None and digits(got) == digits(want)
            if f["status"] == "extracted":
                n["accepted"] += 1
                n["wrong accepted"] += not right
                if not right:
                    wrong_ids.append(f["id"])
                    # the value belongs to another member: an association error, not a reading error
                    n["wrong place"] += any(v is not None and plain(v) == plain(got) for k, v in truth.items() if k != f["id"] and k.split(".")[-1] == f["name"])
            elif got is not None and right:
                n["unnecessary"] += 1
        if scored:
            print(f"  scored {len(scored)} (teaching cells left out: {sum(f['id'] in truth and f['id'] in taught for f in fields)}): "
                  f"exact {percent(n['exact'], len(scored))}, all numbers right {percent(n['numbers'], len(scored))}")
            print(f"  accepted {n['accepted']}, WRONG BUT ACCEPTED {n['wrong accepted']} (of these, value also belongs to another member {n['wrong place']}), unnecessary warnings {n['unnecessary']}")
        else:
            print("  not scored: no reference values")
    if wrong_ids:
        print("\nwrong but accepted:", wrong_ids)
    absent = [k for k in truth if k not in found_ids]
    print("\nreference fields with no record:", len(absent), absent[:10])

    members = collections.Counter(m["typeId"] for s in sheets for m in s["members"])
    if reference.get("members"):
        want = collections.Counter(reference["members"])
        print("members missed:", sum((want - members).values()), "extra:", sum((members - want).values()), "of", sum(want.values()))
    else:
        print("member count not scored: no reference counts. Labels found:", sum(members.values()))
    print("time and memory:", ", ".join(f"p{s['run']['page']} {s['run']['seconds']} s / {s['run']['peakMB']} MB" for s in sheets))


if __name__ == "__main__":
    main()
