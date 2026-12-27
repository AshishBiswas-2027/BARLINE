"""Method B: works out footing and column steel again, by placing bars one by one, and compares with the app's engine.

Usage: python tests/check_schedules.py <config.json>. The same config as scripts/estimate.mjs.
Independent: schedule text parsing, bar placing, bar shape (walked point by point), mass (area x density) and totals.
Shared, so NOT checked here: the readings themselves, the choice of convention and the member list.
Differences go to verification_report.md in the config's private folder. The terminal shows counts only.
"""
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "extract"))
import quiet  # noqa: F401,E402  hides private numbers
from quiet import count  # noqa: E402

config = json.loads(Path(sys.argv[1]).read_text(encoding="utf8"))
load = lambda p: json.loads(Path(p).read_text(encoding="utf8"))
parts, shared = [load(p) for p in config["read"]], load(config["shared"])
sections = load(config["sections"]) if config.get("sections") else {}
app = load(Path(config["out"]) / "results.json")
use = config["conventions"]
text = {(f["owner"], f["name"]): f["value"] for p in parts for f in p["fields"]}
common = {(f["owner"].split()[-1], f["name"]): f["value"] for f in shared["fields"]}
STEEL = 7850e-9  # kg per mm3
RADIUS = use["bendRadius"]["choices"][0]["times"]


def walk(points, r_in, d):
    """Centre-line length of a bar whose centre line would turn sharply at `points`, with every corner rounded.

    The straight legs are cut back by r x tan(turn / 2) and an arc of r x turn is added. r is measured to the centre line.
    """
    r = r_in + d / 2
    legs = [math.dist(a, b) for a, b in zip(points, points[1:])]
    total = sum(legs)
    for a, b, c in zip(points, points[1:], points[2:]):
        turn = abs(math.remainder(math.atan2(c[1] - b[1], c[0] - b[0]) - math.atan2(b[1] - a[1], b[0] - a[0]), 2 * math.pi))
        total += r * turn - 2 * r * math.tan(turn / 2)
    return total


def hook(d, r_in, tail):
    """A 135 degree hook at a corner: the arc and the straight tail, from where the straight side ends."""
    return (r_in + d / 2) * math.radians(135) + tail


def closed_tie(a, b, d, r_in, tail):
    """a, b outside sizes. Sides on the centre line, three square corners rounded, two hooks at the fourth corner."""
    a, b, r = a - d, b - d, r_in + d / 2
    straight = 2 * (a - 2 * r) + 2 * (b - 2 * r)
    return straight + 3 * r * math.pi / 2 + 2 * hook(d, r_in, tail)


def link(outside, d, r_in, tail):
    return outside - 2 * (r_in + d) + 2 * hook(d, r_in, tail)


def place(start, end, spacing):
    """Bars from start to end, one after another, none further apart than `spacing`. Returns positions."""
    if end < start:
        raise ValueError("no room for bars")
    n = 1
    while (end - start) / n > spacing + 1e-7:
        n += 1
    return [start + (end - start) * i / n for i in range(n + 1)] if end > start else [start]


def footing(t):
    b, l = map(int, re.split("[xX]", text[t, "size"]))
    cover, leg, depth = common["footing", "cover"], common["footing", "endLeg"], text.get((t, "depth"))
    out, notes = {}, []
    for name, along, across, key in (("Bars along the width", b, l, "steelParallelB"), ("Bars along the length", l, b, "steelParallelL")):
        d, s = map(int, re.match(r"\D*(\d+)\s*@\s*(\d+)", text[t, key]).groups())
        at = place(cover + d / 2, across - cover - d / 2, s)
        assert min(at) - d / 2 >= cover - 1e-6 and max(at) + d / 2 <= across - cover + 1e-6
        run = along - 2 * cover - d
        if use["footingEnds"] == "right-angle":
            up = leg - d / 2
            length = walk([(0, up), (0, 0), (run, 0), (run, up)], RADIUS * d, d)
            if depth and leg > depth - 2 * cover:
                notes.append(f"{t}: the turned-up end does not fit in the footing depth")
            if up < (RADIUS + .5) * d:
                notes.append(f"{t}: the turned-up end is shorter than its own bend")
        else:
            length = run + d
        out[name] = (d, len(at), length, max(b - a for a, b in zip(at, at[1:])), s)
    return out, notes


