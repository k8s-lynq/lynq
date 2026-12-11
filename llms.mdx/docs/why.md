# Why Lynq (/docs/why)

Lynq is a Kubernetes operator that provisions and reconciles a set of Kubernetes resources for every active row in your database. Insert a row and its resources appear. Change the row and they follow. Deactivate or delete it and they are cleaned up. You do not write a controller.

## What problem does it solve? [#what-problem-does-it-solve]

<video controls playsInline preload="none" poster="/visuals/paper-sign-up.jpg" width={1280} height={720} className="w-full rounded-lg border border-fd-border" aria-label="Silent two-minute paper cut-out story. A company signs up and its workspace should appear. An architect starts with a script. It stops halfway, so they add retries, a queue, an updater and a cleaner, until one broken part stops the whole machine. A single Lynq card then replaces the machine, and the same sign-ups lead to the same workspaces.">
  <source src="/visuals/paper-sign-up.mp4" type="video/mp4" />
</video>

You run one stack per customer, device, project or preview branch, and the list of what should exist is already in a database table. Getting the cluster to match it usually takes one of three things:

- **A script or CI job per change.** It stops halfway, so you add retries, then a queue, then an updater for every customer, then a cleaner for the ones who left. Each is one more part that can break.
- **A Helm release per row.** Every row is a release to install, upgrade and delete, and a chart change means upgrading every release, usually in a loop you write.
- **A custom operator.** It works, but you now own a controller, its CRDs, RBAC, metrics and upgrades.

Lynq is that operator, written once: the table says what should exist, and Lynq keeps the cluster matching it.

## How does it work? [#how-does-it-work]

<Illustration id="lynq-loop" />

Lynq has three custom resources:

- **LynqHub** connects to the database, reads the rows every `syncInterval` (default 30s), and maps columns to template variables.
- **LynqForm** is the blueprint: the Deployments, Services, Ingresses, Jobs and other resources to create for each active row, written as Go templates.
- **LynqNode** is created for every active row × LynqForm. A hub with 3 active rows and 2 forms has 6 LynqNodes. Each one applies its resources with Server-Side Apply, in dependency order, and reports whether they are Ready.

Operations become data changes:

```sql title="examples/customer-web/rows.sql (excerpt)"
INSERT INTO customers (id, active, image, plan) VALUES ('delta', TRUE, 'nginx:1.27', 'pro');  -- provision
UPDATE customers SET image = 'nginx:1.28' WHERE id = 'delta';                               -- roll out
UPDATE customers SET active = FALSE WHERE id = 'delta';                                     -- clean up
```

Read [How it works](/docs/concepts/how-it-works) for the controllers and the reconcile loop.

## When is Lynq a good fit? [#when-is-lynq-a-good-fit]

- A table already describes what should exist, one row per stack.
- The stacks share a structure and differ by values (image, plan, domain, size).
- Stacks are created, changed or removed often enough that doing it by hand or per pull request is a cost.
- You want the cluster corrected when someone edits a resource by hand, and cleaned up when a row goes away.

Lynq works alongside GitOps: keep cluster-level configuration (operators, CRDs, policies) in Git, and let Lynq manage the per-row layer. See [Argo CD](/docs/integrations/argocd) and [Flux](/docs/integrations/flux).

## What does Lynq not do? [#what-does-lynq-not-do]

- **Polling, not change capture.** Each hub reads its table or view every `syncInterval`, so a change is picked up within that interval. See [Configure a datasource](/docs/guides/datasource).
- **Kubernetes resources only.** Cloud resources (databases, buckets, DNS) go through a Kubernetes API such as [Crossplane](/docs/integrations/crossplane) or [ExternalDNS](/docs/integrations/external-dns), which a LynqForm can template. A [lifecycle hook](/docs/concepts/lifecycle-hooks) Job can run a step against outside state, such as a migration or removing an account. Lynq runs it but does not track what it created.
- **No approval step per change.** A row change is applied. If every change needs a human sign-off, a Git-based workflow fits better.
- **Not a replacement for GitOps** for cluster-level configuration.
- **One active controller.** Leader election provides it; two simultaneously active leaders are not fenced.

## When is something else the better choice? [#when-is-something-else-the-better-choice]

| If… | Prefer |
|---|---|
| Infrastructure changes are rare (monthly) and each needs review | Terraform or GitOps with pull requests |
| The resources are mostly cloud services, not Kubernetes objects | Terraform, or Crossplane on its own |
| Each stack is different, not one template with different values | Helm or Kustomize per stack |
| There is no table of what should exist | GitOps; Lynq needs the rows |

## Next [#next]

See it work in a disposable cluster with [Try Lynq in your browser](/docs/try), or run the [Quick Start](/docs/quickstart) on your machine.