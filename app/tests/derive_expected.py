"""Expected synthetic quantities, worked out without the app's code or formulas.

Bars are placed one at a time on a line until the far end is reached, so no rounding formula is shared with the engine.
Lengths follow the bar path side by side. Exact fractions, no floats until printing.
Run: python tests/derive_expected.py
"""
from fractions import Fraction as F


def place(length, gap):
    """Bars needed so no gap exceeds `gap` over `length`, both ends included."""
    bars, reached = 1, 0
    while reached < length:
        reached += gap
        bars += 1
    return bars


def zones(*spans):
    # each later zone starts on the previous zone's last bar
    return sum(place(length, gap) for length, gap in spans) - (len(spans) - 1)


def kg(bars, cut_mm, d):
    return F(bars * cut_mm, 1000) * F(d * d, 162)


def footing(gap):
    side = 2000 - 50 - 50
    first, last = 50 + 6, 2000 - 50 - 6  # bar centres
    return 2 * kg(place(last - first, gap), side, 12)


def ring(b, h):  # four sides, two hooks, bends taken off
    return b + h + b + h + 80 + 80 - 60


tie_places = zones((600, 100), (3000 - 1200, 200), (600, 100))
column = {
    "main20": kg(4, 3000 + 800, 20), "main16": kg(4, 3000 + 640, 16),
    "ties": kg(tie_places, ring(220, 420), 8), "links": kg(tie_places, 220 + 160 - 40, 8),
}


def stirrups(span, rings):
    return kg(rings * zones((800, 100), (span - 100 - 1600, 200), (800, 100)), ring(250, 400), 8)


b1 = {"bottom": kg(2, 300 + 4000 + 300, 16), "stirrups": stirrups(4000, 2),
      "top": kg(2, 500 + 4000 + 300 + 3000 + 500, 16), "extra": kg(2, 1000 + 300 + 750, 20)}
b2 = {"bottom": kg(2, 300 + 3000 + 300, 16), "stirrups": stirrups(3000, 1)}

for gap in (150, 125, 100):
    print("footing", gap, float(footing(gap)))
print("initial", float(3 * footing(150) + footing(125)), "corrected", float(3 * footing(100) + footing(125)))
for name, groups in (("C1", column), ("B1", b1), ("B2", b2)):
    print(name, {k: round(float(v), 6) for k, v in groups.items()}, "total", round(float(sum(groups.values())), 6))
print("ties", tie_places, "B1 positions", zones((800, 100), (2300, 200), (800, 100)))
