"""Reads beam elevations: every bar as drawn, the note that belongs to it, and the printed cut-off lengths.

Usage: beam_details.py <page.json> <objects.json> <out.json> [widths.json]. widths.json gives the drawn width of a span whose
support ticks cannot be found, by mark. Both inputs come from the page reader; nothing is rendered.
Position decides which note belongs to which bar. It never becomes a length: lengths are printed numbers or stay unknown.
"""
import collections
import json
import re
import sys

import quiet
from rules import DIAMETERS, fold

DIGIT = {"O": "0", "D": "0", "Q": "0", "I": "1", "L": "1", "T": "1", "S": "5", "Z": "2", "B": "8", "G": "6"}
digits = lambda t: "".join(DIGIT.get(c, c) for c in t.upper())


def beam_mark(text):
    """(mark, exact) or None. exact is False when a look-alike character had to be settled by its position."""
    t = text.strip("?-. ")
    if re.fullmatch(r"L?B[1-9]\d?[A-HX]?", t):
        return t, t == text
    m = re.fullmatch(r"(L?)[B8]([0-9ODQILTSZBG]{1,2})([A-HX]?)", t)
    if not m or not digits(m[2]).isdigit() or digits(m[2])[0] == "0":
        return None
    return f"{m[1]}B{int(digits(m[2]))}{m[3]}", False


def bar_note(text):
    """2-16 or +2-16+1-12 as ([(count, diameter)], doubts). A lost count is None: it is asked, never filled in."""
    t = re.sub(r"T?[O0]R?(BENT|THR[O0]UGH)?(?=\+|$|\?)", "", text.upper().replace("T0R", "TOR"))
    found = re.findall(r"(?:^|\+|\?)?([0-9ODQISZBG]{0,2})-([0-9ODQISZBG]{1,2})(?![\d@])", t)
    out, doubts = [], []
    for n, d in found:
        n_, d_ = digits(n), digits(d)
        if not d_.isdigit() or int(d_) not in DIAMETERS:
            return None
        ok = n_.isdigit() and 1 <= int(n_) <= 12
        if not ok:
            doubts.append("the number of bars is not readable")
        if fold(n + d) != n_ + d_:
            doubts.append("a look-alike character was settled")
        out.append((int(n_) if ok else None, int(d_)))
    return (out, doubts) if out else None


