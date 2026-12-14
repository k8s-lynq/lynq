#!/usr/bin/env python3
"""Count style tells in Lynq's prose: em-dashes and the phrases listed in patterns.json.

It is a pointer, not a judge. A hit is a place to read; a clean file can still read badly, and
some hits are fine where they stand (a quoted error message, a real "not X but Y" contrast).

Code is skipped: fenced blocks, inline `code`, HTML/MDX comments, MDX import/export lines, and
in .ts/.tsx files everything except string literals and JSX text.

Usage (from the repo root):
  python3 .claude/skills/lynq-writing-style/scripts/check_style.py            # all covered files
  python3 .claude/skills/lynq-writing-style/scripts/check_style.py FILE...    # these files only
  ... --hits              print every hit with its line
  ... --write-baseline    store per-file counts in baseline.json (next to this script's parent)
  ... --compare           print the change against baseline.json
"""

from __future__ import annotations

import argparse
import glob
import json
import os
import re
import sys

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATTERNS_FILE = os.path.join(SKILL_DIR, "patterns.json")
BASELINE_FILE = os.path.join(SKILL_DIR, "baseline.json")

# The files the skill covers. Keep in step with SKILL.md "Which files".
COVERED = [
    "README.md",
    "CHANGELOG.md",
    "CONTRIBUTING.md",
    "chart/*.md",
    "dashboard/README.md",
    "killercoda/**/*.md",
    "website/content/**/*.md",
    "website/content/**/*.mdx",
    "website/CONTENT.md",
    "website/POSITIONING.md",
    "website/IA.md",
    "website/README.md",
    "website/app/(en)/(home)/page.tsx",
    "website/lib/shared.ts",
]
# Generated pages: change their source instead (CONTENT.md "Reference").
EXCLUDED_DIRS = ("website/content/docs/reference/",)


def covered_files() -> list[str]:
    files: set[str] = set()
    for pattern in COVERED:
        for path in glob.glob(pattern, recursive=True):
            if os.path.isfile(path) and not path.startswith(EXCLUDED_DIRS):
                files.add(path)
    return sorted(files)


def blank(match: re.Match) -> str:
    """Replace a span with spaces, keeping newlines so line numbers stay right."""
    return re.sub(r"[^\n]", " ", match.group(0))


def prose_of_markdown(text: str) -> str:
    # Fences may be indented (code under a list item); the closing fence has the same indent.
    text = re.sub(r"^([ \t]*)(```|~~~).*?^\1\2[^\n]*$", blank, text, flags=re.S | re.M)
    text = re.sub(r"<!--.*?-->", blank, text, flags=re.S)
    text = re.sub(r"\{/\*.*?\*/\}", blank, text, flags=re.S)
    text = re.sub(r"^(import|export) .*$", blank, text, flags=re.M)
    text = re.sub(r"`[^`\n]+`", blank, text)
    return text


STRING_OR_JSX = re.compile(
    r"""'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`|>([^<>{}]+)<""", re.S
)


def prose_of_ts(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", blank, text, flags=re.S)
    text = re.sub(r"(?<![:'\"])//[^\n]*", blank, text)
    out = [c if c == "\n" else " " for c in text]
    for m in STRING_OR_JSX.finditer(text):
        start, end = (m.start(1), m.end(1)) if m.group(1) is not None else (m.start(), m.end())
        out[start:end] = text[start:end]
    return "".join(out)


def load_patterns() -> list[dict]:
    with open(PATTERNS_FILE, encoding="utf-8") as fh:
        groups = json.load(fh)["groups"]
    compiled = []
    for group in groups:
        flags = 0 if group.get("caseSensitive") else re.I
        for pattern in group["patterns"]:
            compiled.append({"group": group["id"], "re": re.compile(pattern, flags), "src": pattern})
    return compiled


def scan(path: str, patterns: list[dict]) -> tuple[dict[str, int], list[tuple[int, str, str]]]:
    with open(path, encoding="utf-8") as fh:
        raw = fh.read()
    prose = prose_of_ts(raw) if path.endswith((".ts", ".tsx")) else prose_of_markdown(raw)
    counts: dict[str, int] = {}
    hits: list[tuple[int, str, str]] = []
    lines = prose.split("\n")
    for lineno, line in enumerate(lines, 1):
        for p in patterns:
            for m in p["re"].finditer(line):
                counts[p["group"]] = counts.get(p["group"], 0) + 1
                hits.append((lineno, p["group"], m.group(0).strip()))
    return counts, hits


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*")
    parser.add_argument("--hits", action="store_true")
    parser.add_argument("--write-baseline", action="store_true")
    parser.add_argument("--compare", action="store_true")
    args = parser.parse_args()

    patterns = load_patterns()
    group_ids = list(dict.fromkeys(p["group"] for p in patterns))
    files = args.files or covered_files()

    results: dict[str, dict[str, int]] = {}
    for path in files:
        counts, hits = scan(path, patterns)
        results[path] = counts
        if args.hits and hits:
            print(f"\n{path}")
            for lineno, group, text in hits:
                print(f"  {lineno:>5}  {group:<14} {text}")

    baseline = {}
    if args.compare:
        with open(BASELINE_FILE, encoding="utf-8") as fh:
            baseline = json.load(fh)["files"]

    header = f"{'file':<58}" + "".join(f"{g[:10]:>11}" for g in group_ids) + f"{'total':>8}"
    print("\n" + header)
    print("-" * len(header))
    totals = {g: 0 for g in group_ids}
    for path in files:
        counts = results[path]
        total = sum(counts.values())
        cleaned = args.compare and any(baseline.get(path, {}).values())
        if total == 0 and not args.files and not cleaned:
            continue
        cells = ""
        for g in group_ids:
            n = counts.get(g, 0)
            totals[g] += n
            cell = str(n)
            if args.compare:
                before = baseline.get(path, {}).get(g, 0)
                if before != n:
                    cell = f"{before}→{n}"
            cells += f"{cell:>11}"
        name = path if len(path) <= 57 else "…" + path[-56:]
        print(f"{name:<58}{cells}{total:>8}")
    print("-" * len(header))
    print(f"{'TOTAL (' + str(len(files)) + ' files)':<58}" + "".join(f"{totals[g]:>11}" for g in group_ids)
          + f"{sum(totals.values()):>8}")

    if args.write_baseline:
        if args.files:
            print("--write-baseline records every covered file; run it without FILE arguments.", file=sys.stderr)
            return 2
        data = {"note": "Written by check_style.py --write-baseline. Counts per file and group.",
                "files": {p: c for p, c in results.items() if c}}
        with open(BASELINE_FILE, "w", encoding="utf-8") as fh:
            json.dump(data, fh, indent=2, sort_keys=True)
            fh.write("\n")
        print(f"\nBaseline written to {os.path.relpath(BASELINE_FILE)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