def column(t):
    out, notes, h = {}, [], common["column", "height"]
    mains = [tuple(map(int, p.split("-"))) for p in text[t, "bars"].split("+")]
    for n, d in mains:
        out[f"Main bars, {d} mm"] = (d, n, h + use["columnLap"]["choices"][0]["times"] * d, None, None)
    ring, size = text.get((t, "rings")), text.get((t, "size"))
    if not ring or not size:
        return out, notes
    numbers = list(map(int, re.findall(r"\d+", ring)))
    if len(numbers) == 6:
        d, n1, s1, mid, n2, s2 = numbers
        # Walk up the column: every tie gets a height, and a height is used once.
        less = use["endZoneCounts"] == "ties"  # n ties have n - 1 spaces between them
        a, b = [i * s1 for i in range(n1 + 1 - less)], [h - i * s2 for i in range(n2 + 1 - less)]
        ys = a + place(max(a), min(b), mid) + b
    else:
        d, mid = numbers
        ys = place(0, h, mid)
    ties = sorted({round(y, 6) for y in ys})
    gaps = [b - a for a, b in zip(ties, ties[1:])]
    if max(gaps) > mid + 1e-6:
        notes.append(f"{t}: ties further apart than written")
    first = use["hookTail"]["choices"][0]
    tail = max(first["times"] * d, first.get("atLeastMm", 0))
    if "DIA" in size.upper():
        # A round tie, stepped round its centre line in short straight pieces, with a hook at each end.
        r = (int(re.match(r"\d+", size)[0]) / 2) - common["column", "cover"] - d / 2 + (d if use["columnCoverTo"] == "main-bar" else 0)
        steps = [(r * math.cos(2 * math.pi * i / 20000), r * math.sin(2 * math.pi * i / 20000)) for i in range(20001)]
        out["Outer tie"] = (d, len(ties), sum(math.dist(p, q) for p, q in zip(steps, steps[1:])) + 2 * hook(d, RADIUS * d, tail), max(gaps), mid)
        if sections.get(t, {}).get("inner") == "opposite-links":
            # Stand the main bars on their circle inside the tie, then hook a link round each pair that faces the other.
            n, big = sum(k for k, _ in mains), max(x for _, x in mains)
            assert n % 2 == 0, f"{t}: an odd number of bars has no opposite pairs"
            on = [((r - d / 2 - big / 2) * math.cos(2 * math.pi * i / n), (r - d / 2 - big / 2) * math.sin(2 * math.pi * i / n)) for i in range(n)]
            for i in range(sections[t]["links"]):
                out[f"Straight link {i + 1} across the circle"] = (d, len(ties), link(math.dist(on[i], on[i + n // 2]) + big + 2 * d, d, RADIUS * d, tail), None, None)
        return out, notes
    b, w = map(int, re.split("[xX]", size))
    cover = common["column", "cover"] - (d if use["columnCoverTo"] == "main-bar" else 0)
    out["Outer tie"] = (d, len(ties), closed_tie(b - 2 * cover, w - 2 * cover, d, RADIUS * d, tail), max(gaps), mid)
    s = sections.get(t)
    if s:
        big, long, short = max(x for _, x in mains), max(b, w), min(b, w)
        centres = lambda side, n: [cover + d + big / 2 + i * (side - 2 * cover - 2 * d - big) / (n - 1) for i in range(n)]
        around = lambda c, i, j: c[j] - c[i] + big + 2 * d
        full = lambda side: side - 2 * cover
        if s["inner"] == "links":
            out["Link across the short side"] = (d, len(ties), link(full(short), d, RADIUS * d, tail), None, None)
            out["Link across the long side"] = (d, len(ties), link(full(long), d, RADIUS * d, tail), None, None)
        elif s["inner"] == "end-rings":
            L = centres(long, s["long"])
            for end, i in (("left", 0), ("right", len(L) - 2)):
                out[f"Inner tie at the {end} end of the long face"] = (d, len(ties), closed_tie(around(L, i, i + 1), full(short), d, RADIUS * d, tail), None, None)
            out["Link across the short side"] = (d, len(ties), link(full(short), d, RADIUS * d, tail), None, None)
        else:
            L, S = centres(long, s["long"]), centres(short, s["short"])
            out["Inner tie round the long-face bars"] = (d, len(ties), closed_tie(around(L, 1, len(L) - 2), full(short), d, RADIUS * d, tail), None, None)
            out["Inner tie round the short-face bars"] = (d, len(ties), closed_tie(around(S, 1, len(S) - 2), full(long), d, RADIUS * d, tail), None, None)
            out["Link across the short side"] = (d, len(ties), link(full(short), d, RADIUS * d, tail), None, None)
    return out, notes


TOL_MM, TOL_KG = 0.01, 0.007  # length: rounding only. mass: the printed table keeps three figures.
rows, notes, bad, mine, missing = [], set(), [], defaultdict(float), []
wanted = [m for p in parts for m in p["members"] if not config.get("only") or m["typeId"] in config["only"]]
# Beams have their own check, tests/check_beams.py.
members = [m for m in app["members"] if re.match(r"type:[FC]\d", m["type"])]
if sorted(m["id"] for m in wanted) != sorted(m["id"] for m in members):
    bad.append("the member lists differ")
done = {}
for m in members:
    t = m["type"]
    if t not in done:
        done[t] = (footing if t.startswith("type:F") else column)(t)
        notes.update(done[t][1])
    own = done[t][0]
    for g in m["groups"]:
        if g["kg"] is None:
            missing.append(g["groupId"])
            if g["role"] in own:
                bad.append(f"{m['id']} {g['role']}: Method B has a value, the app has none")
            continue
        if g["role"] not in own:
            bad.append(f"{m['id']} {g['role']}: only in the app")
            continue
        d, n, length, gap, limit = own[g["role"]]
        kg_m = math.pi / 4 * d * d * 1000 * STEEL
        kg = n * length / 1000 * kg_m
        mine[d] += kg
        checks = {"diameter": d == g["diameterMm"], "count": n == g["bars"], "cut": abs(length - g["cutLengthMm"]) <= TOL_MM, "total length": abs(n * length / 1000 - g["totalLengthM"]) <= TOL_MM * n / 1000 + 1e-9, "mass": abs(kg / g["kg"] - 1) <= TOL_KG, "spacing": gap is None or gap <= limit + 1e-6}
        for name, ok in checks.items():
            if not ok:
                bad.append(f"{m['id']} {g['role']}: {name}")
        rows.append((m["id"], g["role"], d, n, length, gap, kg, g["kg"], all(checks.values())))
total_b, total_a = sum(mine.values()), sum(m["kg"] for m in members)
app_dia = defaultdict(float)
for m in members:
    for g in m["groups"]:
        app_dia[g["diameterMm"]] += g["kg"] or 0
by_member, by_dia = sum(m["kg"] for m in app["members"]), sum(app["total"]["byDiameter"].values())
if max(abs(by_member - app["total"]["knownKg"]), abs(by_dia - by_member)) > 1e-6:
    bad.append("the app's totals by member and by diameter differ")
if abs(total_b / total_a - 1) > TOL_KG:
    bad.append("grand total")
report = [f"# {config['name']}: independent check (Method B)", "", "PRIVATE. Agreement shows the arithmetic is right. It does not show that the drawing was read correctly.", "",
          f"Total: app {total_a:.3f} kg, Method B {total_b:.3f} kg, difference {(total_b / total_a - 1) * 100:.3f} % (table rounding).", "", "| mm | App kg | Method B kg |", "|---:|---:|---:|"]
report += [f"| {d} | {app_dia[d]:.3f} | {kg:.3f} |" for d, kg in sorted(mine.items())]
report += ["", "Problems: " + ("; ".join(bad) or "none"), "", "Drawing notes: " + ("; ".join(sorted(notes)) or "none"), "", "| Member | Bars | mm | No. | Cut mm | Actual spacing | Method B kg | App kg | Agree |", "|---|---|---:|---:|---:|---:|---:|---:|---|"]
report += [f"| {a} | {b} | {c} | {n} | {l:.2f} | {'' if g is None else f'{g:.1f}'} | {k:.3f} | {q:.3f} | {'yes' if ok else 'NO'} |" for a, b, c, n, l, g, k, q, ok in rows]
(Path(config["out"]) / "verification_report.md").write_text("\n".join(report), encoding="utf8")
print("groups compared", count(rows), "| agree", count([r for r in rows if r[-1]]), "| not calculated by the app", count(missing), "| problems", count(bad), "| drawing notes", count(notes))
for b in bad[:6]:
    print("  ", b)
for n in sorted(notes):
    print("  ", n)
sys.exit(bool(bad))
