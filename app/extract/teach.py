"""Builds the private alphabet locally. Prints character counts only.

Usage: teach.py <drawing.pdf> <labels.json> <alphabet.json> <page> [page ...]
labels.json: [{"page": 2, "box": [x0, y0, x1, y1], "text": "..."}]  display coordinates, a few cells typed by a person.
Remaining letters are learnt from common drawing words and from numbered marks (F1, F2, ...).
"""
import json
import re
import sys

import pypdfium2 as pdfium

from reader import Alphabet, centre, shapes
from rules import fold
from strokes import PageMap, characters, phrases, read_strokes

WORDS = [
    "SOLID", "LEGGED", "C/C-3LEGGED", "THROUGH", "BENT", "SCHEDULE", "FOOTING", "COLUMN", "SECTION", "GROUND", "FLOOR",
    "FIRST", "FOUNDATION", "TIE", "BEAM", "STEEL", "RING", "SIZE", "DEPTH", "MARK", "EXCAVATION", "CONC.", "BOTTOM", "BARS",
    "TOPBARSOFBEAM", "BOTTOMBARSOFBEAM", "LAPSPLICEINBEAM", "COLUMNSCHEDULE", "GROUNDFLOORCOLUMN", "FIRSTFLOORCOLUMN",
    "FOUNDATIONTOTIEBEAM", "SCHEDULEOFISOLATEDFOOTING", "EXTRABARS", "SHAPE", "L-SHAPE", "VERTICALSTEEL", "STIRRUPS(RINGS)",
    "GENERALNOTES", "COLUMNNOTES", "FOUNDATIONPLAN", "BEAMDEPTH", "PLINTH",
]


def learn_words(alphabet, found):
    """A word is recognised when most letters already match; its unknown letters are then learnt."""
    added = 0
    for samples in found:
        read = [alphabet.read(s) for s in samples]
        fits = []
        for word in WORDS:
            if len(word) == len(read) and len(word) >= 4:
                agree = sum(fold(r[0]) == fold(c) for r, c in zip(read, word))
                if agree >= max(3, 0.6 * len(word)):
                    fits.append((agree, word))
        fits.sort(reverse=True)
        if fits and (len(fits) == 1 or fits[0][0] > fits[1][0]):
            for r, s, c in zip(read, samples, fits[0][1]):
                if not r[2] or r[0] == "?" or fold(r[0]) != fold(c):
                    added += alphabet.learn(c, s)
    return added


def learn_marks(alphabet, page_phrases, letter, last):
    """A left-aligned column of marks numbered 1..last teaches the letter and all ten digits."""
    columns = {}
    for phrase in page_phrases:
        if 2 <= len(phrase) <= 3:
            columns.setdefault(round(phrase[0][0][0] / 6), []).append(phrase)
    added = 0
    for key, column in columns.items():
        column = sorted(column + columns.get(key + 1, []), key=lambda p: p[0][0][1])
        for start in range(len(column) - last + 1):
            run = column[start : start + last]
            if [len(p) for p in run] != [len(f"{letter}{i}") for i in range(1, last + 1)]:
                continue
            samples = [shapes(p) for p in run]
            if None in samples:
                continue
            heads = [alphabet.read(row[0]) for row in samples]
            if letter in alphabet.samples and sum(fold(h[0]) == fold(letter) for h in heads) < 0.9 * last:
                continue  # another series of marks, e.g. C1..C14 when looking for F1..F14
            pairs = [(s, c) for i, row in enumerate(samples, 1) for s, c in zip(row, f"{letter}{i}")]
            known = [(alphabet.read(s), c) for s, c in pairs if c.isdigit() and c in alphabet.samples]
            if known and sum(fold(r[0]) == fold(c) for r, c in known) >= 0.9 * len(known):
                for s, c in pairs:
                    added += alphabet.learn(c, s)
                return added
    return added


def main():
    pdf, labels_path, out = sys.argv[1:4]
    pages = [int(p) for p in sys.argv[4:]]
    alphabet = Alphabet()
    with open(labels_path, encoding="utf-8") as f:
        labels = json.load(f)
    doc = pdfium.PdfDocument(pdf)
    found, marks, used = [], {}, 0
    for number in pages:
        page = doc[number - 1]
        small, _ = read_strokes(page, PageMap(page))
        page.close()
        for label in (x for x in labels if x["page"] == number):
            x0, y0, x1, y1 = label["box"]
            inside = [s for s in small if x0 <= s[0][0] and s[0][2] <= x1 and y0 <= s[0][1] and s[0][3] <= y1]
            cell = phrases(characters(inside), gap=30)
            samples = shapes(cell[0]) if len(cell) == 1 else None
            if samples and len(samples) == len(label["text"]):
                used += 1
                for s, c in zip(samples, label["text"]):
                    alphabet.learn(c, s)
        page_phrases = phrases(characters(small))
        marks[number] = [p for p in page_phrases if len(p) <= 3]
        found += [s for s in map(shapes, page_phrases) if s and len(s) >= 4]
    print("labelled cells used:", used, "of", len(labels))
    for _ in range(5):
        added = learn_words(alphabet, found)
        for number in pages:
            for letter, last in (("F", 14), ("C", 19)):
                added += learn_marks(alphabet, marks[number], letter, last)
        print("shapes learnt this pass:", added, "alphabet size:", len(alphabet.samples))
        if not added:
            break
    alphabet.save(out)
    have = "".join(sorted(alphabet.samples))
    print("characters:", have, "refused as already another character:", alphabet.refused)
    print("digits missing:", re.sub(f"[{re.escape(have)}]", "", "0123456789") or "none")


if __name__ == "__main__":
    main()
