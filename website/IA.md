# Lynq site information architecture

The structure the React site (Phase 2) is built to. Every current page has a destination in
`redirects.json`, so no existing URL breaks.

## Principles

1. **Start with why, then a try that takes minutes.** "Docs" in the nav opens `/docs/why`, not the
   Quick Start. Both the Quick Start and `/docs/why` lead to `/docs/try`, which needs no install.
2. **Group by what the reader is doing** ([Diátaxis](https://diataxis.fr/)): learning (Start),
   understanding (Concepts), doing a task (Guides), looking something up (Reference), running it
   (Operate).
3. **One topic, one page.** The overlaps the audit found are merged (see Merges).
4. **Reference is generated** (Phase 3) from the CRDs, `internal/metrics`, `alerts.yaml`, the
   template FuncMap and the manager flags. Hand-written reference pages are replaced, not edited.
5. **Every page ends with one next step**, not a list of See Also links.

## Top navigation

`Docs` · `Examples` · `Playground` (Phase 4) · `Compare` · `Blog` · GitHub ★ · ⌘K search · theme
toggle

Footer: Docs · Examples · Compare (one link per comparison) · Blog · Changelog · Roadmap ·
`llms.txt` · `/ai` · GitHub · Apache 2.0.

## Sitemap

`NEW` = page that does not exist yet. `←` = source page(s) today.

### Start
| URL | Page | Source |
|---|---|---|
| `/docs/why` | Why Lynq: the problem, the idea, when it fits, and what it does not do | ← `introduction` (rewritten against POSITIONING.md) |
| `/docs/try` | Try Lynq in your browser (Killercoda now; Playground in Phase 4) | NEW |
| `/docs/quickstart` | Quick Start on a local cluster | ← `quickstart` |
| `/docs/install` | Install on your cluster (Helm, Kustomize, upgrades) | ← `installation` |
| `/docs/first-hub` | Connect your own database: from an existing table to the first LynqNode | NEW (from parts of `datasource`) |

### Concepts
| URL | Page | Source |
|---|---|---|
| `/docs/concepts/how-it-works` | Hub, Form, Node and the three controllers | ← `architecture` |
| `/docs/concepts/lifecycle` | Create, update, delete, orphan, re-adopt | ← `api-lifecycle` |
| `/docs/concepts/policies` | Creation, deletion, conflict, patch strategy | ← `policies` |
| `/docs/concepts/dependencies` | `dependIds`, readiness, timeouts, regressions | ← `dependencies` |
| `/docs/concepts/rollouts` | `maxSkew`, `progressDeadlineSeconds`, rollout status | NEW (from `api-lynqform` rollout section, `policies-operations`) |
| `/docs/concepts/glossary` | Glossary | ← `glossary` |

### Guides
| URL | Page | Source |
|---|---|---|
| `/docs/guides/datasource` | Configure a datasource | ← `datasource` |
| `/docs/guides/mysql-views` | Shape rows with views (MySQL examples) | ← `datasource-views` |
| `/docs/guides/templates` | Write a LynqForm | ← `templates` |
| `/docs/guides/template-functions` | Template variables and functions | ← `templates-syntax` |
| `/docs/guides/typed-values` | Typed values (ints, bools, JSON) | ← `templates-typed-values` |
| `/docs/guides/debug-templates` | Debug a template that will not render | ← `templates-troubleshooting` |
| `/docs/guides/policy-recipes` | Policy recipes | ← `policies-examples` |
| `/docs/guides/change-policies` | Change policies on running nodes | ← `policies-operations` (rollout part moves to Concepts) |
| `/docs/guides/field-ignore` | Let other controllers own a field | ← `field-ignore` |
| `/docs/guides/adopt-existing-resources` | Adopt resources that already exist | NEW (from Killercoda `lynq-existing-resources`) |
| `/docs/integrations/argocd` | With Argo CD | ← `integration-argocd` |
| `/docs/integrations/flux` | With Flux | ← `integration-flux` |
| `/docs/integrations/crossplane` | With Crossplane | ← `integration-crossplane` |
| `/docs/integrations/crossplane-fullstack` | Crossplane full stack | ← `integration-crossplane-fullstack` |
| `/docs/integrations/external-dns` | With ExternalDNS | ← `integration-external-dns` |

### Reference (generated in Phase 3)
| URL | Page | Source |
|---|---|---|
| `/docs/reference/api` | API overview | ← `api` |
| `/docs/reference/lynqhub` | LynqHub | ← `api-lynqhub` → generated from CRD |
| `/docs/reference/lynqform` | LynqForm | ← `api-lynqform` → generated from CRD |
| `/docs/reference/lynqnode` | LynqNode (status, conditions, events) | ← `api-lynqnode` → generated from CRD |
| `/docs/reference/configuration` | Manager flags and Helm values | ← `configuration` → generated from flags + `values.yaml` |
| `/docs/reference/metrics` | Metrics | NEW, generated from `internal/metrics` (table moves out of `monitoring`) |
| `/docs/reference/conditions` | Every condition reason and what to do | NEW, generated + hand-written actions |

### Operate
| URL | Page | Source |
|---|---|---|
| `/docs/operate/monitoring` | Monitoring setup and dashboards | ← `monitoring` |
| `/docs/operate/prometheus-queries` | Useful queries | ← `prometheus-queries` |
| `/docs/operate/runbooks` | Alert runbooks | ← `alert-runbooks` |
| `/docs/operate/troubleshooting` | Troubleshooting | ← `troubleshooting` |
| `/docs/operate/security` | Security, RBAC and multi-tenant isolation | ← `security` + `multi-tenant-isolation` (merged) |
| `/docs/operate/performance` | Performance tuning | ← `performance` |
| `/docs/operate/sizing` | Resource sizing | ← `resource-sizing` |
| `/docs/operate/dashboard` | Lynq Dashboard | ← `dashboard` |

### Tools
| URL | Page | Source |
|---|---|---|
| `/docs/tools/form-builder` | Form builder (until Phase 4, then `/playground`) | ← `template-builder` |
| `/docs/tools/dependency-visualizer` | Dependency visualizer (until Phase 4, then `/playground`) | ← `dependency-visualizer` |
| `/playground` | Playground (Phase 4) | NEW |

### Examples (gallery)
`/examples` is a gallery of cards; each card is a runnable example with its LynqForm, sample rows,
captured output and (Phase 4) an "Open in Playground" link.

| URL | Source |
|---|---|
| `/examples` | ← `advanced-use-cases` (becomes the gallery index) |
| `/examples/custom-domains` | ← `use-case-custom-domains` |
| `/examples/multi-tier` | ← `use-case-multi-tier` |
| `/examples/blue-green` | ← `use-case-blue-green` |
| `/examples/database-per-tenant` | ← `use-case-database-per-tenant` |
| `/examples/feature-flags` | ← `use-case-feature-flags` |
| `/examples/preview-environments` | ← `use-case-preview-environments` |
| `/examples/developer-sandboxes` | ← `use-case-sandbox-environments` |

### Compare (Phase 5)
`/compare` index plus `/compare/helm`, `/compare/argocd-applicationset`, `/compare/crossplane`,
`/compare/custom-operator`, `/compare/terraform`. Listed in one data file so they cross-link.

### Project
| URL | Source |
|---|---|
| `/changelog` | NEW, generated from `CHANGELOG.md` at the repository root (CONTENT.md "Changelog") |
| `/roadmap` | ← `roadmap` (URL unchanged) |
| `/ai` | NEW (Phase 6): llms.txt, agent skill, copyable prompts |
| `/docs/contribute/development` | ← `development` + `local-development-minikube` (merged) |
| `/docs/contribute/datasource-adapter` | ← `contributing-datasource` |
| `/blog`, `/blog/<slug>` | unchanged |

## Merges

| Merged into | From | Why |
|---|---|---|
| `/docs/contribute/development` | `development`, `local-development-minikube` | Same audience and task; the Quick Start keeps the user-facing path |
| `/docs/operate/security` | `security`, `multi-tenant-isolation` | Isolation is a security topic; half the content repeated |
| `/docs/concepts/rollouts` | rollout sections of `api-lynqform`, `policies-operations`, `api-lynqnode` | Rollout behavior was spread over three pages |
| `/docs/reference/metrics` | metric tables in `monitoring`, `prometheus-queries` | One generated table instead of two hand-kept ones |

## Landing page

Six sections, down from twelve. No counts or self-congratulating numbers. Output, YAML and
screenshots are captured from a real run. A drawing uses the names, numbers and states of one.

1. **Hero.** Headline and subheadline from POSITIONING.md. Primary CTA "Try the guided demo" →
   `/playground`; secondary "Local Quick Start" → `/docs/quickstart`. Below them, one picture of the
   demo's session in three layers: the `customers` table, Lynq, and `kubectl get pods`, with one line
   per customer from the row to the pod. The visitor picks MySQL, PostgreSQL or SQLite. The terminal
   under the picture plays an example until the visitor takes over, and the picture follows it. Then
   the copyable `helm install` commands.
2. **Create and remove stacks with the active column.** One large row with a working switch, and the
   stack that row gets. The stack is built once when it comes into view, then the visitor switches
   it off and on. The states, their order and their timing are recorded in the Playground; only the
   wait for the sync is shorter. How it works (sync interval, Server-Side Apply, `dependIds`, drift,
   deletion) stays in the docs.
3. **Manage each stack from sign-up to cleanup.** Five cards: limits from row values, a rollout in
   stages, status and errors for each customer, an unreachable database, and what to keep at
   cleanup. A title says what the reader can do; a failure is only an example in the text. Each card
   is drawn finished and plays its change on hover, on keyboard focus, or once in view on a touch
   screen.
4. **How Lynq compares.** With a script, Helm and your own operator: three short contrasts, each
   linking to its `/compare` page.
5. **Use cases.** Six gallery cards → `/examples/*`.
6. **Get started.** `helm install`, Quick Start, GitHub.

Dropped as separate sections: `FeatureGrid`, `BeforeAfter` (folded into 4), `LiveTransform`
(folded into 1 and 2), `ScaleTopology` and `DashboardShowcase` (replaced by 3), `CapabilitiesStrip` (counts are not a reason to use Lynq),
`LatestBlog` (moves to the blog link in the nav and footer).

## Redirects

`redirects.json` maps every URL that was ever public to where it lives now. An entry is never
deleted. The build writes a static redirect page for each one (`<meta http-equiv="refresh">` plus
`<link rel="canonical">`, because GitHub Pages has no server-side redirects). A page that kept its
URL maps to itself. `scripts/check-links.mjs` fails if any entry stops leading to a real page.
