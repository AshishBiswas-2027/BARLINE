"""Reads stroke lettering by comparing each character's shape with labelled samples.

No OCR engine or model. The labelled samples ("alphabet") come from a drawing, so they are
private data and are passed in as a file; see teach.py.
"""
import json

from rules import fold, parse
from strokes import PageMap, bounds, characters, phrases, read_strokes, turn, unturn

VERSION = "vector-1"
CAP_HEIGHT = 7.0  # every phrase is scaled to this capital height before comparison
HYPHEN = 5.0
SPACING = 0.5  # scaled points between samples along a stroke
GAP_RATIO = 1.5
ACCEPT, GIVE_UP = 0.45, 0.9  # mean shape distance in scaled points


def shape(char, baseline, scale):
    box, paths = char
    middle = (box[1] + box[3]) / 2
    if 0.93 < (box[3] - box[1]) * scale / CAP_HEIGHT < 1.15 and abs(box[3] - baseline) * scale < 1.5:
        baseline = box[3]  # full-height characters stand on their own bottom edge
    elif (box[3] - box[1]) * scale <= 0.93 * CAP_HEIGHT and abs((middle - baseline) * scale + CAP_HEIGHT / 2) < 2:
        baseline = middle + CAP_HEIGHT / 2 / scale  # mid-height symbols (+ -) sit slightly differently from line to line
    points = {}
    if (box[3] - box[1]) * scale < 0.4 and 2 < (box[2] - box[0]) * scale < 7:
        wide = HYPHEN / (box[2] - box[0])  # hyphens differ only in length between fonts
        paths, box = [[(box[0] + (x - box[0]) * wide / scale, y) for x, y in path] for path in paths], (box[0], box[1], box[0] + HYPHEN / scale, box[3])
    for path in paths:
        for (x1, y1), (x2, y2) in zip(path, path[1:]):
            # even spacing, so a line drawn as one segment matches the same line drawn as several
            steps = max(1, round((abs(x2 - x1) + abs(y2 - y1)) * scale / SPACING))
            for k in range(steps + 1):
                x, y = x1 + (x2 - x1) * k / steps - box[0], y1 + (y2 - y1) * k / steps - baseline
                cell = (round(x * scale / SPACING), round(y * scale / SPACING))
                points.setdefault(cell, (round(x * scale, 1), round(y * scale, 1)))
    return tuple(sorted(points.values())), (box[2] - box[0]) * scale, (box[3] - box[1]) * scale


def distance(a, b, limit=9.0):
    """Symmetric mean nearest-point distance (root mean square). Stops early once it must exceed the limit."""
    worst = 0.0
    for p, q in ((a, b), (b, a)):
        total, stop = 0.0, limit * limit * len(p)
        for x, y in p[::3] + p[1::3] + p[2::3]:  # spread out, so mismatches show up quickly
            total += min([(x - u) ** 2 + (y - v) ** 2 for u, v in q])
            if total > stop:
                return 9.0
        worst = max(worst, total / len(p))
    return worst**0.5


def widest_gap(a, b):
    """Largest nearest-point distance: one missing stroke (6 against 8) shows here even when the average hides it."""
    return max(min((x - u) ** 2 + (y - v) ** 2 for u, v in q) for p, q in ((a, b), (b, a)) for x, y in p) ** 0.5


