"""Method B for beams: every bar gets a start and an end position along its run, every stirrup a position in its span.

Usage: python tests/check_beams.py <config.json> [<earlier results.json> [<types expected to change, comma separated>]]. The same config as scripts/estimate.mjs.
Independent: positions along the run, stirrups stepped one by one, hoop shape, mass (area x density), and the sum over a whole
bar against its shares span by span. With earlier results it also checks that no footing or column changed, apart from the types named.
Shared, so NOT checked here: the readings, the supports and the choice of convention.
Differences go to beam_verification.md in the config's private folder. The terminal shows counts and marks only.
"""
import json
import math
import re
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "extract"))
import quiet  # noqa: F401,E402  hides private numbers
from quiet import count, tally  # noqa: E402

load = lambda p: json.loads(Path(p).read_text(encoding="utf8"))
config = load(sys.argv[1])
read, app, use = load(config["beams"]), load(Path(config["out"]) / "results.json"), config["conventions"]["beams"]
sizes = {f["owner"]: list(map(int, re.split("[xX]", f["value"]))) for p in config["read"] for f in load(p)["fields"] if f["name"] == "size" and isinstance(f["value"], str) and re.fullmatch(r"\d+[xX]\d+", f["value"])}
round_ = {f["owner"]: int(re.match(r"\d+", f["value"])[0]) for p in config["read"] for f in load(p)["fields"] if f["name"] == "size" and isinstance(f["value"], str) and re.fullmatch(r"\d+ ?DIA", f["value"])}
cover = next(f["value"] for f in read["fields"] if f["name"] == "cover")
span = {s["id"]: s for s in read["spans"]}
STEEL = 7850e-9  # kg per mm3
first = lambda name, d: max(use[name]["choices"][0]["times"] * d, use[name]["choices"][0].get("atLeastMm", 0))
kg = lambda d, n, mm: n * mm / 1000 * math.pi / 4 * d * d * 1000 * STEEL


def support_width(s):
    if s["kind"] == "free":
        return 0
    if s.get("along"):  # printed between the beam faces, or assumed
        return s["along"]["value"]
    if s["kind"] == "column" and "type:" + s["id"].split("#")[0] in round_:
        return round_["type:" + s["id"].split("#")[0]]
    if s["kind"] == "column" and "type:" + s["id"].split("#")[0] in sizes:
        return sizes["type:" + s["id"].split("#")[0]][0 if s["side"] == "width" else 1]
    if s["kind"] == "beam" and span[s["id"]]["width"]:
        return span[s["id"]]["width"]["value"]
    return None


def layout(run):
    """Left and right face of every support along the run, starting at zero. A face that cannot be placed is None."""
    faces, x = [], 0
    for i, m in enumerate(run):
        s = span[m]
        w = support_width(s["left"])
        if w is None and i == 0:
            faces.append((None, 0))  # an end support of unknown width still has a known inner face
            inner = 0
        else:
            inner = None if x is None or w is None else x + w
            faces.append((x, inner))
        clear = s["clear"]["value"]
        x = None if inner is None or clear is None else inner + clear
    w = support_width(span[run[-1]]["right"])
    return faces + [(x, None if x is None or w is None else x + w)]


def position(end, faces, starts, d):
    f = faces[end["support"]]
    if "at" in end and end["at"] == "end" or end.get("at") == "inside":
        inner = f[1] if starts else f[0]
        return None if inner is None else inner + (-1 if starts else 1) * first("anchorage", d)
    if None in f or ("mm" in end and end["mm"] is None):
        return None
    centre = sum(f) / 2
    if "mm" in end:
        return centre + (end["mm"] if end["support"] == end["span"] else -end["mm"])
    if end["at"] == "middle":
        return centre
    return f[0] + cover if starts else f[1] - cover


def hoop(width, depth, d):
    """Closed tie measured along its centre line, corner by corner, with two 135 degree hooks."""
    c = cover - (d if use["coverTo"] == "main-bar" else 0)
    r = first("bendRadius", d) + d / 2
    a, b = width - 2 * c - d, depth - 2 * c - d
    corners = [(0, 0), (a, 0), (a, b), (0, b), (0, 0)]
    straight = sum(math.dist(p, q) - 2 * r for p, q in zip(corners, corners[1:]))
    return straight + 3 * r * math.pi / 2 + 2 * (r * math.radians(135) + first("hookTail", d))


def single_leg(depth, d):
    """One straight leg from cover to cover with a 135 degree hook at each end, walked along its centre line."""
    c = cover - (d if use["coverTo"] == "main-bar" else 0)
    r = first("bendRadius", d)
    return depth - 2 * c - 2 * (r + d) + 2 * (math.radians(135) * (r + d / 2) + first("hookTail", d))


def stirrup_positions(zones, length):
    if len(zones) == 1:
        s = zones[0][1]
        n = math.ceil(round(length / s, 9))
        return [length * i / n for i in range(n + 1)]
    half = len(zones) // 2
    def side(part):
        at, x = [0.0], 0.0
        for i, (n, s) in enumerate(part):
            for _ in range(n - (i == 0 and use["endZoneCounts"] == "ties")):
                x += s
                at.append(x)
        return at
    pair = [[a if a[0] is not None and a[1] is not None else b for a, b in zip(zones[:half], zones[::-1][:half])]]
    left = side(pair[0])
    right = [length - x for x in side(pair[0])]
    gap = min(right) - max(left)
    if gap < 0:
        return None
    n = math.ceil(round(gap / zones[half][1], 9))
    middle = [max(left) + gap * i / n for i in range(1, n)] if n else []
    return sorted({round(x, 6) for x in left + middle + right})


