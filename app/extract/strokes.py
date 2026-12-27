"""PDF geometry: read vector strokes, group them into characters and phrases.

Contains no drawing data. Coordinates: "display" is the page as shown (y down);
evidence boxes are converted back to unrotated PDF points (y up), as PDF.js expects.
"""
import collections
import ctypes
from ctypes import byref, c_float, c_int, wintypes

import pypdfium2.raw as raw

MAX_STROKE = 13.0  # points; longer strokes are drawing lines, not lettering (large titles have 11-12 point uprights)


def peak_mb():
    """Peak working set of this process in MB (Windows)."""
    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
            (n, ctypes.c_size_t) for n in ("peak", "ws", "a", "b", "c", "d", "e", "f")
        ]

    k = ctypes.windll.kernel32
    k.GetCurrentProcess.restype = wintypes.HANDLE
    k.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    c = Counters()
    c.cb = ctypes.sizeof(c)
    k.K32GetProcessMemoryInfo(k.GetCurrentProcess(), byref(c), c.cb)
    return round(c.peak / 2**20)


class PageMap:
    """Linear map between PDF points and display points, including page rotation."""

    def __init__(self, page):
        self.width, self.height = page.get_size()
        sx, sy = 100000 / self.width, 100000 / self.height

        def device(x, y):
            dx, dy = c_int(), c_int()
            raw.FPDF_PageToDevice(page.raw, 0, 0, 100000, 100000, 0, x, y, byref(dx), byref(dy))
            return dx.value / sx, dy.value / sy

        (self.e, self.f), (ax, ay), (bx, by) = device(0, 0), device(1000, 0), device(0, 1000)
        self.a, self.b = round((ax - self.e) / 1000, 3), round((ay - self.f) / 1000, 3)
        self.c, self.d = round((bx - self.e) / 1000, 3), round((by - self.f) / 1000, 3)

    def display(self, x, y):
        return self.a * x + self.c * y + self.e, self.b * x + self.d * y + self.f

    def pdf(self, x, y):
        x, y, det = x - self.e, y - self.f, self.a * self.d - self.b * self.c
        return (self.d * x - self.c * y) / det, (self.a * y - self.b * x) / det

    def pdf_rect(self, box, pad=1.5):
        (x0, y0), (x1, y1) = self.pdf(box[0] - pad, box[1] - pad), self.pdf(box[2] + pad, box[3] + pad)
        return [round(v, 1) for v in (min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))]


def bounds(boxes):
    return (min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes))


def read_strokes(page, page_map):
    """Returns (lettering strokes, long lines). Each stroke is (box, points)."""
    small, lines = [], []
    x, y = c_float(), c_float()
    for obj in page.get_objects(filter=[raw.FPDF_PAGEOBJ_PATH], max_depth=4):
        m = obj.get_matrix()
        points = []
        for i in range(raw.FPDFPath_CountSegments(obj.raw)):
            raw.FPDFPathSegment_GetPoint(raw.FPDFPath_GetPathSegment(obj.raw, i), byref(x), byref(y))
            points.append(page_map.display(m.a * x.value + m.c * y.value + m.e, m.b * x.value + m.d * y.value + m.f))
        if len(points) < 2:
            continue
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        box = (min(xs), min(ys), max(xs), max(ys))
        if box[2] - box[0] <= MAX_STROKE and box[3] - box[1] <= MAX_STROKE:
            small.append((box, points))
        elif len(points) == 2:
            lines.append(box)
    return small, lines


def turn(strokes):
    """Turn text that reads bottom-to-top so that it reads left-to-right."""
    return [((-b[3], b[0], -b[1], b[2]), [(-y, x) for x, y in p]) for b, p in strokes]


def unturn(box):
    return (box[1], -box[2], box[3], -box[0])


def characters(strokes, gap=0.35, cell=12.0):
    """Join touching strokes into characters."""
    parent = list(range(len(strokes)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    grid = collections.defaultdict(list)
    for i, (b, _) in enumerate(strokes):
        for gx in range(int(b[0] // cell), int((b[2] + gap) // cell) + 1):
            for gy in range(int(b[1] // cell), int((b[3] + gap) // cell) + 1):
                for j in grid[gx, gy]:
                    o = strokes[j][0]
                    if b[0] - o[2] <= gap and o[0] - b[2] <= gap and b[1] - o[3] <= gap and o[1] - b[3] <= gap:
                        parent[root(i)] = root(j)
                grid[gx, gy].append(i)
    groups = collections.defaultdict(list)
    for i in range(len(strokes)):
        groups[root(i)].append(strokes[i])
    out = []
    for members in groups.values():
        box = bounds([s[0] for s in members])
        w, h = box[2] - box[0], box[3] - box[1]
        bullet = 1 < w < 4 and 1 < h < 4
        if w <= 13 and h <= 13 and not bullet:
            out.append((box, [s[1] for s in members]))
    return out


def phrases(chars, gap=None, cell=20.0):
    """Chain characters into left-to-right phrases on a shared line. The gap allowed grows with letter height."""
    reach = gap or 16.0
    grid = collections.defaultdict(list)
    for i, (b, _) in enumerate(chars):
        grid[int(b[0] // cell), int((b[1] + b[3]) / 2 // cell)].append(i)
    following, preceded = {}, set()
    for i, (b, _) in enumerate(chars):
        cy, best = (b[1] + b[3]) / 2, None
        for gx in range(int(b[0] // cell), int((b[2] + reach) // cell) + 1):
            for gy in range(int((cy - 3) // cell), int((cy + 3) // cell) + 1):
                for j in grid[gx, gy]:
                    o = chars[j][0]
                    allowed = gap or min(reach, 1.6 * max(b[3] - b[1], o[3] - o[1], 5))
                    if j != i and o[0] > b[0] and -0.5 <= o[0] - b[2] <= allowed and abs((o[1] + o[3]) / 2 - cy) < 2.6:
                        if best is None or o[0] < chars[best][0][0]:
                            best = j
        if best is not None and best not in preceded:
            following[i] = best
            preceded.add(best)
    out = []
    for i in range(len(chars)):
        if i not in preceded:
            chain = [i]
            while chain[-1] in following:
                chain.append(following[chain[-1]])
            out.append([chars[k] for k in chain])
    return out
