# lynq.sh website

Next.js (static export) + Fumadocs. Deployed to GitHub Pages by `.github/workflows/deploy-website.yml`
on every push to `main`; `website-check.yml` builds and checks every pull request that touches it.

## Decisions

| File | What it decides |
|---|---|
| [POSITIONING.md](POSITIONING.md) | What Lynq is, for whom, what it proves, what it does not do, words to use |
| [IA.md](IA.md) | Navigation, sitemap, merges, landing page sections |
| [CONTENT.md](CONTENT.md) | Rules every page follows, page shapes, visuals, how content ships |
| [redirects.json](redirects.json) | Every old URL → its new URL (a redirect page is generated for each) |

## Work on it

Node 24 (≥ 22.18). From `website/`:

```bash
npm ci
npm run dev                 # http://localhost:3000
npm run check               # content rules: descriptions, alt text, registered illustrations
npm run build               # static export to out/, plus redirect pages
node scripts/check-links.mjs  # every internal link and #fragment in out/
node scripts/check-seo.mjs  # sitemap, canonical, hreflang, robots, H1 and titles in out/; no live URL is lost
npm run visuals:studio      # Remotion Studio for the concept illustrations
npm run visuals:render      # poster PNGs of every illustration → public/visuals/
npm run visuals:paper -- <id>  # a paper cut-out video → an mp4 in the temp folder (macOS only)
```

## Where things live

| Path | Contents |
|---|---|
| `content/docs/` | Docs pages (MDX). Sidebar order in each folder's `meta.json`. |
| `content/examples/`, `content/blog/`, `content/pages/` | Examples gallery, blog posts, `/roadmap` |
| `app/(en)/(home)/page.tsx` | Landing page. Inputs come from `../examples/`; no counts or claimed numbers. |
| `remotion/` | Concept illustrations. Follow the `lynq-visuals` skill. |
| `components/tools/` | Form builder and dependency visualizer |
| `tokens/lynq.json` | Every color, font and timing. `scripts/gen-tokens.mjs` writes the CSS and fails below WCAG AA. |

`scripts/migrate-from-vitepress.mjs` is a record of the one-time move from `docs/`; it refuses to
run over existing content.