mine, shares, whole = defaultdict(list), defaultdict(float), defaultdict(float)
for bar in read["bars"]:
    run = span[bar["owner"]]["run"]
    # A bar needs only the supports it touches, so the run starts again after an unknown length.
    lo, hi = sorted((bar["from"]["support"], bar["to"]["support"]))
    lo, hi = min(lo, max(0, hi - 1)), hi
    faces = [(None, None)] * lo + layout(run[lo:max(hi, lo + 1)])
    for s in bar["sets"]:
        if s["count"] is None or s["diameter"] is None:
            continue
        if bar["from"]["support"] == bar["to"]["support"]:  # one support only: its own width is enough
            j = bar["from"]["support"]
            w = support_width(span[run[j]]["left"] if j < len(run) else span[run[-1]]["right"])
            both = "mm" in bar["from"] and "mm" in bar["to"]
            faces = {j: (0, w) if w is not None else (0, 0) if both else (None, None)}
        a, b = position(bar["from"], faces, True, s["diameter"]), position(bar["to"], faces, False, s["diameter"])
        if a is not None and b is not None:
            mine[bar["owner"]].append((s["diameter"], s["count"], b - a))
for s in read["spans"]:
    t = s["stirrup"]
    if t and t["diameter"] and s["clear"]["value"] and s["width"] and s["depth"] and all(z[1] for z in t["zones"][: len(t["zones"]) // 2 + 1]):
        at = stirrup_positions(t["zones"], s["clear"]["value"])
        if at:
            mine[s["id"]].append((t["diameter"], len(at), hoop(s["width"]["value"], s["depth"]["value"], t["diameter"])))
            if t["legs"] == 3:
                mine[s["id"]].append((t["diameter"], len(at), single_leg(s["depth"]["value"], t["diameter"])))

# A whole through bar, laid from end to end of its run, against the shares given to its spans.
runs_checked, runs_bad = [], []
for run in {tuple(s["run"]) for s in read["spans"]}:
    faces = layout(run)
    for face in ("top", "bottom"):
        bars = [next((b for b in read["bars"] if b["owner"] == m and b["face"] == face and b["kind"] == "through"), None) for m in run]
        sets = [sorted((x["diameter"], x["count"]) for x in b["sets"]) if b else None for b in bars]
        if len(run) < 2 or None in sum(faces, ()) or None in sets or any(s != sets[0] for s in sets) or any(None in x for x in sets[0]):
            continue
        for d, n in sets[0]:
            full = position(bars[-1]["to"], faces, False, d) - position(bars[0]["from"], faces, True, d)
            split = sum(position(b["to"], faces, False, d) - position(b["from"], faces, True, d) for b in bars)
            app_split = [g["cutLengthMm"] for m in app["members"] if m["id"] in run for g in m["groups"] if g["role"].startswith(f"{face.title()} through") and g["diameterMm"] == d]
            runs_checked.append(run)
            if abs(full - split) > 0.01 or len(app_split) < len(run) or (len(app_split) == len(run) and abs(full - sum(app_split)) > 0.01):
                runs_bad.append(run[0])

agree, bad, only_app, only_b = [], [], [], []
total = defaultdict(float)
for m in app["members"]:
    if m["id"] not in span:
        continue
    left = sorted(mine[m["id"]])
    for g in m["groups"]:
        if g["kg"] is None:
            continue
        hit = next((x for x in left if x[0] == g["diameterMm"] and x[1] == g["bars"] and abs(x[2] - g["cutLengthMm"]) < 0.01 and abs(kg(*x) / g["kg"] - 1) < 0.007), None)
        if hit:
            left.remove(hit)
            agree.append(g["groupId"])
            total[hit[0]] += kg(*hit)
        else:
            only_app.append(g["groupId"])
    only_b += [m["id"]] * len(left)
report = [f"# {config['name']}: independent beam check (Method B)", "", "PRIVATE. Agreement shows the arithmetic is right, not that the drawing was read correctly.", "", f"Groups that agree: {len(agree)}. Only in the app: {len(only_app)}. Only here: {len(only_b)}.", ""]
report += [f"- Not matched: {g}" for g in only_app] + [f"- Only here: {g}" for g in only_b] + ["", "| mm | Method B kg |", "|---:|---:|"] + [f"| {d} | {v:.2f} |" for d, v in sorted(total.items())]
(Path(config["out"]) / "beam_verification.md").write_text("\n".join(report), encoding="utf8")
print("beam groups that agree", count(agree), "| only in the app", count(only_app), only_app[:8], "| only here", count(only_b), only_b[:8])
print("whole bars equal the sum of their shares", count(runs_checked), "| not equal", count(runs_bad), sorted(set(runs_bad)))
same = True
if len(sys.argv) > 2:
    old = {m["id"]: m["kg"] for m in load(sys.argv[2])["members"] if m["id"] not in span}
    new = {m["id"]: m["kg"] for m in app["members"] if m["id"] not in span}
    kind = {m["id"]: m["type"] for m in app["members"]}
    changed = {kind[i] for i in new if old.get(i) != new[i]}
    allowed = set(sys.argv[3].split(",")) if len(sys.argv) > 3 else set()
    same = old.keys() == new.keys() and changed == allowed
    print("footings and columns unchanged:" if not allowed else "only the named types changed:", same, "| changed", sorted(changed), "| members", count(new))
sys.exit(bool(only_app or only_b or runs_bad or not same))
