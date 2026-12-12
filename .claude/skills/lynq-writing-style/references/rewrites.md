# Before and after

Pairs from Lynq's own docs. Each "before" is real text from the repository at the time this skill
was written; each "after" keeps the claim and changes only the prose, unless the note says a fact
was checked or corrected.

## Em-dash as a clause joiner

**Before** (`docs/concepts/how-it-works.mdx`)

> Every `ForceReapplyInterval`, the controller bypasses the per-resource skip check and re-applies
> every child resource unconditionally — the backstop for external mutations that preserved
> `applied-hash` on a child resource.

**After**

> Every `ForceReapplyInterval` (10 minutes), the controller re-applies every child resource without
> the per-resource skip check. This catches external edits that kept the `applied-hash` annotation.

The appositive after the dash becomes its own sentence. The interval was checked:
`ForceReapplyInterval = 10 * time.Minute` in `internal/controller/lynqnode_controller.go`.

## Em-dash before a forced triplet

**Before** (`examples/blue-green.mdx`)

> Traffic switches within the next sync interval — no YAML edits, no `helm rollback`, no kubectl
> involved.

**After**

> Traffic switches within the next sync interval. You change one column; nothing else is edited.

The three "no" items said one thing. The claim (one column, one sync interval) stays.

## Em-dash in definitions

**Before** (`docs/concepts/glossary.mdx`)

> **activate** — The database column mapped to control whether a row provisions resources.

**After**

> **activate**: the column that decides whether a row provisions resources.

## Not X but Y

**Before** (`blog/why-i-built-lynq.mdx`)

> While using Tenant Operator, I realized this wasn't just a tool for tenant provisioning. The core
> pattern was simple: **"Automatically provision Kubernetes resources based on data from
> somewhere"**

**After**

> While using Tenant Operator, I realized the pattern was more general than tenant provisioning:
> provision Kubernetes resources from rows in a database, whatever the rows describe.

The knocked-down "just a tool" goes; the positive claim stays, and "automatically" is dropped
because the sentence already says what drives it.

## Strength adjective with no proof

**Before** (`blog/why-i-built-lynq.mdx`)

> Building these safety features one by one brought it to production-ready level.

**After**

> These safety features, added one at a time, are what made me comfortable running it in production.

"production-ready" is a verdict the reader cannot check (POSITIONING.md bans it). The rewrite keeps
the author's judgment but owns it as a judgment. It does not invent a reason ("each one after an
incident") that the post never gave: that would be a new claim.

## "real-time" and "quickly"

**Before** (`docs/concepts/how-it-works.mdx`)

> The 30-second periodic requeue (`RequeueAfter: 30s`) ensures child resource status changes (e.g.,
> a Deployment becoming Ready) are reflected in the LynqNode status quickly, without relying solely
> on watch events.

**After**

> Each LynqNode is also requeued every 30 seconds (`RequeueAfter: 30s`), so a status change that no
> watch event reported (a Deployment becoming Ready) reaches the LynqNode status within 30 seconds.

"quickly" becomes the bound the requeue gives.

## Rhetorical question

**Before** (`blog/why-i-built-lynq.mdx`)

> It was stable and not bad. But isn't reducing these small, repetitive tasks what engineers do
> best?

**After**

> It was stable. It was also a repetitive task, and repetitive tasks are what engineers automate.

## Exclamations in a scenario

**Before** (`killercoda/lynq-quickstart/step6.md`)

> You should see a new `delta-co-webapp-template` LynqNode!

**After**

> A new LynqNode, `delta-co-webapp-template`, appears.

## Unearned ending

**Before** (`blog/why-i-built-lynq.mdx`)

> Ultimately, I want to simplify infrastructure deployment and operations that have become overly
> complex. So people can say "With Lynq, I don't worry about deployment" or "Lynq handles
> zero-downtime automatically."

**After**

> Behind all of it, I want deployment and operations to be simpler than they have become.

The quoted hopes promised zero downtime, which Lynq does not guarantee. The goal stays in the
post's own terms; a sharper-sounding goal would be a new claim.

## Vague claim made specific

**Before** (landing, `website/app/(en)/(home)/page.tsx`)

> Switch traffic per node without downtime using one SQL UPDATE. Revert it with another.

**After**

> Run blue and green Deployments per node and point the Service at one with a SQL UPDATE. Revert
> it with another.

"without downtime" is not something Lynq measures. The example's mechanism (both Deployments
running, the Service selector following `active_color`) is what the reader can rely on.
