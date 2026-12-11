---
name: lynq-writing-style
description: Review or rewrite Lynq documentation in one plain, factual voice. Use when writing or editing README.md, CHANGELOG.md, chart/ docs, killercoda/ scenarios, anything under website/content/, or landing copy in website/app/(en)/(home)/page.tsx; when asked to "review the docs style", "remove em-dashes", "make this sound less AI", "문서 문체", "AI 같은 문장 정리", "톤 통일"; and before a docs PR. Facts are checked against code, never reworded into new claims.
---

# Lynq writing style

Every Lynq doc states what happens, how, and where it stops, in the fewest plain sentences that
carry it. It reads like an engineer explaining their own system to a peer: direct, specific, and
calm about limits. Nothing is sold.

This skill is about prose. What a page contains (page shapes, captures, numbers, limits sections)
is set by `website/CONTENT.md`; the words Lynq uses are set by `website/POSITIONING.md`. Read the
"Voice" section of CONTENT.md first. Where the two disagree, see "Reconciling with CONTENT.md".

## Which files

| Covered | Notes |
|---|---|
| `README.md`, `CONTRIBUTING.md`, `CHANGELOG.md` | CHANGELOG entries keep their format (CONTENT.md "Changelog") |
| `chart/*.md`, `dashboard/README.md` | |
| `killercoda/**/*.md` | Step-by-step scenarios: imperative, one action per step |
| `website/content/**` (docs, blog, examples, compare, pages) | Except `docs/reference/`: generated, change the source |
| `website/app/(en)/(home)/page.tsx`, `website/lib/shared.ts` | Landing copy and the one-line definition |
| `website/CONTENT.md`, `POSITIONING.md`, `IA.md`, `README.md` | Internal guides, same voice |

Not covered: code comments, `CLAUDE.md`/`AGENTS.md` (agent instructions), `docs/research/`
(Korean working notes), `.claude/`, and Playground UI strings (`website/lib/i18n/`). There are no
README files under `examples/` today; if one is added, it is covered.

`scripts/check_style.py` holds the same list in `COVERED`. Change both together.

## Facts first

Style edits must not change what a doc claims. Before rewording a sentence, know what it claims.

1. **Find the source.** A default, count, field, condition, event, flag or behavior comes from
   code: `api/v1/`, `internal/`, `cmd/`, `chart/values.yaml`, `config/`. Look it up. Do not take
   it from another doc or from `CLAUDE.md`.
2. **Keep the claim, change the words.** A rewrite may cut words, split sentences, replace a vague
   word with the mechanism the code shows, and move a caveat next to the claim it limits. It may
   not add a capability, a number, a guarantee, or a comparison the source does not support.
3. **Fix a false claim only with its proof.** If the code says otherwise, correct the sentence and
   cite the file and symbol in the report. If you cannot tell, leave the claim as it is and list
   it under "Not verified".
4. **Vague words become mechanisms, never stronger words.** "automatically" becomes what does it
   and when ("the LynqHub deletes the LynqNode on the next sync"), or is deleted. It never becomes
   "instantly".
5. **The check follows the doc, not the other way round.** `docs-map.json` (lynq-docs-drift)
   finds counts with a regex, for example `watches (\d+) resource types`. Write the clearest
   accurate sentence, then update the regex in the same change so the number is still checked.
   Run `check_docs_drift.py --drift-only` afterwards; a claim that no longer matches is reported as
   drift.
6. **History stays history.** A dated blog post records what was true then. Edit its prose, keep
   its account. Do not update old numbers or plans to today's code; a note at the top already
   says the post is historical where that matters.

## The style

### Sentences

- One idea per sentence. Most sentences run 10 to 25 words. When a sentence passes 30 words, it
  is usually two sentences or a list.
- A long explanation can end on a short verdict of two to six words: "Nothing is applied." "The
  hash matches, so the apply is skipped." Use this for the point the reader must not miss, not as
  a rhythm trick.
- Subject, verb, object. Name the actor: "The LynqNode controller re-applies the Deployment", not
  "the Deployment is re-applied" when who does it matters.
- Instructions are imperative and second person: "Insert a row." Explanations are present tense
  and third person about the system.
- "We" is for a walkthrough or the project team ("we added maxSkew after…"), "I" only in a signed
  blog post, for the author's decisions and opinions.