def shapes(phrase):
    heights = sorted(c[0][3] - c[0][1] for c in phrase)
    if heights[-1] <= 3:
        return None
    tall = [h for h in heights if h > 0.6 * heights[-1]]
    height = tall[len(tall) // 2]
    if not 3 < height < 13:
        return None
    baselines = sorted(c[0][3] for c in phrase if c[0][3] - c[0][1] > 0.6 * heights[-1])
    baseline = baselines[len(baselines) // 2]
    return [shape(c, baseline, CAP_HEIGHT / height) for c in phrase]


class Alphabet:
    def __init__(self, samples=None):
        self.samples = samples or {}
        self.seen, self.gaps, self.refused = {}, {}, 0

    @classmethod
    def load(cls, path):
        with open(path, encoding="utf-8") as f:
            return cls({k: [(tuple(map(tuple, p)), w, h) for p, w, h in v] for k, v in json.load(f).items()})

    def save(self, path):
        with open(path, "w", encoding="utf-8") as f:
            json.dump(self.samples, f)

    def learn(self, label, sample, limit=6):
        if label.isalnum() and not 0.88 < sample[2] / CAP_HEIGHT < 1.15:
            return False  # wrong size: joined to something else, or lower case
        for other, known in self.samples.items():
            if fold(other) != fold(label) and any(distance(sample[0], k[0], 0.35) < 0.35 for k in known):
                self.refused += 1  # this shape already belongs to a different character
                return False
        known = self.samples.setdefault(label, [])
        if len(known) < limit and all(distance(sample[0], k[0]) > 0.12 for k in known):
            known.append(sample)
            return True
        return False

    def ranked(self, sample):
        """Nearest distance per look-alike class. Only samples learnt since the last call are compared."""
        points, w, h = sample
        counts, best = self.seen.setdefault(sample, ({}, {}))
        for label, known in self.samples.items():
            done = counts.get(label, 0)
            for p, kw, kh in known[done:]:
                if abs(kw - w) < 1.6 and abs(kh - h) < 1.6:
                    key = fold(label)
                    # a class further away than this can never affect the result, so stop measuring it early
                    useful = max(0.6, 1.3 * min((b[0] for b in best.values()), default=GIVE_UP) + 0.05)
                    d = distance(points, p, min(useful, best.get(key, (GIVE_UP, ""))[0]))
                    if d < best.get(key, (GIVE_UP, ""))[0]:
                        best[key] = (d, label)
            counts[label] = len(known)
        return sorted(best.values())

    def gap(self, sample, label):
        """Smallest widest-gap between a shape and the samples of one look-alike class."""
        key = (sample, fold(label))
        if key not in self.gaps:
            near = [k for name, known in self.samples.items() if fold(name) == key[1] for k in known]
            self.gaps[key] = min(widest_gap(sample[0], k[0]) for k in near if abs(k[1] - sample[1]) < 1.6 and abs(k[2] - sample[2]) < 1.6)
        return self.gaps[key]

    def read(self, sample, digits_only=False):
        """Returns (label, distance, certain). Certain = clearly nearer than any different-looking character.

        digits_only: the notation already requires a digit here, so only other digits compete.
        """
        ranked = self.ranked(sample)
        if digits_only:
            ranked = [r for r in ranked if fold(r[1]).isdigit()]
        if not ranked:
            return "?", 9.0, False
        d, label = ranked[0]
        clear = len(ranked) == 1 or ranked[1][0] > d * 1.3 + 0.05
        if clear and len(ranked) > 1 and ranked[1][0] < 0.6 or not clear:
            clear = self.gap(sample, ranked[1][1]) > GAP_RATIO * self.gap(sample, label) + 0.1
        return label, d, d <= ACCEPT and clear

def split_points(text):
    """Neighbouring callouts can run together; cut after a complete stirrup note."""
    cuts, folded = [], fold(text)
    for end in ("LEGGE0", "C/C"):
        i = folded.find(end)
        while i >= 0:
            j = i + len(end)
            if j < len(folded) and folded[j].isdigit() and folded[j : j + 1] != "-":
                cuts.append(j)
            i = folded.find(end, j)
    return sorted(set(cuts))


class PageReader:
    """All phrases on one page, with display boxes and PDF evidence boxes."""

    def __init__(self, page, alphabet):
        self.map = PageMap(page)
        small, self.lines = read_strokes(page, self.map)
        self.ticks = [b for b, p in small if len(p) == 2 and b[2] - b[0] < 0.7 and b[3] - b[1] > 3]
        self.phrases = []
        used = set()  # strokes already read horizontally are not tried again as vertical text
        for turned in (False, True):
            strokes = turn([s for s in small if id(s[1]) not in used]) if turned else small
            for phrase in phrases(characters(strokes)):
                samples = shapes(phrase)
                if samples is None:
                    continue
                results = [alphabet.read(s) for s in samples]
                known = sum(r[0] != "?" for r in results)
                if known * 2 < len(results) or not any(r[0].isalnum() for r in results):
                    continue
                if not turned and len(results) > 1 and known * 10 >= len(results) * 7:
                    used.update(id(path) for char in phrase for path in char[1])
                text = "".join(r[0] for r in results)
                start = 0
                for cut in split_points(text) + [len(text)]:
                    part = slice(start, cut)
                    box = bounds([c[0] for c in phrase[part]])
                    self._add(text[part], [r[2] for r in results[part]], box, turned, samples[part], alphabet)
                    start = cut

    def _add(self, text, certain, box, turned, samples, alphabet):
        parsed = parse(text)
        if parsed:
            # fixed letters (TOR, C/C) are confirmed by the notation itself; every digit must stand on its own
            certain = [alphabet.read(s, digits_only=True)[::2] == (c, True) if fold(c).isdigit() else True for c, s in zip(text, samples)]
        self.phrases.append(
            {
                "text": text,
                "certain": all(certain),
                "kind": parsed[0] if parsed else None,
                "value": parsed[1] if parsed else None,
                "failed": parsed[2] if parsed else [],
                "turned": turned,
                "box": unturn(box) if turned else box,
                "rect": self.map.pdf_rect(unturn(box) if turned else box),
                "size": box[3] - box[1],
                "samples": samples,
            }
        )

    def of(self, *kinds, turned=False):
        return [p for p in self.phrases if p["kind"] in kinds and p["turned"] is turned]


def centre(p):
    b = p["box"]
    return (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
