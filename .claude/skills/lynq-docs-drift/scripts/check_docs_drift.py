#!/usr/bin/env python3
"""Report which Lynq docs need review for a release, and which facts in them are already wrong.

Two kinds of output:
  * REVIEW  - docs whose source code changed in the range. A person (or agent) must read them.
  * DRIFT   - facts the script can check itself (version pins, counts, tested Kubernetes
              versions, roadmap entries, claims about unshipped features). These are errors.

Usage (from the repo root):
  python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py            # reviewed_through..HEAD
  python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py --since v1.1.22 --until v1.1.23
  python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py --drift-only  # CI: exit 1 on drift
  python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py --mark-reviewed v1.1.23

Exit code: 1 when any DRIFT is found, else 0. REVIEW items never fail the run.
"""
from __future__ import annotations

import argparse
import fnmatch
import glob
import json
import os
import re
import subprocess
import sys

SKILL_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_PATH = os.path.join(SKILL_DIR, "docs-map.json")
ROADMAP = "website/content/pages/roadmap.mdx"
STABLE_TAG = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")


def git(*args: str) -> str:
    return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout


def repo_root() -> str:
    return git("rev-parse", "--show-toplevel").strip()


def stable_tags() -> list[str]:
    tags = [t for t in git("tag", "--list", "v*").split() if STABLE_TAG.match(t)]
    return sorted(tags, key=lambda t: tuple(int(x) for x in STABLE_TAG.match(t).groups()))


def read(path: str) -> str:
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return ""


def match_glob(path: str, pattern: str) -> bool:
    if fnmatch.fnmatch(path, pattern):
        return True
    # "dir/**" should match files directly under dir as well.
    return pattern.endswith("/**") and path.startswith(pattern[:-2])


def expand(patterns: list[str]) -> list[str]:
    out: list[str] = []
    for p in patterns:
        hits = sorted(glob.glob(p, recursive=True)) if any(c in p for c in "*?[") else [p]
        out.extend(h for h in hits if os.path.isfile(h) or not any(c in p for c in "*?["))
    return out


# ---------------------------------------------------------------- review (code -> docs)

def review_items(cfg: dict, since: str, until: str) -> list[dict]:
    changed = [l for l in git("diff", "--name-only", f"{since}..{until}").splitlines() if l]
    items = []
    for area in cfg["areas"]:
        hits = sorted({p for p in changed if any(match_glob(p, g) for g in area["code"])})
        if not hits:
            continue
        commits = git("log", "--no-merges", "--format=%h %s", f"{since}..{until}", "--", *hits).splitlines()
        # A doc edited in the same range may already be updated; say so, but keep it listed.
        touched_docs = {d for d in changed for g in area["docs"] if match_glob(d, g)}
        items.append({
            "area": area["name"],
            "code": hits,
            "commits": commits,
            "docs": area["docs"],
            "docs_touched_in_range": sorted(touched_docs),
        })
    return items


# ---------------------------------------------------------------- drift (checkable facts)

def preparing_release(latest: str) -> str | None:
    """The version of the newest dated CHANGELOG section, if it is newer than the latest tag.

    A release-prep PR cuts the changelog and moves the pins before the tag exists, so its pins
    name the release being prepared.
    """
    m = re.search(r"^## \[(\d+)\.(\d+)\.(\d+)\] - \d{4}-\d{2}-\d{2}", read("CHANGELOG.md"), re.M)
    if not m:
        return None
    tag = STABLE_TAG.match(latest)
    newest = tuple(int(x) for x in m.groups())
    if tag and newest <= tuple(int(x) for x in tag.groups()):
        return None
    return ".".join(m.groups())


def check_pins(cfg: dict, latest: str) -> list[str]:
    allowed = {latest.lstrip("v")}
    preparing = preparing_release(latest)
    if preparing:
        allowed.add(preparing)
    errs = []
    for pin in cfg["pins"]:
        for m in re.finditer(pin["pattern"], read(pin["file"])):
            found = m.group(1)
            if found.lstrip("v") not in allowed:
                want = f"{latest} (or {preparing}, being prepared)" if preparing else latest
                errs.append(f"{pin['file']}: pins {found}, latest stable release is {want}")
    return errs


def check_claims(cfg: dict) -> list[str]:
    errs = []
    for claim in cfg["claims"]:
        src = claim["count"]
        actual = len(re.findall(src["regex"], read(src["file"]), re.MULTILINE))
        for mention in claim["mentions"]:
            text = read(mention["file"])
            if not text:
                errs.append(f"{mention['file']}: file missing (update docs-map.json claim '{claim['name']}')")
                continue
            values = {int(v) for v in re.findall(mention["regex"], text)}
            for v in sorted(values - {actual}):
                errs.append(f"{mention['file']}: says {v} {claim['name']}, {src['file']} has {actual}")
    return errs


