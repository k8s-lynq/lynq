<div align="center">

<img src="website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Infrastructure as Data for Kubernetes

Your database already lists what should run. Lynq turns each row into a set of Kubernetes
resources, keeps them in sync as the row changes, and removes them when the row goes away. You do
not write a controller.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](go.mod)

[Website](https://lynq.sh) · [Why Lynq](https://lynq.sh/docs/why) · [Quick Start](https://lynq.sh/docs/quickstart) · [Try it in your browser](https://lynq.sh/docs/try)

</div>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="website/public/visuals/lynq-loop-dark.gif">
    <source media="(prefers-color-scheme: light)" srcset="website/public/visuals/lynq-loop-light.gif">
    <img src="website/public/visuals/lynq-loop-light.gif" width="760" alt="Animation: a table with rows acme, beta (inactive), gamma. Each active row gets its own stack of Kubernetes resources; beta gets none. A new row, delta, gets a new stack. A resource changed by hand turns red and is put back. When gamma is deactivated, its stack is removed. The cluster always matches the table.">
  </picture>
</p>

## What it does

You run one stack per customer, device, project or preview branch, and the list of what should
exist is already in a database table. Lynq keeps the cluster matching that table:

- **Insert a row** → its Deployments, Services, Ingresses and anything else you template are created.
- **Change a row** → the change is applied to its resources.
- **Someone edits a resource by hand** → Lynq puts the template's values back.
- **Deactivate or delete the row** → its resources are cleaned up (or kept, if you say so).

A table, a hub that reads it, and a form that says what to create for each row:

```sql
-- examples/customer-web/rows.sql
INSERT INTO customers (id, active, image, plan) VALUES
  ('acme',  TRUE,  'nginx:1.27', 'pro'),
  ('beta',  FALSE, 'nginx:1.27', 'basic'),
  ('gamma', TRUE,  'nginx:1.27', 'basic');
```

```yaml
# examples/customer-web/lynqform.yaml (excerpt)
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: web
spec:
  hubId: customers            # the LynqHub that reads the table
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-web"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        # … image: "{{ .image }}", labels with "{{ .plan }}"
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-web"
      dependIds: [app]        # applied after the Deployment
      # …
```

Result: `acme-web` and `gamma-web`, each with its Deployment and Service. `beta` gets nothing until
it is activated. Full files: [`examples/customer-web/`](examples/customer-web).

## How it works

| Resource | What it is |
|---|---|
| **LynqHub** | Connects to your datasource and reads the rows every `syncInterval` (default 30s). Maps columns to template variables. |
| **LynqForm** | The blueprint: the resources to create for each active row, as Go templates (with Sprig functions). |
| **LynqNode** | Created for every active row × LynqForm. Applies its resources with Server-Side Apply, in dependency order, and reports whether they are Ready. |

Lifecycle policies decide what happens on creation, deletion and conflicts with other tools
([policies](https://lynq.sh/docs/concepts/policies)); `dependIds` and readiness gates order the
apply ([dependencies](https://lynq.sh/docs/concepts/dependencies)). `spec.hooks` on a LynqForm runs
Jobs before and after each LynqNode is applied or deleted, for migrations or external cleanup
([lifecycle hooks](https://lynq.sh/docs/concepts/lifecycle-hooks)).

## Rolling out a template change

A template change does not hit every row at once. `maxSkew` lets only a few LynqNodes update at a
time; one that is not Ready holds its slot, so the rollout waits for it. To redeploy a mutable tag such as
`latest` the same way, set `spec.rollout.restartedAt` on the LynqForm
([guide](https://lynq.sh/blog/redeploy-latest-from-ci)).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="website/public/visuals/rollout-maxskew-dark.gif">
    <source media="(prefers-color-scheme: light)" srcset="website/public/visuals/rollout-maxskew-light.gif">
    <img src="website/public/visuals/rollout-maxskew-light.gif" width="760" alt="Animation: nine LynqNodes on v1. The template changes to v2. Without a limit all nine would update at once. With maxSkew: 3, only three pass through a gate at a time; each leaves when Ready on v2 and the next one enters. A slow node stays not Ready and keeps its slot while the next node waits. All nine end on v2, never more than three updating at once.">
  </picture>
</p>

Every failure state has a Prometheus metric, an alert rule and a
[runbook](https://lynq.sh/docs/operate/runbooks). The [Lynq Dashboard](https://lynq.sh/docs/operate/dashboard)
shows every Hub, Form and Node and highlights the ones that need you:

<video src="https://github.com/user-attachments/assets/437b8e2a-2f72-463b-8b51-de4bceb89ddc" controls muted playsinline style="max-width: 100%;"></video>

## Is it a fit?

**Good fit** when a table already describes what should exist (one row per stack), the stacks share
a structure and differ by values, and they change often enough that doing it by hand or per pull
request costs you.

**What Lynq does not do:**

- **MySQL, PostgreSQL and SQLite only**: rows are read from a table or view. See the [PostgreSQL manifest](examples/datasources/postgresql.yaml), [SQLite manifest](examples/datasources/sqlite.yaml), and [datasource guide](https://lynq.sh/docs/guides/datasource).
- **Polling, not change capture**: a row change is applied within `syncInterval`.
- **Kubernetes resources only**: cloud resources go through a Kubernetes API such as
  [Crossplane](https://lynq.sh/docs/integrations/crossplane), which a LynqForm can template.
- **No approval step per change**: if every change needs a human sign-off, a Git-based workflow fits better.
- **Not a replacement for GitOps**: keep cluster-level configuration in Git
  ([Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux));
  let Lynq manage the per-row layer.

## Get started

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

cert-manager is required ([installation](https://lynq.sh/docs/install)).

- **[Try it in your browser](https://lynq.sh/docs/try)**: a disposable cluster, nothing to install (about 10 minutes).
- **[Quick Start](https://lynq.sh/docs/quickstart)**: the same flow on a local cluster.
- **[Playground](https://lynq.sh/playground)** or **[`lynq render`](https://lynq.sh/docs/reference/cli)**: see what a LynqForm creates for each row, with no cluster.
- **[Examples](https://lynq.sh/examples)**: preview environments, database per tenant, blue-green, custom domains and more.

## Documentation

Everything is at **[lynq.sh](https://lynq.sh)**:
[concepts](https://lynq.sh/docs/concepts/how-it-works) ·
[templates](https://lynq.sh/docs/guides/templates) ·
[datasource](https://lynq.sh/docs/guides/datasource) ·
[API reference](https://lynq.sh/docs/reference/api) ·
[monitoring](https://lynq.sh/docs/operate/monitoring) ·
[troubleshooting](https://lynq.sh/docs/operate/troubleshooting) ·
[blog](https://lynq.sh/blog)

## Contributing

Contributions are welcome: bug fixes, features, docs, datasource adapters and use cases.

```bash
git clone https://github.com/k8s-lynq/lynq.git && cd lynq
make install   # install CRDs into the current cluster
make run       # run the controller locally
make test      # unit tests
```

- [Development guide](https://lynq.sh/docs/contribute/development) · [Contributing guidelines](CONTRIBUTING.md) · [Add a datasource](https://lynq.sh/docs/contribute/datasource-adapter)
- [Report an issue](https://github.com/k8s-lynq/lynq/issues/new) · [Discussions](https://github.com/k8s-lynq/lynq/discussions) · [Roadmap](https://lynq.sh/roadmap)

## Project status

Used in production. E2E-tested on Kubernetes v1.32–v1.34. Licensed under the
[Apache License 2.0](LICENSE). Copyright 2025 Lynq Operator Authors.

<a href="https://www.star-history.com/#k8s-lynq/lynq&type=timeline&legend=top-left">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=k8s-lynq/lynq&type=timeline&theme=dark&legend=top-left" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=k8s-lynq/lynq&type=timeline&legend=top-left" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=k8s-lynq/lynq&type=timeline&legend=top-left" />
 </picture>
</a>
