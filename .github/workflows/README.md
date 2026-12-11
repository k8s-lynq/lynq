# GitHub Actions Workflows

This directory contains automated workflows for the Lynq Operator project.

## Workflows

### 1. Deploy Website (`deploy-website.yml`)

**Trigger**: Push to `main` branch or manual dispatch

**Purpose**: Builds the lynq.sh website (Next.js static export in `website/`) and deploys it to GitHub Pages

**Key Features**:
- Runs the content check, builds `website/out` (including redirect pages for the old URLs), and checks every internal link
- Adds `.nojekyll` so GitHub Pages serves Next's `_next/` directory
- Deploys to gh-pages branch using `peaceiris/actions-gh-pages@v4`
- Replaces everything on gh-pages except the Helm repository's files (index.yaml, artifacthub-repo.yml), which it copies into `website/out` first
- Shares `gh-pages-deploy` concurrency group to prevent conflicts

**Website Check** (`website-check.yml`) runs the same checks plus the docs-drift fact check on pull
requests that touch the site or the code it quotes, and uploads the built site as an artifact.

### 2. Release Helm Chart (`helm-release.yml`)

**Trigger**: Push of version tags (v*)

**Purpose**: Packages and releases Helm chart to GitHub Pages Helm repository

**Key Features**:
- Validates and packages Helm chart
- Uploads chart package to GitHub Release
- Updates Helm repository index (index.yaml) on gh-pages branch
- Deploys Artifact Hub metadata using `peaceiris/actions-gh-pages@v4` with `keep_files: true`
- Shares `gh-pages-deploy` concurrency group to prevent conflicts

## GitHub Pages Structure

The `gh-pages` branch contains:

```
gh-pages/
├── index.html              # Website landing page (website/out)
├── _next/                  # Website assets
├── docs/, examples/, blog/ # Website pages
├── ko/, ja/, …             # The same pages in the other languages
├── *.html                  # Redirect pages for the old VitePress URLs
├── index.yaml              # Helm repository index (from helm-release.yml)
├── artifacthub-repo.yml    # Artifact Hub metadata (from helm-release.yml)
└── CNAME                   # Custom domain: lynq.sh
```

## Concurrency Control

Both workflows use the same concurrency group (`gh-pages-deploy`) with `cancel-in-progress: false` to:
- Prevent simultaneous deployments that could conflict
- Queue deployments sequentially
- Keep the website deploy from copying an index.yaml that a release is about to replace

## Best Practices

1. **Keep each other's files**: the Helm release uses `keep_files: true`; the website deploy copies the Helm files into its output. A new Helm file on gh-pages must be added to that step.
2. **Concurrency group**: Prevents race conditions when both workflows run simultaneously
3. **Atomic deployments**: Each workflow pushes one commit
4. **Idempotent**: Running workflows multiple times produces consistent results

## Troubleshooting

### Issue: index.yaml disappears after docs deployment
**Solution**: Check the "Keep the Helm repository's files" step of `deploy-website.yml`; restore the file from the previous commit of gh-pages

### Issue: artifacthub-repo.yml not updating
**Solution**: Ensure helm-release.yml completes successfully and uses peaceiris/actions-gh-pages with keep_files

### Issue: Race condition between workflows
**Solution**: Both workflows share the `gh-pages-deploy` concurrency group to queue deployments
