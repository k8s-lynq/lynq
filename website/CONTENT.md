# Lynq content rules

Rules for every page on lynq.sh: docs, examples, comparison pages, blog posts and the landing page.
Agents writing content follow this file; reviewers check against it. Positioning, audiences and
words live in [POSITIONING.md](POSITIONING.md); page locations in [IA.md](IA.md).

Use **datasource** (데이터소스 in Korean) for the source a LynqHub reads. Name an engine when the reader needs to select an adapter, interpret an engine-specific field or command, or follow a concrete example. Use the same terminology in diagrams, page descriptions and shared headlines.

## The five rules

1. **Nothing is a mockup.** Terminal output, YAML, status, events and Dashboard screenshots are
   captured from a real run (Phase 3 capture pipeline), never typed by hand or drawn. A picture
   that explains an idea instead of showing output is an **illustration**: it is made with the
   `lynq-visuals` skill (Remotion, skeleton style) and its caption starts with "Illustration:".
2. **Every number links to its proof.** A count, version or limit on the site comes from code or
   CI, is linked to it, and is registered in `.claude/skills/lynq-docs-drift/docs-map.json`.
   Performance or scale numbers need a reproducible benchmark committed to the repo first.
3. **Say what it does not do.** Every concept page, tutorial and comparison has a limits section.
   Point to the better tool when there is one.
4. **Every code block runs.** A LynqForm, LynqHub or SQL snippet comes from `examples/` (marked with
   `<!-- example: examples/<path> -->`) and the docs check diffs it against the source. Show the
   whole file with its filename, not a fragment, unless the page is about one field.
5. **No dates, versions or prices in prose.** They go stale. Write "the latest release" and let the
   install page carry the pinned version (checked by docs-drift). When a page was verified against
   a version, record it in a comment at the top of the file.

## Voice

Sentence-level style (punctuation, sentence and paragraph shape, the phrases to cut) is in the
`lynq-writing-style` skill (`.claude/skills/lynq-writing-style/SKILL.md`). The rules below decide
what a page says; that skill decides how its sentences read.

- Second person, present tense, short imperative sentences. "Insert a row." not "The user can
  insert a row."
- Say what happens, with the mechanism: "is applied within the sync interval (default 30s)", not
  "automatically", "instantly" or "seamlessly".
- No strength adjectives: battle-tested, production-ready, powerful, blazing, enterprise-grade.
  Show the proof instead.
- The first sentence of a page answers the question in its title.
- Callouts (`tip`, `warning`) are for things the reader would otherwise get wrong. At most two
  per page.
- Use the words in POSITIONING.md ("row", "LynqNode", not "tenant" as a Lynq term).
- Write placeholders and HTML-like text (`<name>`, `<Tool>`) inside backticks or code blocks. In
  MDX a bare `<Tool>` is parsed as an unclosed tag and the page fails to build.

## Search titles

`title` is the H1, the sidebar entry and the share card. When it is not what someone outside the site
would search for ("Policies"), add `seoTitle` to the frontmatter: it replaces `title` in `<title>` and
the social title only.

- Write the task or the thing in the words people search for, in sentence case. The site adds
  ` | Lynq`; the landing page puts `Lynq: ` first. Aim for 60 characters with the brand.
- It promises only what the page delivers, and does not contradict the H1.
- "per tenant" is allowed in the titles of examples and blog posts only (POSITIONING.md).
- A `description` stays within 160 characters, so search results show it whole.
- Each translation has its own `seoTitle`: what a person searches for in that language. A translation
  may also have one when the English page has none, because its own title is too long.

## Page shapes

### Tutorial (blog posts and `/docs/guides/*` that teach a task)