### Paragraphs

- One to three sentences. A single-sentence paragraph is normal: a lead-in to code, a verdict, a
  transition.
- A paragraph answers one question. If it answers two, split it.

### Punctuation

- **No em-dashes.** No en-dash or ` -- ` used as one either. Pick by job:
  - an aside or clarification → parentheses, or its own sentence;
  - a claim followed by its explanation, a label followed by its content, a lead-in to a list or
    code → a colon;
  - two separate statements → a period.
- Semicolons are rare. Prefer two sentences.
- No exclamation marks or emoji in docs. A signed blog post may use one where the author would.
- Glossary and definition lists: `**term**: definition.`, not `**term** — definition`.
- An en-dash in a range (`v1.32–v1.34`) is fine. It is not a dash between clauses.

### Claims, numbers and uncertainty

- Pin a claim with a number, a default, a field or a file, not an adverb. "within the sync
  interval (default 30s)", not "quickly".
- A rough number says it is rough and why: "about 5 MB (the WebAssembly engine)".
- A performance or timing claim carries its conditions: what was measured, on what, how. Without
  a committed benchmark (CONTENT.md rule 2) it is not made at all, and no "fastest" or "scales to"
  stands in for it.
- A scope cut is one sentence: "This page does not cover PostgreSQL views." Do not apologize for
  it or promise a follow-up that is not planned.
- Hedge only what is actually uncertain, and say why it is uncertain: "Detection may be delayed by
  one `timeoutSeconds` after a controller restart, because readiness history is kept in memory."
  Do not hedge facts the code settles.
- State limits as plain facts in the place they apply, and in the page's limits section
  (CONTENT.md rule 3). "Polling, not change capture: a change appears within `syncInterval`."
- Before criticizing another tool, say where it is the right choice. Comparison pages already
  require this; apply it in blog posts too.

### Headings