def stirrup_note(text):
    """Diameter, zones from left to right as (number, spacing) with None for the middle, legs, doubts."""
    t = text.upper().replace("?", ""); doubts = []
    legs = re.search(r"-?([0-9A-Z])-?L[A-Z]*G+[A-Z0-9]*$|-?([0-9])-?[E]?G+[A-Z0-9]*$", t)
    if legs:
        t = t[: legs.start()]
    t = re.sub(r"[/C]*$", "", t)
    m = re.match(r"([0-9ODQISZBG]{0,2}?)T[O0]?R?(?=[0-9@ODQISZBG])|([0-9]{0,2})[O0]?R(?=[0-9@ODQISZBG])", t)
    if not m or "@" not in t:
        return None
    size = digits(m[1] or m[2] or "")
    body = t[m.end():]
    zones = []
    for piece in body.split("+"):
        z = re.fullmatch(r"([0-9ODQISZBG]*)@([0-9ODQISZBG]+)", piece)
        if not z:
            return None
        n, s = digits(z[1]), digits(z[2])
        if fold(z[1] + z[2]) != n + s:
            doubts.append("a look-alike character was settled")
        zones.append([int(n) if n else None, int(s)])
    if any(not 50 <= s <= 300 or s % 5 for _, s in zones):
        doubts.append("a spacing is not readable"); zones = [[n, s if 50 <= s <= 300 and s % 5 == 0 else None] for n, s in zones]
    diameter = int(size) if size.isdigit() and int(size) in DIAMETERS else None
    if diameter is None:
        doubts.append("the bar size is not readable")
    middle = [i for i, z in enumerate(zones) if z[0] is None]
    if len(zones) > 1 and (len(zones) % 2 == 0 or middle != [len(zones) // 2]):
        doubts.append("the zones are not complete")
    elif zones != zones[::-1]:
        doubts.append("the two end zones differ")
    legs = legs and digits(legs[1] or legs[2])
    return {"diameter": diameter, "zones": zones, "legs": int(legs) if legs and legs.isdigit() else ("not readable" if legs else 2), "doubts": sorted(set(doubts))}


middle = lambda b: ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)


def apart(phrase):
    """Two stirrup notes of neighbouring spans that the reader joined into one phrase, given back as two."""
    cut = re.search(r"(?<=C)(?=[0-9ODQISZBG]{1,2}T)", phrase["text"][1:]) if phrase["text"].count("@") > 1 else None
    if not cut:
        return [phrase]
    k, n = cut.start() + 1, len(phrase["text"])
    out = []
    for a, b in ((0, k), (k, n)):
        share = lambda box: [box[0] + (box[2] - box[0]) * a / n, box[1], box[0] + (box[2] - box[0]) * b / n, box[3]]
        out.append(dict(phrase, text=phrase["text"][a:b], box=share(phrase["box"])))
    return out


def drawn_bars(objects):
    """Bars are thin rectangles; pieces that touch in line are one bar."""
    flat = []
    for points, *_ in objects:
        x, y = [p[0] for p in points], [p[1] for p in points]
        b = (min(x), min(y), max(x), max(y))
        if len(points) in (4, 5) and 0.2 < b[3] - b[1] < 2.6 and b[2] - b[0] > 5 and not any(all(abs(p - q) < 0.4 for p, q in zip(b, f)) for f in flat):
            flat.append(b)
    out = []
    for b in sorted(flat):
        same = next((o for o in out if abs(o[1] - b[1]) < 0.5 and abs(o[3] - b[3]) < 0.5 and b[0] - o[2] < 1.2), None)
        if same:
            same[2] = max(same[2], b[2])
        else:
            out.append(list(b))
    return [b for b in out if b[2] - b[0] > 12]


def titles(page, widths={}):
    out = []
    for p in page["phrases"]:
        t = beam_mark(p["text"])
        if not t or p["turned"] or p["size"] < 7.5:
            continue
        cx, ty = middle(p["box"])
        base = [l for l in page["lines"] if l[3] - l[1] < 0.7 and l[0] <= cx <= l[2] and 5 < ty - l[1] < 26]
        span = None
        if base:
            level = max(base, key=lambda l: l[1])[1]
            ticks = sorted({round(k[0], 1) for k in page["ticks"] if k[1] - 0.5 <= level <= k[3] + 0.5})
            left, right = [k for k in ticks if k < cx - 5], [k for k in ticks if k > cx + 5]
            span = (left[-1], right[0]) if left and right else None
        if t[0] in widths:
            span = (cx - widths[t[0]] / 2, cx + widths[t[0]] / 2)
        out.append({"mark": t[0], "exact": t[1], "y": ty, "span": span, "phrase": p})
    return out


def runs(found):
    """Neighbouring titles on one level with the same number are one run of spans: B1A, B1B."""
    number = lambda t: re.match(r"L?B\d+", t["mark"])[0]
    out = []
    for t in sorted([t for t in found if t["span"]], key=lambda t: (round(t["y"] / 9), t["span"][0])):
        last = out and out[-1][-1]
        if last and abs(last["y"] - t["y"]) < 9 and number(last) == number(t) and t["mark"][-1] > last["mark"][-1] and t["span"][0] - last["span"][1] < 110:
            out[-1].append(t)
        else:
            out.append([t])
    return out


def place(x, run):
    """Which span or support a bar end lies in: ('span', i) or ('support', i) with support i left of span i."""
    for i, t in enumerate(run):
        if x < t["span"][0] - 1.5:
            return "support", i
        if x <= t["span"][1] + 1.5:
            return "span", i
    return "support", len(run)


def main():
    page, objects = json.load(open(sys.argv[1], encoding="utf8")), json.load(open(sys.argv[2]))
    bars, found, out = drawn_bars(objects), titles(page, json.load(open(sys.argv[4])) if len(sys.argv) > 4 else {}), []
    notes = [part for p in page["phrases"] if not p["turned"] for part in apart(p)]
    numbers = [dict(p, mm=int(digits(p["text"]))) for p in notes if re.fullmatch(r"[0-9ODQISZ]{3,4}", p["text"]) and digits(p["text"]).isdigit()]
    ref = lambda p: {"raw": p["text"], "rect": p["rect"], "certain": p["certain"]}
    for run in runs(found):
        a, b, ty = run[0]["span"][0], run[-1]["span"][1], run[0]["y"]
        mine = [r for r in bars if ty - 175 < r[1] < ty - 10 and r[2] > a - 1 and r[0] < b + 1]
        if not mine:
            out.append({"marks": [t["mark"] for t in run], "bars": [], "spans": []}); continue
        half = (min(r[1] for r in mine) + max(r[1] for r in mine)) / 2
        record = {"marks": [t["mark"] for t in run], "exact": [t["exact"] for t in run], "titles": [ref(t["phrase"]) for t in run], "bars": [], "spans": []}
        around = [p for p in notes if a - 40 < middle(p["box"])[0] < b + 40 and ty - 175 < p["box"][1] < ty]
        for r in sorted(mine, key=lambda r: (r[1], r[0])):
            face = "top" if r[1] < half else "bottom"
            start, end = place(r[0], run), place(r[2], run)
            through = start[0] == "support" and end[0] == "support" and start[1] == 0 and end[1] == len(run)
            record["bars"].append({"face": face, "through": through, "from": start, "to": end, "x": [r[0], r[2]], "y": r[1]})
        for i, t in enumerate(run):
            s = t["span"]; inside = [p for p in around if s[0] - 22 <= middle(p["box"])[0] <= s[1] + 22]
            entry = {"mark": t["mark"], "notes": [], "stirrups": [], "numbers": []}
            for p in inside:
                up = p["box"][1] - ty; cx = middle(p["box"])[0]
                zone = "top through" if up < -118 else "top extra" if up < -94 else "bottom extra" if up < -58 else "bottom through" if up < -20 else None
                side = (cx - s[0]) / (s[1] - s[0])
                n = bar_note(p["text"]) if zone and "@" not in p["text"] else None
                if n:
                    entry["notes"].append({"zone": zone, "side": side, "bars": n[0], "doubts": n[1], "up": up, **ref(p)})
                k = stirrup_note(p["text"]) if "@" in p["text"] and up > -50 else None
                if k:
                    entry["stirrups"].append({**k, "side": side, **ref(p)})
            for p in numbers:
                cx = middle(p["box"])[0]
                if s[0] - 4 <= cx <= s[1] + 4 and ty - 175 < p["box"][1] < ty - 25:
                    entry["numbers"].append({"mm": p["mm"], "x": cx, "up": p["box"][1] - ty, "side": (cx - s[0]) / (s[1] - s[0]), **ref(p)})
            record["spans"].append(entry)
        out.append(record)
    json.dump({"runs": out, "titles": [{"mark": t["mark"], "exact": t["exact"], "span": t["span"], **ref(t["phrase"])} for t in found]}, open(sys.argv[3], "w"))
    print("runs", quiet.count(out), "spans", quiet.count([s for r in out for s in r["spans"]]), "bars drawn", quiet.count([x for r in out for x in r["bars"]]),
          "bar notes", quiet.count([n for r in out for s in r["spans"] for n in s["notes"]]), "spans with a stirrup note", quiet.count([s for r in out for s in r["spans"] if s["stirrups"]]))
    print("   notes with doubts:", quiet.tally(d for r in out for s in r["spans"] for n in s["notes"] + s["stirrups"] for d in n["doubts"]))


if __name__ == "__main__":
    main()
