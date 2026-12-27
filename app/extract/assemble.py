"""Combines per-sheet results into one private project file (version 1, see app/src/model/project.ts).

Usage: assemble.py <project.json> <source-id>=<drawing.pdf> [...] -- <sheet.json> [...]
Prints counts only.
"""
import hashlib
import json
import os
import sys


def main():
    target, rest = sys.argv[1], sys.argv[2:]
    cut = rest.index("--")
    sources = {}
    for item in rest[:cut]:
        name, path = item.split("=", 1)
        with open(path, "rb") as f:
            digest = hashlib.file_digest(f, "sha256").hexdigest()
        sources[name] = {"id": name, "sha256": digest, "fileName": os.path.basename(path), "sheets": []}
    project = {"version": 1, "name": "Private estimate", "synthetic": False, "sources": list(sources.values()),
               "types": [], "members": [], "groups": [], "fields": [], "links": []}
    for path in rest[cut + 1 :]:
        with open(path, encoding="utf-8") as f:
            part = json.load(f)
        project["types"] += part["types"]
        project["members"] += part["members"]
        project["fields"] += part["fields"]
        source = sources[part["run"]["source"]]
        if part["run"]["page"] not in [s["page"] for s in source["sheets"]]:
            # sheet number and revision are read from the title block by a person in the next step
            source["sheets"].append({"page": part["run"]["page"], "sheet": f"page {part['run']['page']}", "revision": "not recorded"})
    with open(target, "w", encoding="utf-8") as f:
        json.dump(project, f)
    print({k: len(v) for k, v in project.items() if isinstance(v, list)})


if __name__ == "__main__":
    main()