- Short labels in Title Case for docs and blog sections: what the section contains ("Drift
  Correction", "Requeue Strategy"). Order sections the way the reader meets the behavior.
- Tutorials keep question H2s (CONTENT.md "Tutorial"; `npm run check` enforces it). Write the
  question the reader would type, not a teaser.

### Code and examples

- Introduce a block with one sentence that says what to look at, ending in a colon: "The Service
  waits for the Deployment:".
- After the block, one or two sentences on the line that matters. Do not narrate every line.
- Use the real field names and values. If the example is from `examples/`, CONTENT.md rule 4
  applies.

### Openings and endings

- The first sentence answers the page title (CONTENT.md). The second gives scope or the number
  that matters.
- End on the last fact, the next step, or a link. Do not restate the page. A page that needs a
  summary is too long or badly ordered; fix that instead.

### Register

- Plain words over technical-sounding ones: "use" not "leverage", "check" not "validate" unless it
  is a validating webhook, "show" not "surface".
- No selling. Strength adjectives, marketing verbs and superlatives come out (CONTENT.md Voice,
  POSITIONING.md "Words we use"). Show the proof or the mechanism instead.
- Lists of three are fine when there are three things. A list padded to three, or a triplet of
  near-synonyms, is not.

## Patterns to remove

Each group matches a group in `patterns.json`, which `check_style.py` counts. The script finds
candidates; you decide. Some hits are correct where they stand (a quoted error message, a real
contrast, "automatically" inside a field description quoted from the API).

| Pattern | Example | Rewrite as |
|---|---|---|
| **Em-dash** (`dash`) | "the backstop for external mutations — the second channel" | Period, colon or parentheses (see Punctuation) |
| **Not X but Y** (`notXbutY`) | "Lynq isn't just a provisioning tool, it's a new paradigm" | The positive claim alone, with its evidence |
| **Strength adjectives, marketing verbs** (`hype`) | "powerful", "seamless", "production-ready", "unlock" | The mechanism or the proof, or nothing |
| **Mechanism-free claims** (`vague`) | "automatically", "instantly", "real-time", "without downtime", "at scale" | Who does it, when, and the default interval |
| **Empty intensifiers, AI-favored words** (`intensify`) | "truly", "crucial", "comprehensive", "leverage", "streamline" | Delete, or the fact they point at |
| **Throat-clearing** (`filler`) | "It's worth noting that", "Let's dive into", "in order to" | Start with the content; "to" |
| **Unearned summary** (`summary`) | "In short, …", "Ultimately, …", "The bottom line:" | End on the last fact or next step |
| **Rhetorical questions, exclamations** (`rhetoric`) | "The result? …", "You should see a new LynqNode!" | State the answer; end with a period |

Patterns the script cannot see, which you check by reading:

- **Forced triplets**: three items where the third is filler or a synonym ("fast, reliable and
  efficient"; "no YAML edits, no rollback, no kubectl").
- **Stacked adjectives**: "a simple, declarative, Kubernetes-native approach".
- **Fragment lists posing as sentences** in prose: "Monitoring, logging, events. Basic features."
- **Signposting**: "This page covers…", "Below we will…" when the headings already say it.
- **Hollow framing**: "a new paradigm", "the journey", "a different approach to infrastructure
  management" without saying what is different.
- **Restated captions**: a caption that repeats the heading instead of saying what the output shows
  and what it does not prove (CONTENT.md).
- **Bold sprinkled for emphasis** across a paragraph. Bold a term where it is defined, or a label
  at the start of a list item; nothing else.
- **Uniform list items that should be prose**, and prose that hides a list.

`references/rewrites.md` has before/after pairs from Lynq's own docs.

## Procedure

### Review a file (no edits)

1. Run the checker on it:

   ```bash
   python3 .claude/skills/lynq-writing-style/scripts/check_style.py --hits <file>
   ```

2. Read the whole file. Note the hits that are real, and the patterns the script cannot see.
3. List every claim the file makes that has a source in code, and check each one (Facts first).
4. Report (see "Report").

### Rewrite a file

1. Do the review steps first.
2. Edit in place. Keep structure, headings, components (`<Captured>`, `<RepoFile>`,
   `<Illustration>`, `<Callout>`), links, anchors and frontmatter keys. Rewrite `description` only
   for style; it feeds search and llms.txt, and the OG card fails the build above 200 characters
   (`website/lib/og.tsx`).
3. Do not touch code blocks, captured output, YAML, SQL or command lines.
4. Run the project formatter if the file type has one (`cd website && npm run lint` for .tsx); do
   not hand-format.
5. Re-run the checker with `--compare` and confirm the counts for the file went down and no new
   group appeared.
6. For website files, build or run `npm run check` in `website/` before handing over.

### Batch work

Work one area at a time (landing, concepts, guides, operate, examples, blog, compare, repo-level
files), show the diff, and get approval before the next area. Re-baseline (`--write-baseline`)
after an area is merged, so later reports show only new regressions.

## Report

For each file:

```
### website/content/docs/concepts/how-it-works.mdx
Checker: dash 18→0, vague 3→1 (1 kept: quoted field description)
Style: split 4 sentences over 35 words; replaced "real-time readiness propagation" with the mechanism
Facts checked:
- "watches 14 resource types" → internal/controller/lynqnode_controller.go SetupWithManager, 14 Owns() (docs-map claim, wording kept)
- ForceReapplyInterval 10 min → lynqnode_controller.go:174
Facts corrected:
- Template syntax is validated by the LynqForm webhook (internal/webhook/v1/lynqform_webhook.go validateTemplateSyntax), not the LynqForm controller
Not verified:
- (none)
```

End with the checker's `--compare` totals for the files touched. Name anything you skipped.

## Reconciling with CONTENT.md

CONTENT.md stays the authority on what a page contains; this skill is the authority on how its
sentences read. Known tensions and how to settle them:

| CONTENT.md says | This skill says | Resolution |
|---|---|---|
| "Short imperative sentences" | Sentences of 10 to 25 words, one idea each | Steps are short and imperative. Explanations may run longer but carry one idea. |
| Tutorial H2s are questions | Headings are short labels | Tutorials keep question H2s (enforced by `npm run check`). Other pages use labels. |
| CONTENT.md's own prose used em-dashes | No em-dashes | Rewritten with colons. The tutorial outline inside its code block is a schematic and keeps its layout. |
| POSITIONING.md "The sentence" ended on an em-dash, and its hero headline differed from the landing page | No em-dashes; one source of truth | The sentence is now two sentences, and POSITIONING.md records the landing headline and subheadline that ship. |

CONTENT.md "Voice" points here instead of copying these rules. CONTENT.md and POSITIONING.md quote
the banned words in their own rules, so the checker reports hits there; those are expected.