def check_e2e_matrix(cfg: dict) -> list[str]:
    spec = cfg["e2e_matrix"]
    wf = read(spec["workflow"])
    block = re.search(r"k8s-version:\s*\n((?:\s+-\s*\"?[\d.]+\"?\s*\n)+)", wf)
    if not block:
        return [f"{spec['workflow']}: could not find the k8s-version matrix"]
    versions = sorted(re.findall(r"([\d]+\.[\d]+)", block.group(1)), key=lambda v: tuple(map(int, v.split("."))))
    errs = []
    for claim in spec["claims"]:
        m = re.search(claim["regex"], read(claim["file"]))
        if not m:
            errs.append(f"{claim['file']}: tested Kubernetes range not found (regex {claim['regex']!r})")
        elif (m.group(1), m.group(2)) != (versions[0], versions[-1]):
            errs.append(f"{claim['file']}: says v{m.group(1)}–v{m.group(2)}, "
                        f"E2E matrix tests v{versions[0]}–v{versions[-1]}")
    return errs


def check_roadmap(latest: str) -> list[str]:
    if f"({latest})" not in read(ROADMAP):
        return [f"{ROADMAP}: no entry tagged ({latest})"]
    return []


def check_unshipped(cfg: dict) -> list[str]:
    errs = []
    for feat in cfg["unshipped_features"]:
        if glob.glob(feat["shipped_when_exists"]):
            errs.append(f"'{feat['name']}' now exists ({feat['shipped_when_exists']}): remove it from "
                        "unshipped_features and document it")
            continue
        for path in expand(feat["files"]):
            for i, line in enumerate(read(path).splitlines(), 1):
                if re.search(feat["claim_regex"], line):
                    errs.append(f"{path}:{i}: claims unshipped '{feat['name']}'")
    return errs


# ---------------------------------------------------------------- main

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--since", help="start ref (default: reviewed_through in docs-map.json)")
    ap.add_argument("--until", default="HEAD", help="end ref (default: HEAD)")
    ap.add_argument("--drift-only", action="store_true", help="only run the checkable-fact checks")
    ap.add_argument("--mark-reviewed", metavar="TAG", help="record TAG as reviewed_through and exit")
    args = ap.parse_args()

    os.chdir(repo_root())
    with open(MAP_PATH, encoding="utf-8") as f:
        cfg = json.load(f)

    if args.mark_reviewed:
        git("rev-parse", "--verify", args.mark_reviewed)
        raw = read(MAP_PATH)
        raw = re.sub(r'("reviewed_through":\s*")[^"]*(")', rf"\g<1>{args.mark_reviewed}\g<2>", raw, count=1)
        with open(MAP_PATH, "w", encoding="utf-8") as f:
            f.write(raw)
        print(f"reviewed_through = {args.mark_reviewed}")
        return 0

    tags = stable_tags()
    latest = tags[-1] if tags else "v0.0.0"
    since = args.since or cfg["reviewed_through"]

    print(f"# Lynq docs drift report\n\nLatest stable release: **{latest}**  ")
    if not args.drift_only:
        print(f"Review range: `{since}..{args.until}` (reviewed_through = {cfg['reviewed_through']})\n")

    drift = (check_pins(cfg, latest) + check_claims(cfg) + check_e2e_matrix(cfg)
             + check_roadmap(latest) + check_unshipped(cfg))
    print("## DRIFT (wrong today, fix before release)\n")
    print("\n".join(f"- [ ] {d}" for d in drift) if drift else "None.")

    if not args.drift_only:
        released_since = tags[tags.index(since) + 1:] if since in tags else []
        print("\n## REVIEW (code changed; read these docs against the commits)\n")
        if released_since:
            print(f"Releases in range: {', '.join(released_since)}\n")
        for a in cfg["always_review"]:
            print(f"- [ ] `{a['doc']}`: {a['why']}")
        items = review_items(cfg, since, args.until)
        if not items:
            print("\nNo mapped code changed in this range.")
        for it in items:
            print(f"\n### {it['area']}\n")
            print("Docs to review:")
            for d in it["docs"]:
                note = " (already edited in range — confirm it covers every commit)" \
                    if any(match_glob(t, d) for t in it["docs_touched_in_range"]) else ""
                print(f"- [ ] `{d}`{note}")
            print("\nCommits:")
            for c in it["commits"]:
                print(f"- {c}")
        unmapped = unmapped_code(cfg, since, args.until)
        if unmapped:
            print("\n## UNMAPPED (changed code no area covers — add it to docs-map.json or confirm it is internal)\n")
            for p in unmapped:
                print(f"- `{p}`")
        print(f"\nAfter the review is done and docs are merged, run `--mark-reviewed {latest}`.")

    return 1 if drift else 0


IGNORED_UNMAPPED = ("_test.go", "zz_generated", ".md", "test/", "hack/", ".claude/", "docs/", "website/",
                    "go.mod", "go.sum", ".github/", "killercoda/", "PROJECT", "LICENSE", "Dockerfile")


def unmapped_code(cfg: dict, since: str, until: str) -> list[str]:
    changed = [l for l in git("diff", "--name-only", f"{since}..{until}").splitlines() if l]
    mapped = [g for a in cfg["areas"] for g in a["code"]]
    return sorted(p for p in changed
                  if not any(s in p for s in IGNORED_UNMAPPED)
                  and not any(match_glob(p, g) for g in mapped))


if __name__ == "__main__":
    sys.exit(main())
