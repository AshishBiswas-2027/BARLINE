"""Blocks private numbers from the terminal, where an AI service can read them. Import first in scripts that open private files.

Default is to hide: every number is masked. The only way to show one is to hand over the things to be counted:
count(items) and tally(labels) do the counting here. A number handed to count() stays hidden, so a size, position or
weight cannot be shown by mistake (ISS-035). Marks such as F9 stay readable.
"""
import re
import sys
from collections import Counter

NUMBER = re.compile(r"(?<![A-Za-z\d.-])\d[\d.,]*|(?<=[@x×+/=-])\d[\d.,]*")


def count(items):
    """How many things there are: members, tests, problems. Takes the things (list, set, dict), never a number."""
    return f"\x02{len(items)}\x03" if hasattr(items, "__len__") and not isinstance(items, str) else "#"


def tally(labels):
    """'label: how many' for each different label. Numbers inside the labels are masked."""
    return ", ".join(f"{k}: \x02{n}\x03" for k, n in Counter(list(labels)).most_common())


def mask(text):
    return "".join(p[1:-1] if p.startswith("\x02") else NUMBER.sub("#", p) for p in re.split("(\x02[^\x03]*\x03)", text))


class Quiet:
    def __init__(self, stream):
        self.stream = stream

    def write(self, text):
        self.stream.write(mask(text))
        return len(text)

    def __getattr__(self, name):
        return getattr(self.stream, name)


if not isinstance(sys.stdout, Quiet):
    sys.stdout, sys.stderr = Quiet(sys.stdout), Quiet(sys.stderr)
