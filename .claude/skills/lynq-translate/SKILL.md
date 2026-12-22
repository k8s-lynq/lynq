---
name: lynq-translate
description: Translate lynq.sh and the README into Korean, Japanese, Chinese, Spanish, German, French and Portuguese, and keep them up to date. Use after ANY change to English text in website/content/, README.md, CHANGELOG.md, a concept video, site text in t()/msg(), or a CRD, metric or alert description; when check-i18n fails; before merging a docs PR; and when asked to "번역", "다국어", "translate", "localize", or to fix wording that sounds unnatural in a translation.
---

# Translating Lynq

The bar: a developer who grew up in the language reads the page and does not notice it was
translated. Read `website/i18n/README.md` for how the files work.

## What to do

1. `cd website && node scripts/check-i18n.mjs --todo <locale>` for each locale. For an out-of-date
   page, `git diff` the English page since the translation's last commit and rewrite only what
   changed; leave the rest.
2. Translate (below), then `node scripts/check-i18n.mjs --sync <files>`.
3. Review until it passes (below). This is not optional.
4. `node scripts/check-i18n.mjs && npm run build`. Text generated from Go or the changelog shows up
   only in a build: `I18N_MISSING=/tmp/missing npm run build && node scripts/check-i18n.mjs --built /tmp/missing`.

For more than a few pages, give each language to its own subagent.

## How to write it

Read the language's `website/i18n/<locale>/STYLE.md` first. Then, paragraph by paragraph: understand
what it says, look away from the English, and write what a good engineer would write in this
language today.

- **Meaning, not sentences.** Split, merge and reorder. Drop words the language does not need
  ("you", "your", articles, "simply"). Keep every fact, number, condition and limit, and add none.
- **Calm, clear, current.** The voice of good developer documentation written this year by a product
  company people like. Not a manual from the 2000s, not marketing, not chat. No slang that will date.
- **Established words win.** Use the term developers say, English included (pod, commit, rollout).
  Do not invent a native word nobody uses. One term per idea, as STYLE.md lists.
- **Headings and labels are native headings**, short, in the form that language uses.
- **Idioms and jokes** are replaced by what a local writer would say, or plainly said.
- **Videos and the landing page** are rewritten, not translated: same scene, same length, the words a
  person there would say. `video.en.json` has the room each text has.

Never translate: code, commands, output, field, kind, metric, condition and event names, `code`
spans, product names, URLs, component props other than `title`, `alt`, `label`, `caption`,
`description`. Keep English link targets (the site adds `/ko`). No em-dashes the English lacks.

### Page files

- Same path as the English page under `website/i18n/<locale>/`. Translate frontmatter `title`,
  `seoTitle` (what people search for in that language, not word for word), `description` and, in a
  comparison, `title`, `topic`, `chip`, `sub`, `note` and comments in `code`; keep the other keys.
  Quote YAML values that contain `: ` or start with a symbol.
- Every heading, link, image, component, Mermaid diagram and table row stays, in the same order.
- Do not copy code blocks: write an empty fence (a line of three backticks, then another) for each,
  and `--sync` fills it in from the English. Mermaid is the exception: keep every line and translate
  the labels.
- Keep emphasis readable: Markdown needs a space or punctuation around `**` in CJK text
  (`**굵게**는` works, `**"굵게"**는` does not; check it in the browser).
- `--sync` reports structure errors. Fix them all.

## Review until it passes

The translator's own opinion does not count. Two fresh reviewers, as subagents:

1. **Cold reader.** A demanding senior developer and technical editor, native in the language, who
   sees only the translation and STYLE.md, not the English. Lists every sentence that sounds
   translated, stiff, dated, vague or unclear, with the rewrite.
2. **Checker.** Has both. Lists every change of meaning, missing condition, wrong term and
   inconsistency.

Fix, then review again with fresh reviewers. It passes when a round finds nothing that a reader
would stumble on and no change of meaning. Do not stop at a score. If it still fails after four
rounds, leave that page in English (delete the file) and say so.

When the owner or a reader corrects something, fix it everywhere and add the rule to STYLE.md.
