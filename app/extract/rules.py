"""Reinforcement notation rules. They accept or flag a reading; they never repair it."""
import re

DIAMETERS = {8, 10, 12, 16, 20, 25, 32}

# Shapes that look the same in stroke lettering share one symbol, so telling them apart is never a guess.
LOOKALIKES = str.maketrans("ODISxo", "0015X0")


def fold(text):
    return text.translate(LOOKALIKES)


BARS = re.compile(r"\+?(\d{1,2})-(\d{1,2})((?:\+\d{1,2}-\d{1,2})*)T0R(BENT|THR0UGH)?")
SPACED = re.compile(r"(\d{1,2})T0R@(\d{2,3})C/C(?:-?(\d)-?LEGGE0)?")
ZONED = re.compile(
    r"(\d{1,2})T0R(\d{1,2})@(\d{2,3})\+(?:(\d{1,2})@(\d{2,3})\+)?@(\d{2,3})\+(?:(\d{1,2})@(\d{2,3})\+)?(\d{1,2})@(\d{2,3})C/C"
    r"(?:-?(\d)-?LEGG?E?0)?"
)
SIZE = re.compile(r"(\d{3,4})X(\d{3,4})")
DEPTH = re.compile(r"(\d{3,4})50L10")
SETS = re.compile(r"(\d)5ET5?\+(\d)L1NK5?")
DIMENSION = re.compile(r"\d{2,5}")


def parse(text):
    """Returns (kind, value, failed checks) or None when the text is not a known notation."""
    text = fold(text)
    m = BARS.fullmatch(text)
    if m:
        pairs = [(int(n), int(d)) for n, d in re.findall(r"(\d{1,2})-(\d{1,2})", text)]
        failed = [] if all(d in DIAMETERS and 1 <= n <= 24 for n, d in pairs) else ["diameter or count not allowed"]
        return "bars", "+".join(f"{n}-{d}" for n, d in pairs) + (f" {m[4].replace(chr(48), chr(79))}" if m[4] else ""), failed
    m = SPACED.fullmatch(text)
    if m:
        return "spacing", f"{m[1]}@{m[2]}" + (f" {m[3]}-legged" if m[3] else ""), _steel(int(m[1]), [int(m[2])])
    m = ZONED.fullmatch(text)
    if m:
        spacings = [int(m[i]) for i in (3, 5, 6, 8, 10) if m[i]]
        failed = _steel(int(m[1]), spacings)
        if (m[2], m[3], m[4], m[5]) != (m[9], m[10], m[7], m[8]):
            failed.append("end zones differ")
        return "zones", text.replace("T0R", " ").replace("LEGGE0", "legged"), failed
    m = SIZE.fullmatch(text)
    if m:
        return "size", f"{m[1]}x{m[2]}", _length(int(m[1])) + _length(int(m[2]))
    m = DEPTH.fullmatch(text)
    if m:
        return "depth", int(m[1]), _length(int(m[1]))
    m = SETS.fullmatch(text)
    if m:
        return "sets", f"{m[1]}+{m[2]}", []
    if DIMENSION.fullmatch(text):
        return "dimension", int(text), _length(int(text))
    return None


def _steel(diameter, spacings):
    failed = [] if diameter in DIAMETERS else ["diameter not allowed"]
    return failed + ([] if all(50 <= s <= 300 and s % 5 == 0 for s in spacings) else ["spacing out of range"])


def _length(value):
    return [] if value % 5 == 0 and value >= 50 else ["length not a multiple of 5 mm"]
