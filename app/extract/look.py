"""Searches private text files without showing what they say. Use this instead of grep, cat or type (ISS-058).
Usage: python extract/look.py <pattern> <file or folder>...
Prints the file and how many lines match. With --shape it also prints each different line shape: every digit becomes 0 and every
word that holds a digit becomes a mark, so that no size, weight or position is shown."""
import sys
from pathlib import Path
import re
import quiet  # noqa: F401  masks numbers in everything printed below

def shape(line):
    return re.sub(r"\S*\d\S*", "<n>", line.strip())[:160]

args = [a for a in sys.argv[1:] if a != "--shape"]
if len(args) < 2:
    sys.exit(__doc__)
pattern = re.compile(args[0], re.I)
files = [f for a in args[1:] for f in (sorted(Path(a).rglob("*")) if Path(a).is_dir() else [Path(a)]) if f.is_file() and f.suffix in {".md", ".json", ".txt", ".csv", ".py", ".mjs"}]
for f in files:
    hits = [line for line in f.read_text(encoding="utf8", errors="replace").splitlines() if pattern.search(line)]
    if hits:
        print(f.name, quiet.count(hits))
        if "--shape" in sys.argv:
            for s in dict.fromkeys(shape(h) for h in hits):
                print("   ", s)
