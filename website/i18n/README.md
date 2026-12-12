# Translations

lynq.sh is in English plus 한국어 (`ko`), 日本語 (`ja`), 简体中文 (`zh`), Español (`es`), Deutsch (`de`),
Français (`fr`) and Português do Brasil (`pt`). English is the source. To write or update a
translation, use the `lynq-translate` skill.

## Why a translation is never out of date

| Text | Where it is | What happens when the English changes |
|---|---|---|
| Pages | `i18n/<locale>/{docs,examples,blog,compare,pages}/…`, at the English page's path | Each file holds its English page's hash (`source:`). When the hash differs, the site shows the English page (`lib/i18n/fresh.ts`). |
| Site text, references, changelog | `ui.json`, `reference.json`, `changelog.json` | The key is the English text. A changed text has a new key, so the site shows the English. |
| Videos | `video.json`, by illustration id | The same. `video.en.json` lists the texts, with notes for the translator. |
| Playground | `lib/i18n/playground/` | Typed: a missing text fails `npm run types:check`. |
| README | `docs/i18n/README.<locale>.md` | Holds the English README's hash; the check fails. |

The README's video is a GitHub attachment, one per language. After changing `paper-sign-up` or its
`video.json`, run `npm run visuals:paper -- paper-sign-up <locale>`, attach the file to a pull request
comment, and put the new address in that language's README.

So the worst case is current English, never an old translation. `scripts/check-i18n.mjs` fails the
`Website Check` workflow on anything missing, out of date, or different in structure (code, links,
headings, components) from the English page.

## Commands

```bash
node scripts/check-i18n.mjs                 # everything, in every language
node scripts/check-i18n.mjs --todo ko       # what Korean needs, as JSON
node scripts/check-i18n.mjs --sync <file>…  # finish translated pages: code blocks, heading ids, hash
```

Each language's `STYLE.md` has its tone, its terms, and corrections from readers. It wins over a
translator's preference.
