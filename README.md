<div align="center">

<img src="website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Provision Kubernetes resources from database rows.

Lynq is a Kubernetes operator. It creates a stack from your template for each active row,
applies changes as rows and templates change, and removes the stack when the row is deactivated or deleted.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](go.mod)

[Quick Start](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [Docs](https://lynq.sh/docs/why) · [Examples](https://lynq.sh/examples)

[English](README.md) · [한국어](docs/i18n/README.ko.md) · [日本語](docs/i18n/README.ja.md) · [简体中文](docs/i18n/README.zh.md) · [Español](docs/i18n/README.es.md) · [Deutsch](docs/i18n/README.de.md) · [Français](docs/i18n/README.fr.md) · [Português](docs/i18n/README.pt.md)

</div>

<!-- Keep "scheme:dark" without a space in the first source. For a visitor who fixed GitHub's theme, GitHub
     replaces every condition that contains "prefers-color-scheme: dark", which would drop reduced motion. -->
<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="docs/images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/readme-loop-dark.webp">
    <img src="docs/images/readme-loop-light.webp" width="100%" alt="A customers table on the left, Kubernetes on the right. While the omega row is active, Lynq keeps a LynqNode, a Deployment and a Service named omega-web. When the row is switched off, Lynq removes them.">
  </picture>
</a>

## What changes with Lynq

| Today | With Lynq |
|---|---|
| Sign-up runs a script. It stops halfway, so you add retries and a queue. | Insert a row. Lynq creates the stack on the next sync and retries what fails. |
| One new image tag means a loop over every customer. | Change one template. [maxSkew](https://lynq.sh/docs/reference/lynqform) limits how many stacks update at once. |
| A customer left months ago. Their Pods are still running. | Deactivate the row. Lynq [removes the stack](https://lynq.sh/docs/concepts/policies). |

The same works for preview branches, developer sandboxes or anything else you keep one row for.

## Example

Start with a table that lists your customers:

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

Write one template for what each customer gets:

```yaml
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
        # … image: "{{ .image }}"
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-web"
      dependIds: [app]        # applied after the Deployment
      # …
```

Lynq creates a Deployment and a Service for `acme` and for `gamma`. `beta` is inactive, so it gets
nothing. The full files are in [`examples/customer-web/`](examples/customer-web).

## How it works

| Resource | What it does |
|---|---|
| **LynqHub** | Reads rows from your database every 30 seconds by default. |
| **LynqForm** | Defines the resources each row gets, as Go templates. |
| **LynqNode** | Applies one LynqForm for one row and reports whether the resources are Ready. Lynq creates it. |

You can also choose what happens to resources when a row is deleted
([policies](https://lynq.sh/docs/concepts/policies)), and limit how many LynqNodes a template change
updates at once ([maxSkew](https://lynq.sh/docs/reference/lynqform)).

## Install

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

Then follow the [Quick Start](https://lynq.sh/docs/quickstart), or
[try it in your browser](https://lynq.sh/docs/try) without installing anything.

## Is it a fit?

Lynq fits when a database table already lists what should run, and each row needs the same kind of
stack with different values. Before you choose it:

- It reads **MySQL, PostgreSQL and SQLite** ([datasources](https://lynq.sh/docs/guides/datasource)).
- It **polls**, so a row change is applied on the next sync.
- It manages **Kubernetes resources only**. For cloud resources, use it with [Crossplane](https://lynq.sh/docs/integrations/crossplane).
- It has **no approval step**. If every change needs a review, use a Git-based workflow.

## Find what you need

| I want to… | Go to |
|---|---|
| Understand the idea | [Why Lynq](https://lynq.sh/docs/why), [Architecture](https://lynq.sh/docs/concepts/how-it-works) |
| See a template's output without a cluster | [Playground](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| Copy a working setup | [Examples](https://lynq.sh/examples) |
| Write templates | [Template guide](https://lynq.sh/docs/guides/templates), [LynqForm reference](https://lynq.sh/docs/reference/lynqform) |
| Use it with Argo CD or Flux | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| Run it in production | [Monitoring](https://lynq.sh/docs/operate/monitoring), [Dashboard](https://lynq.sh/docs/operate/dashboard), [Upgrade](https://lynq.sh/docs/upgrade) |
| Fix a problem | [Troubleshooting](https://lynq.sh/docs/operate/troubleshooting), [Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| Contribute | [Contributing](CONTRIBUTING.md), [Development guide](https://lynq.sh/docs/contribute/development) |

## Status

Used in production. E2E-tested on Kubernetes v1.32–v1.34. Licensed under [Apache 2.0](LICENSE).