Title = the task, plus the objection it removes:
"Provision a namespace per customer from a datasource **without writing a controller**". The search
title leaves the objection out (see [Search titles](#search-titles)).

```
# <Task> without <objection>
<one-sentence answer: what you will build and the one idea that makes it work>

[In this tutorial] — table of contents that mirrors the H2s

## What do you need?                       — prerequisites, versions via the install page
## How do I <first step>?                  — full file, filename, then the command
## What does Lynq create?                  — captured output, with a caption that limits the claim
## What happens when <it goes wrong>?      — a deliberately broken input, the real condition/event,
                                             the fix; a table of reason → action when there are several
## How do I <change / clean up>?
## What does this not cover?               — limits, and when another tool is the better choice
## FAQ                                     — 3–4 H3 questions a reader would still have
<one sentence: the next thing to do>        + the standard CTA button
```

Every H2 is a question. Captions under output say what it shows and what it does not prove.
Tutorials are blog posts with `kind: tutorial` in their frontmatter; `npm run check` fails one
whose H2s are not questions or that has no limits section or FAQ.

A walkthrough that follows one scenario from start to finish may leave out `kind: tutorial`. Its H2s
are plain statements in the order of the story, it needs no FAQ, and it still has captured output
and a limits section.

### Concept (`/docs/concepts/*`)

Definition in one sentence → one illustration of the idea → how it behaves, with captured output →
defaults and limits → one next step.

### Reference (`/docs/reference/*`)

Generated. Do not edit by hand; change the source (Go types, kubebuilder markers, `alerts.yaml`,
flags) and regenerate. Hand-written additions (for example the action for each condition reason)
live in a sidecar file the generator merges.

### Example (`/examples/*`)

The problem in two sentences → sample rows (SQL) → the LynqForm → captured resources and status →
what to change for your case → limits → "Open in Playground" (Phase 4).

### Comparison (`/compare/*`)

Title: "Lynq vs `Tool` for <the job someone searches for>", for example "Lynq vs Helm for one
deployment per customer". No dates, prices or customer counts. A comment at the top of the body records
what the page was checked against: `{/* checked against: Helm 4.3, Lynq 1.3.1 */}`. The first line of the
body and `matrix.versions` name the same versions, so the reader sees what was compared.

The comparison itself is `matrix` in the frontmatter, not prose: groups of rows, one job per row
("Create a copy", "Roll back"). Each row has a `verdict` (`lynq`, `tool`, `same`, `together`) and
a short `chip` saying it, and each side has a glyph (`auto` built in, `script` you run or script
it, `none`, `together`), a one-line title, and the same job done on that side as code lines with a
`note` on how it turns out. The page renders it as a matrix you scan that opens into a split diff
(`components/compare-matrix.tsx`). Rules:

- The Lynq side comes from `examples/` where it can, named in `source`; the other tool's side uses
  that tool's documented syntax. Never invent a "same" row to look balanced, and never drop a row
  where the other tool is better: a page needs at least one `verdict: tool` and one `together`.
- Code lines start with their marker: `$ ` command, `> ` SQL, `+ ` added, `| ` changed with no
  prompt, `# ` comment, `. ` context, `~ ` nothing to type on this side (lib/source.ts).

The MDX body then has **when `Tool` is the better choice** → using them together → migrating.
When the page points at a Playground preset, link it so the Playground opens on that preset:
`/playground?preset=gitops` (the ids are the files in `examples/customer-web/forms`, plus `web`; `check-links` fails an unknown id).

The page is `content/compare/<slug>.mdx`, and the tool is listed in `lib/compare.ts` first: that
list orders the index, the footer and the cross-links between comparisons. Compare appears in the
navigation once the first page is published. `npm run check` fails a page that is not listed, has no
checked-against comment, no "When `Tool` is the better choice" section, or a matrix without a
`tool` and a `together` row.

### Changelog (`/changelog`)

Generated from `CHANGELOG.md` at the repository root. A PR that changes what an operator sees adds
one bullet under `## [Unreleased]`, in one of `Breaking`, `Added`, `Changed`, `Deprecated`, `Fixed`,
`Performance` (in that order). Write what behaves differently and why it matters, link the PR, and
leave out website, docs, test and refactor-only changes. Cutting a release renames `Unreleased` to
`## [x.y.z] - YYYY-MM-DD`. A release worth explaining also gets a blog post.

## Visuals

| Kind | Made with | Rule |
|---|---|---|
| Terminal output, YAML, status, events | `scripts/capture/capture.sh` on a kind cluster → `generated/capture/*.txt`, shown with `<Captured name="…" />` | Regenerated by script (or the Website Capture workflow); never edited by hand. Commands on the page are the commands the script runs |
| Example files | `<RepoFile path="examples/…" />` | Shown from the repository, never pasted, so a page and the files it tells you to apply cannot differ |
| Reference tables (metrics, alerts, CRD fields, template functions) | `<MetricsTable />`, `<AlertsTable />`, `<CrdFields kind="…" />`, `<TemplateFunctions />` (`lib/reference.ts`) | Generated from the code at build time; explain them in prose, do not re-type them |
| Rendered objects (Playground, landing terminal, `lynq render` page) | Lynq's engine: `internal/render`, compiled to WebAssembly (`make playground-wasm`) or run by `scripts/render-examples.mjs` at build | Never re-implement rendering in JS. Anything the landing demo plays is prerendered at build, so autoplay downloads no engine; the browser loads it (about 5 MB) only for rows the build did not see. The demo's table and cluster are simulated and say so on the page; only the objects are real |
| Dashboard screenshots | Playwright against a captured cluster | Light and dark variants |
| Concept illustration (still or short loop) | `lynq-visuals` skill (Remotion). For states, ordering, waiting or a failure path on a docs page, its silent state diagram | Caption starts "Illustration:"; loops respect `prefers-reduced-motion` and show a poster frame |
| Diagram of a mechanism | `lynq-visuals` still, or a ```mermaid block for simple flows | Shows the real mechanism and names real fields. Mermaid is rendered to SVG at build time by pele (`components/mermaid.tsx`); colors come from the site theme (`.lynq-diagram` in `app/global.css`). Shapes are colored by default (stadium = start/end, diamond = decision, cylinder = data store). To emphasize, add `class A,B <name>` lines with only these names: `ok`, `fail`, `skip`, `key` (the step the diagram is about), `hub`, `form`, `node`, `row`, `k8s`, `ext`. Do not add `style`, `classDef` or `linkStyle` lines: they hard-code colors that break in one of the themes |

Every image has alt text that states what it shows, including the data in it ("Three LynqNodes,
acme-web Ready, beta-web Ready, gamma-web Degraded with a Conflict"). Decorative images use
`alt=""`. Video has captions or a text description and never autoplays with sound.

## Accessibility

Contrast 4.5:1 for text in both themes; visible focus on every control; every interactive
component works with a keyboard and has ARIA names; motion stops under
`prefers-reduced-motion`. A page that fails axe does not ship.

## Translations

The whole site, except `/notices`, is in English, 한국어, 日本語, 简体中文, Español, Deutsch, Français
and Português (Brasil). English is the source. [i18n/README.md](i18n/README.md) says where each text
lives and why a translation is never out of date; the `lynq-translate` skill writes and reviews it.

- A change to English text needs its translations in the same PR: `scripts/check-i18n.mjs` fails
  otherwise. Text in a component goes through `t()` (or `useT()` in a client component), with the
  English as the key.
- English has no URL prefix (`/docs/why`); the others do (`/ko/docs/why`). Pages are written once, in
  `app/(en)/`, and `app/[lang]/` re-exports them. Locales live in `lib/i18n/config.ts`.
- Playground text lives in `lib/i18n/playground/<locale>.ts`. `en.ts` defines the shape and every
  other file must match it (`satisfies`, checked by `npm run types:check`).
- Never translate commands, SQL, file names, kind names (LynqNode, ConfigMap), field names or
  template expressions. kubectl and mysql output is not translated: it is what the tools print.
- Inline markup in strings: `` `code` `` and `[text](/path)`, rendered by `components/i18n/rich.tsx`.
- Visitors are offered their browser's language (`components/i18n/locale-suggest.tsx`); the site
  never redirects by language.

## Agent readers

Each page has a frontmatter `description` (used for meta, llms.txt and search). Write it as a
plain answer, not a teaser. Content meant only for agents goes in `<llm-only>`-equivalent blocks
the site hides. Pages offer "Copy page" as Markdown.

## How content ships

1. **Brief**: title, reader, the question it answers, outline of H2s, which examples it needs.
   Kept in `briefs/` and approved by the owner before writing.
2. **Draft with real output**: examples added under `examples/`, output captured, page written
   with `draft: true` in its frontmatter.
3. **Preview**: the owner reviews the rendered page. Drafts render in `npm run dev` and in preview
   builds (`LYNQ_PREVIEW=1 npm run build`; the Website Check workflow uploads one per PR), never in
   production. Approval removes `draft: true`.
4. **PR**: the body says how each claim was checked and lists anything not verified.
5. **Merge** publishes. Nothing is published from a branch.

A feature PR that changes user-visible behavior includes its docs, or links the follow-up issue
that will, merged within a week. The `lynq-docs-drift` skill catches what slips.
