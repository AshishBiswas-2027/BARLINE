"""Tie and hook lengths found by walking the bar centre line, without the app's formulas.

The bar is drawn as straight moves and 0.001-degree turns. The outside size is then read back from the drawn path, so a
wrong corner allowance shows up as a wrong tie size. Also compares the result with the allowances in IS 2502:1963.
Run: python tests/derive_bends.py
"""
from math import cos, radians, sin


def walk(moves):
    """moves: ('go', mm) or ('turn', degrees, centre-line radius). Returns the length and the points passed."""
    x = y = heading = length = 0.0
    points = [(x, y)]
    for kind, amount, *radius in moves:
        steps, step = (1, amount) if kind == "go" else (int(amount * 1000), 2 * radius[0] * sin(radians(0.0005)))
        for _ in range(steps):
            if kind == "turn":
                heading += radians(0.0005)
            x, y, length = x + step * cos(heading), y + step * sin(heading), length + step
            if kind == "turn":
                heading += radians(0.0005)
            points.append((x, y))
    return length, points


def reach(points, axis):
    values = [p[axis] for p in points]
    return max(values) - min(values)


def tie(width, depth, d, r, tail, hook=135):
    """Two hooks at one corner. The sides are found by search: lengthen each until the drawn ring has the right outside size."""
    mid = r + d / 2
    ring = lambda a, b: [("go", a), ("turn", 90, mid), ("go", b), ("turn", 90, mid), ("go", a), ("turn", 90, mid), ("go", b), ("turn", 90, mid)]
    _, points = walk(ring(100, 100))
    a, b = 100 + width - (reach(points, 0) + d), 100 + depth - (reach(points, 1) + d)
    _, points = walk(ring(a, b))
    assert abs(reach(points, 0) + d - width) < 0.01 and abs(reach(points, 1) + d - depth) < 0.01
    return walk([("go", tail), ("turn", hook, mid), ("go", b), ("turn", 90, mid), ("go", a), ("turn", 90, mid), ("go", b), ("turn", 90, mid), ("go", a), ("turn", hook, mid), ("go", tail)])[0]


def end(angle, d, r, tail):
    """Extra length of one bent end, beyond the outside face of the bend."""
    straight = 1000
    length, points = walk([("go", straight), ("turn", angle, r + d / 2), ("go", tail)])
    outside = max(p[0] for p in points) + d / 2 if angle >= 90 else None
    return length - outside


if __name__ == "__main__":
    print("closed tie 220 x 420, 8 mm, r 16, tail 80:", round(tie(220, 420, 8, 16, 80), 3))
    print("closed tie 236 x 436, 8 mm, r 16, tail 80 (cover to main bar):", round(tie(236, 436, 8, 16, 80), 3))
    print("closed tie 250 x 400, 8 mm, r 32, tail 65:", round(tie(250, 400, 8, 32, 65), 3))
    print("link 220, 8 mm, r 16, tail 80, 135 and 90:", round(220 + end(135, 8, 16, 80) + end(90, 8, 16, 80), 3))
    print("bar 1900, 12 mm, r 24, legs 300 outside:", round(1900 + 2 * end(90, 12, 24, 300 - 24 - 12), 3))
    print("sensitivity: ONE 8 mm tie, 220 x 420 outside, invented; not a figure for any whole BOQ")
    base = 2 * (220 + 420) + 2 * 80 - 96  # two hooks of 10 diameters, less 12 diameters
    for name, mm in (("stated hooks 10d, less 12d", base), ("tail 65, r 16", tie(220, 420, 8, 16, 65)),
                     ("IS 2502 formula, inside sizes", 2 * (204 + 404) + 24 * 8), ("tail 80, r 16", tie(220, 420, 8, 16, 80)),
                     ("tail 80, r 32", tie(220, 420, 8, 32, 80)), ("WRONG: IS 2502 formula on outside sizes", 2 * (220 + 420) + 24 * 8)):
        print(f"  {name}: {mm:.0f} mm, {100 * (mm / base - 1):+.1f}%")
    print("IS 2502 comparison, all in bar diameters, inside radius k x d")
    # Table VIII gives inside sizes A and E; outside sizes are 2d larger, so 2(A+E) = outside perimeter - 8d.
    inside = lambda hook: tie(40, 60, 1, 2, 8, hook) - (2 * (40 + 60) - 8)
    print("  tie, 135 hooks, 8d tail, k=2:", round(inside(135), 2), "(table 24)")
    print("  tie, 90 hooks,  8d tail, k=2:", round(inside(90), 2), "(table 20)")
    for k, hook, bend in ((2, 9, 5), (3, 11, 5.5), (4, 13, 6), (6, 17, 7)):
        print(f"  k={k}: hook {end(180, 1, k, 4):.2f} (table {hook}), bend {end(90, 1, k, 4):.2f} (table {bend})")
