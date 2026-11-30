---
name: lynq-docs-drift
description: Track and update the Lynq docs that a new release makes stale. Use when a version is tagged or about to be (v1.x.y), when preparing release notes or a release PR, after merging behavior changes to api/, internal/, cmd/, chart/ or config/, or when asked "which docs need updating", "문서 최신화", "릴리스 문서 점검", "docs drift". Also use before publishing landing-page numbers (metrics, alerts, resource types).
---

# Lynq docs drift

Every release can make docs wrong in two ways. The script separates them:

- **DRIFT**: facts a script can check — the version pinned in install commands, counts quoted on
  the site (resource types, watched kinds, metrics, alert rules), the tested Kubernetes range in
  the README, a roadmap entry for the latest tag, and claims about features that do not exist yet.
  These are errors. Fix every one.
- **REVIEW**: docs whose source code changed since the last reviewed release. The script cannot
  judge prose; you read each doc against the listed commits and decide.

The mapping lives in `docs-map.json` (this directory). `reviewed_through` records the last release
whose docs were fully reviewed, so each run covers only what is new.

## Procedure

1. Run the report from the repo root:

   ```bash
   python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py
   ```

   Options: `--since <tag> --until <ref>` for a specific range, `--drift-only` for the fact checks
   alone (exits 1 on drift, suitable for CI).

2. **Fix every DRIFT item.** Correct the doc, not the check — unless the check is wrong, in which case
   fix `docs-map.json` and say so.

3. **Work through REVIEW, one area at a time.**
   - Read each commit with `git show <sha>`. The commit body states the behavior; the diff confirms it.
   - Open each listed doc and look for statements the commit made false, and for user-visible behavior
     it added that no doc mentions (new fields, flags, conditions, events, metrics, alerts, defaults).
   - "already edited in range" means the doc changed in the same range. It may still miss a commit, so
     check it against all of them.
   - Illustrations (`website/remotion/compositions/*.tsx`) and tools (`website/components/tools/`)
     encode behavior too. If one now shows something the code no longer does, fix it (illustrations
     through the `lynq-visuals` skill) or log it in the report.
   - Some tables are generated at build time and need no edit: metrics (`<MetricsTable />`), alerts
     (`<AlertsTable />`), CRD fields (`<CrdFields />`) and template functions (`<TemplateFunctions />`),
     from `website/lib/reference.ts`. The prose around them still needs reading.
   - Terminal output on the site comes from `website/scripts/capture/capture.sh`
     (`<Captured name="…" />`). After a release, re-run it (or the Website Capture workflow) and read
     the diff in `website/generated/capture`: a changed column or message may make prose wrong.
   - If a commit only changes internals with no user-visible effect, tick the box with "no doc impact".

4. **Handle UNMAPPED.** Each listed file changed but no area covers it. Add it to the right area in
   `docs-map.json`, or add a new area. Files that are purely internal can stay unmapped, but say so
   in the report.

5. **Release-level updates** (always, for each new stable tag in range):
   - `CHANGELOG.md`: rename `## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD`, add a fresh empty
     `## [Unreleased]` above it, and fill in any user-visible change from the commits that a PR
     did not record (format and sections: `website/CONTENT.md` "Changelog"). `/changelog` is
     generated from it.
   - `website/content/pages/roadmap.mdx`: a `(vX.Y.Z)` entry under the current minor version,
     written from the commits — what users get, not how it was implemented.
   - `README.md`: the feature list and supported datasources still match the code.

6. Re-run with `--drift-only` until it prints `None.` and exits 0. Build the site and run the
   link check (see Verification).

7. Once the doc changes are merged, record the review:

   ```bash
   python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py --mark-reviewed vX.Y.Z
   ```

   Commit the `docs-map.json` change with the docs. Never mark a release reviewed while REVIEW items
   are still open.

## Report back

Give the user a table per area: doc, verdict (updated / no impact / follow-up), and the commit that
drove it. List every DRIFT item you fixed. Name anything you could not verify.

## Keeping the map honest

- When a doc moves or is renamed (for example the Phase 2 move from `docs/` to `website/`), update
  every path in `docs-map.json` in the same change. A missing file in `claims` is reported as drift.
- When a new user-visible number appears on the site (a count, a version, a supported list), add a
  `claims` or `pins` entry so it is checked from then on. Prefer counting from the source of truth
  (a Go file, `alerts.yaml`, the CI matrix) over a second hand-maintained list.
- When a planned feature ships (for example PostgreSQL), the script reports it. Remove it from
  `unshipped_features` and document it.

## Verification

```bash
python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py --drift-only
cd website && npm run build && node scripts/check-links.mjs   # must succeed
```

`check-links.mjs` resolves every internal link and `#fragment` in `website/out`, including links
inside React components, which the build itself does not check.
