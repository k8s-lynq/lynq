# Changelog

All notable changes to Lynq. Each release lists what an operator running Lynq will notice: CRD fields, controller behavior, metrics, alerts, the Helm chart, the CLI and the dashboard.

## [Unreleased]

### Breaking
- The Dashboard API no longer serves `GET /api/v1/resources`. Use `GET /api/v1/nodes/{name}/resources` to inspect resources managed by a LynqNode.
- The Dashboard API now requires `namespace` on `GET /api/v1/events`. Requests without it return HTTP 400.

### Changed
- `lynq render -o yaml` prints a comment for each skipped row or row-form pair and exits with status 1 after writing the YAML. JSON output still exits with status 0 when it prints a result.
- The Dashboard serves its UI and API from the same origin and no longer grants cross-origin reads via CORS.
- The Dashboard removes its Docker Compose setup. Use the local development servers or the Dashboard image.

### Fixed
- The Dashboard shows LynqForms with `Valid=False` as Failed. Topology uses the LynqHub's `Ready` condition for hub status.
- The Dashboard's local Docker examples publish the port on `127.0.0.1`.
- The Dashboard shows each LynqNode's UID and finds LynqNodes by UID on the Nodes page. The LynqHub page lists its `extraValueMappings`.
- The Dashboard opens the right LynqHub when several namespaces have one with the same name. Its search lists a LynqHub and a LynqForm with the same name as separate results.
- With several LynqHubs, Topology no longer draws an extra hub named `root`. LynqNode names in Topology are no longer upside down.
- Dashboard colors follow the theme selected in the Dashboard, not the operating system's setting.
- `lynq render` ignores LynqForms in other namespaces and prints a note to stderr.
- Lynq reuses the live object from apply to check readiness, saving one API read per resource waiting for readiness.
- Lynq watches only metadata for resources such as Secret and ConfigMap, reducing cache memory in shared clusters.
- Lynq frees cached renders when resources are removed from a LynqForm.
- Lynq calculates rollout status without deep-copying every LynqNode of the form.
- With `deletionPolicy: Retain`, Lynq removes only the LynqNode owner reference and preserves references to other owners.
- Lynq reports invalid resource IDs or missing dependencies as `InvalidDependencies` and reserves `DependencyCycle` for cycles.
- Lynq waits for a running apply hook Job before starting the next revision, even if the new revision removes the hook.
- Lynq records apply hook Job names before creation so a failed status update cannot let the next revision overlap a running hook.
- A LynqNode that holds a `maxSkew` slot can use it to apply a correction from its database row. Other nodes still wait for a free slot.
- The LynqHub reports when the API server accepts a deletion request. It skips terminating nodes and emits one `NodeDeletionFailed` warning per sync with failures.
- The LynqHub skips every pair that generates the same LynqNode name and reports the collision in `InvalidDatasourceRows`.
- `lynq render` and the Playground skip the same invalid datasource rows as the LynqHub and show why each entry was skipped.
- `lynq render` preserves the spelling of JSON numbers, including every digit of large integers.
- MySQL and PostgreSQL accept IPv6 addresses with or without brackets in `host`.
- The LynqForm controller retries validation after one minute, so a form can become valid when its LynqHub is created later.
- The admission webhook rejects new LynqHubs whose names cannot be used as `lynq.sh/hub` label values on LynqNodes.
- The LynqForm admission webhook rejects malformed `targetNamespace` templates before LynqNodes render them.
- Lynq retries failed LynqNode status writes up to three times without waiting for the next reconcile.
- Lynq preserves a condition’s `lastTransitionTime` when only its `reason` or `message` changes.
- Lynq keeps checking readiness after creating a resource with `creationPolicy: Once` and `waitForReady: true`.
- After a resource switches from `merge` or `replace` to `apply`, Lynq no longer conflicts with its own earlier writes, and it removes fields the template no longer sets. If a resource switched before this release and is not in conflict, its leftover fields stay until you remove them. If it is stuck in conflict, Lynq applies its current template after the upgrade. This can remove leftover fields and restart Pods. For example, `replicas` returns to 1 if the template no longer sets it.
- Lynq counts a Job as Ready only when it reports `Complete=True` without `Failed=True`.
- Lynq reports the same dependency error on each reconcile of an unchanged LynqNode.
- LynqHub counts ready and failed LynqNodes only for valid form and active-row pairs. It excludes terminating LynqNodes.
- Lynq retries pending cleanup of resources removed from the spec when their LynqNode is deleted.
- With `skipOnDependencyFailure: false`, a resource waits for dependencies that are still progressing, even when another dependency has failed.
- Resources without `nameTemplate` are tracked by their rendered `metadata.name` so Lynq can clean them up when removed.
- Lynq uses the recorded API version to clean up removed raw manifests.
- A PostgreSQL LynqHub reports `Ready=False` when the server stops answering during a query. Before, its sync waited without a limit and could hold up the other LynqHubs.
- In local mode, the Dashboard accepts only loopback Host headers. Requests that change state require JSON and an Origin matching the request URL when the header is present.
- The Dashboard Ingress documentation now requires an authenticating proxy such as oauth2-proxy before exposure. The Dashboard has no built-in authentication.
- `make run` sets `ENABLE_WEBHOOKS=false` so the manager starts locally without a webhook certificate. The Helm chart rejects `webhook.enabled=false` before deployment.
- The Dashboard looks up resource policies in the LynqNode's namespace, so same-named LynqForms in different namespaces show their own policies.
- The Dashboard builds topology and filters by LynqForm without scanning every edge for each node.
- Overview and topology show rolling or recovering LynqNodes as Pending. Failed resources or a True Conflicted or Degraded condition take precedence over Ready.
- The Dashboard shows a LynqForm as Failed when its rollout reports Failed. A form that has yet to become ready shows Pending.
- Topology counts failed LynqNodes for each LynqForm, including when resources are expanded. The Forms list and detail show the total and ready counts published by LynqForm.
- The LynqNode detail page ignores responses from earlier requests after you navigate to another node.
- Artifact Hub no longer marks stable Helm chart releases as pre-releases. The chart's description matches the README, and its home page is `https://lynq.sh`.
- The Helm chart's Dashboard starts. Before, its Pod crashed on start because the container had no command. **If a release already sets `dashboard.enabled=true`, the Dashboard starts running after the upgrade, and it is reachable through its Ingress, `LoadBalancer` or `NodePort` if you configured one. The Dashboard has no login.** Before you upgrade, require authentication through a proxy such as oauth2-proxy, or set `dashboard.enabled=false`.
- The Dashboard shows Namespace resources and their policies on the LynqForm page and in topology.
- The Dashboard's orphaned resource list includes NetworkPolicies, PodDisruptionBudgets, HorizontalPodAutoscalers and, when all namespaces are shown, Namespaces.
- The Dashboard shows the name of a managed resource that it cannot read, instead of "Unknown".
- In local mode, the Dashboard reads every file when `KUBECONFIG` lists several.
- The sample links that Helm prints after installation now point to existing files.
- Lynq cleans up a resource removed from a LynqForm even if the LynqNode status does not list the resource yet. Before, the resource could stay in the cluster.
- The LynqHub no longer records a LynqNode's rollout as complete from the `Ready` condition of the previous revision.
- Deleting a LynqHub no longer leaves behind a resource that has the same kind and name as a `deletionPolicy: Retain` resource in another namespace.
- The Dashboard's search finds every LynqNode, not only the first 20. It also works on Topology and the detail pages.
- The Dashboard shows an error when it cannot load LynqHubs, LynqForms or LynqNodes. Before, it showed an empty list.
- Topology no longer mixes up two objects whose namespace and name join to the same text, for example `a-prod` in `team` and `prod` in `team-a`.
- Topology ignores a saved filter for a LynqForm or namespace that no longer exists. Before, it showed only the LynqHubs.
- The Dashboard loads the resources of a LynqNode that has more than about 80. Before, its limit of 5 Kubernetes requests per second made the request time out.
- Topology centers and fits the graph again whenever the window size changes. Before, the graph could stay off center, for example when only the width changed.
- When a refresh removes nodes from Topology, the search counter stays within the number of matches, and the tooltip of a removed node closes.
- The Events tab in Topology says when an object has no events. Before, it was blank if an object of another kind with the same name had events.
- The Dashboard wraps long names on the LynqHub, LynqForm and LynqNode pages. Before, a long name pushed the status badge out of its card and over the next one.
- Topology shows a LynqNode under its LynqHub when its LynqForm no longer exists, for example while a delete hook still runs. Before, the LynqNode was not drawn.
- Topology clears the graph when the last LynqHub is deleted. Before, the deleted objects stayed on the screen.
- The LynqHub and LynqForm detail pages ignore responses from earlier requests after you navigate to another object.
- After an upgrade, browsers load the new Dashboard. Before, a browser could keep showing the previous version from its cache.
- The Dashboard works in a narrow window: the sidebar shrinks to icons. The icon buttons in the sidebar and header, and the search dialog, now have names for screen readers.
- The LynqNode page no longer says that its resource list leaves out failed resources. It now points to the LynqNode's events, which name the failed resources and the cause.

### Performance
- Each LynqHub sync that checks `maxSkew` shares one live LynqNode list across forms. Ready nodes with recorded rollout completion skip live workload checks.
- Ready LynqNodes created before the rollout completion marker also skip live workload checks for `maxSkew`.
- LynqHub and LynqForm status updates no longer trigger an extra LynqHub database sync.

## [1.3.1] - 2026-12-17

### Breaking
- Lynq removed the Sprig functions `env`, `expandenv` and `getHostByName`. Templates that call them now fail to render. Row values are no longer evaluated as templates. ([#101](https://github.com/k8s-lynq/lynq/pull/101))
- Lynq quotes MySQL table and column names in queries to prevent SQL injection through a LynqHub's table and value mappings. Queries now fail if `mysql.table` contains a backtick-quoted name or a SQL expression such as a subquery. Set `mysql.table` to the table name or `database.table` without backticks. ([#100](https://github.com/k8s-lynq/lynq/pull/100))
- `syncInterval` requires a positive integer without leading zeros followed by `s`, `m`, or `h`. The default is `30s`. ([#106](https://github.com/k8s-lynq/lynq/pull/106))

### Fixed
- Lynq repairs a templated target namespace stored on a LynqNode only if it matches the current LynqForm template. If the template changed, the resource reports `invalid targetNamespace` until the update reaches that LynqNode. ([#101](https://github.com/k8s-lynq/lynq/pull/101))
- Resource counts in LynqHub and LynqNode events now include every resource kind declared in the LynqForm. ([#109](https://github.com/k8s-lynq/lynq/pull/109))
- Lynq preserves each value matched by an `ignoreFields` wildcard at its own path. For example, each container keeps its own image when you ignore `containers[*].image`. ([#103](https://github.com/k8s-lynq/lynq/pull/103))
- Changes to ignored fields in the cluster leave the applied hash and readiness timeout clock unchanged. After upgrading, Lynq re-applies resources that use `ignoreFields` once to record the new hash. ([#103](https://github.com/k8s-lynq/lynq/pull/103))
- The Dashboard blocks Secret reads, hides Secret template values, and omits orphaned Secrets from topology. The Helm dashboard role no longer grants access to Secrets. In local mode, the server now listens on `127.0.0.1:8080` by default. Use `-addr` to override the address. ([#102](https://github.com/k8s-lynq/lynq/pull/102))
- When a database query fails, the LynqHub keeps its node counts and retries after `syncInterval`. ([#106](https://github.com/k8s-lynq/lynq/pull/106))
- A healthy LynqNode uses the 10-minute force-reapply cycle for periodic checks. A node that is waiting for readiness or retrying a resource uses a 30-second interval. Hooks can request an earlier check. ([#106](https://github.com/k8s-lynq/lynq/pull/106))
- The LynqHub skips invalid UIDs, all active rows with a duplicate UID, and pairs that would produce an invalid LynqNode name. It emits one `InvalidDatasourceRows` warning per sync that finds any of these entries. Existing LynqNodes for skipped pairs are left unchanged. ([#106](https://github.com/k8s-lynq/lynq/pull/106))
- Lynq retries orphan cleanup if it cannot read the resource's deletion policy. A temporary API error can no longer cause a resource with `deletionPolicy: Retain` to be deleted. ([#104](https://github.com/k8s-lynq/lynq/pull/104))
- LynqNode cleanup only deletes resources that the node controls or tracks by label. A same-named ConfigMap that Lynq failed to adopt stays in the cluster. ([#104](https://github.com/k8s-lynq/lynq/pull/104))
- Changing a resource's `id` in a LynqForm preserves the existing object when its kind, namespace and name stay the same. ([#104](https://github.com/k8s-lynq/lynq/pull/104))
- Lynq keeps the LynqNode finalizer and retries if it fails to delete a tracked resource without an owner reference, such as a resource in another namespace. ([#104](https://github.com/k8s-lynq/lynq/pull/104))
- The Helm Dashboard role grants read access to LynqHub, LynqForm and LynqNode in the `operator.lynq.sh` API group. These views failed to load with the previous role. ([#105](https://github.com/k8s-lynq/lynq/pull/105))
- The Dashboard lists the variables defined in a LynqHub's `extraValueMappings` on the LynqForm details page. ([#105](https://github.com/k8s-lynq/lynq/pull/105))
- In local mode, a resource lookup already in progress keeps using the same cluster while the Dashboard switches kubeconfig contexts. ([#105](https://github.com/k8s-lynq/lynq/pull/105))
- The Dashboard looks up managed resources in their expected API group. For a raw manifest with a known `apiVersion`, it uses that API group to distinguish kinds with the same name. ([#105](https://github.com/k8s-lynq/lynq/pull/105))
- Lynq marks an apply hook as failed if its Job disappears after Lynq records the start but before it records the outcome. ([#107](https://github.com/k8s-lynq/lynq/pull/107))
- The `merge` and `replace` strategies use `lynq-operator` as the field manager for creates, patches and updates. ([#107](https://github.com/k8s-lynq/lynq/pull/107))
- `trunc63` strips trailing `-`, `.` and `_` from the result. ([#107](https://github.com/k8s-lynq/lynq/pull/107))
- Lynq renders template strings in nested arrays. ([#107](https://github.com/k8s-lynq/lynq/pull/107))
- The Dashboard reuses the cluster-wide list of orphaned resources for up to one minute between topology requests. ([#107](https://github.com/k8s-lynq/lynq/pull/107))
- Lynq frees cached render results and removes Prometheus series for a LynqNode when its deletion finishes. ([#108](https://github.com/k8s-lynq/lynq/pull/108))
- Lynq keeps the latest status updates per LynqNode while writes are in progress and flushes pending updates during graceful shutdown. ([#108](https://github.com/k8s-lynq/lynq/pull/108))

### Performance
- LynqForm status checks list only LynqNodes that reference the form. The node watch triggers a check when the form's counts or rollout status can change. ([#108](https://github.com/k8s-lynq/lynq/pull/108))

## [1.3.0] - 2026-12-14

### Added
- Lynq no longer needs cert-manager. The operator can issue its own webhook certificate, renew it 120 days before it expires, and put its CA into the webhook configurations. New installs use it by default, with Helm and with Kustomize `config/default`. An existing Helm release that uses cert-manager keeps it until you set `certManager.enabled=false`. The move keeps the old certificate trusted while pods are replaced. New: the `--webhook-cert-secret`, `--webhook-validating-config` and `--webhook-mutating-config` flags, the `lynq_webhook_cert_expiry_timestamp_seconds` metric, and the `LynqWebhookCertExpiring` alert. See [Upgrading from 1.2.1 to 1.3.0](https://lynq.sh/docs/upgrade#upgrading-from-121-to-130). ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- Website: lynq.sh and the README are available in Korean, Japanese, Chinese, Spanish, German, French and Portuguese, concept videos included. A page whose English source changed shows the English page until its translation is updated, and the website check fails on a missing or out-of-date translation.

### Changed
- **Argo CD, `helm template`, Kustomize `config/default` and `make deploy` move to the operator's certificate on upgrade.** To keep cert-manager, set `certManager.enabled: true` for Argo CD and `helm template`, or use `config/certmanager` with Kustomize. Leave cert-manager running until the upgrade is done. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- The operator pod is Ready only once its webhook server answers TLS connections, whoever issues the certificate. Before, the Service could route webhook calls to a pod that had no certificate yet. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- Helm chart: `certManager.enabled` is unset by default instead of `true`, and `certManager.install`, which did nothing, is gone. `values-local.yaml` and `values-prod.yaml` no longer configure cert-manager. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- The removal of `valueMappings.hostOrUrl` and the `.hostOrUrl` / `.host` template variables moves from 1.3.0 to 1.4.0. They stay deprecated and still work in 1.3.0. The webhook warning and the CRD field description name the new version. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- Helm chart: the `networkPolicy` values are gone. No template ever read them, so `networkPolicy.enabled: true`, which `values-prod.yaml` set, created no NetworkPolicy. Values files that still set them keep working. ([#90](https://github.com/k8s-lynq/lynq/pull/90))

### Fixed
- Helm chart: `webhook.port` now works with a port other than 9443. The manager ignored it and kept listening on 9443, so every LynqHub and LynqForm write was rejected. New manager flag: `--webhook-port`. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- Helm chart: the upgrade commands printed after an install or upgrade now keep your values. Run as printed before, they reset every other value to the chart's default. ([#89](https://github.com/k8s-lynq/lynq/pull/89))
- A LynqForm's `status.rollout.startTime` now records when the current rollout started. Before, it was set once and never reset, so every later rollout reported the first one's start time (months old on a long-lived LynqForm). A new LynqForm generation now clears `startTime` and `completionTime`, and a rollout first seen already complete gets a `startTime` too.

## [1.2.1] - 2026-12-09

### Added
- Lifecycle hooks: a LynqForm's `spec.hooks` runs Jobs at four points of each LynqNode's life. `preApply` runs before a new revision (a LynqForm change or a row change) is applied, and nothing of it is applied until the hook succeeds; `postApply` runs once every resource of the revision is Ready, and the node is `Ready` only after it, so a failing smoke test stalls a `maxSkew` rollout; `preDelete` and `postDelete` run before and after the node's resources are cleaned up, and the finalizer stays until they succeed. The periodic force-reapply and drift correction never run a hook. A failed apply hook is not retried by Lynq: the node is `Degraded` (`HookFailed`) until a new revision or a new `lynq.sh/retry-hooks` annotation value; a failed delete hook is retried with backoff (30s to 5m), unless `failurePolicy: Ignore` or `lynq.sh/skip-hooks: "true"`. Delete hooks are skipped when the node never applied anything or its namespace is terminating. Hooks read `.hook.stage`, `.hook.id`, `.hook.revision` and `.deleteReason`. New: `status.hooks` and a `HOOK` column on LynqNodes, `HookStarted`/`HookSucceeded`/`HookFailed`/`HookTimedOut`/`HookSkipped`/`HookRetryRequested` events, seven `lynqnode_hook_*` metrics, and the `LynqHookFailed`, `LynqDeletionBlockedByHook`, `LynqHookRunningLong` and `LynqHookSkipped` alert rules. ([#68](https://github.com/k8s-lynq/lynq/pull/68))
- Dashboard and Grafana show lifecycle hooks. The Dashboard shows a LynqNode's hook phase on its card, and on its page the current or failed hook run with its Job, attempt and the command that retries or skips it. `config/monitoring/grafana-dashboard.json` gains a Lifecycle Hooks row: failed hooks, running hooks with the time since each started, runs by result, p95 duration, and skipped or ignored hooks. ([#68](https://github.com/k8s-lynq/lynq/pull/68))
- The LynqHub records why it deletes a LynqNode in `lynq.sh/delete-reason` (`row-deleted`, `deactivated` or `form-unlinked`), and its `NodeDeleting`/`NodeDeleted` events name the reason instead of listing all three. ([#68](https://github.com/k8s-lynq/lynq/pull/68))
- `spec.rollout.restartedAt` on a LynqForm restarts the pods of every LynqNode's Deployments, StatefulSets and DaemonSets, like `kubectl rollout restart`, as a LynqForm rollout: `maxSkew` paces it and `progressDeadlineSeconds` stops it. Lynq copies the value into each workload's pod template as the `lynq.sh/restarted-at` annotation. Use it to redeploy a mutable image tag (`latest` with `imagePullPolicy: Always`) from CI with one patch of the LynqForm instead of a loop over Deployments. `examples/rollout-restart/restart.sh` patches the field and waits for the rollout. Verified on kind. ([#78](https://github.com/k8s-lynq/lynq/pull/78))

### Fixed
- Helm chart: `helm uninstall` no longer deletes the CRDs, and with them every LynqHub, LynqForm and LynqNode in the cluster. `crds.keep` (default `true`) was never read, so the CRDs were ordinary release resources. They now carry `helm.sh/resource-policy: keep` and `argocd.argoproj.io/sync-options: Prune=false,Delete=false`, so neither `helm uninstall` nor an Argo CD application deletion removes them, and a later `helm install` takes them over again. The policy takes effect once a release has been upgraded to this chart: uninstalling a release still on 1.2.0 or earlier deletes the CRDs. `crds.keep=false` restores the deleting behavior. `crds.annotations` is now applied too. The chart also stopped rendering the CRDs as templates, which had blanked the `{{ .uid }}` example out of the `targetNamespace` field description (`kubectl explain`). Verified on kind. ([#66](https://github.com/k8s-lynq/lynq/pull/66))
- A NetworkPolicy, HorizontalPodAutoscaler or PodDisruptionBudget removed from a LynqForm is now deleted (or, under `deletionPolicy: Retain`, marked orphaned). Before, the cleanup looked the object up as `v1`, failed with `no matches for kind`, and dropped it from `status.appliedResources` in the same pass, so it stayed in the cluster for good. A resource whose cleanup fails now keeps its `appliedResources` entry and is retried on the next reconcile, with an `OrphanCleanupFailed` warning event. A raw manifest of a kind outside the typed resource lists still cannot be cleaned up this way, because the entry records no API group, but it is now reported instead of forgotten. ([#75](https://github.com/k8s-lynq/lynq/pull/75))
- Labels and annotations written in a resource's `spec.metadata` are now kept. Lynq merges them with `labelsTemplate` and `annotationsTemplate`, which win on the same key; Lynq's own keys (`lynq.sh/node`, `lynq.sh/node-namespace`, `lynq.sh/deletion-policy`) win over both. Before, `spec.metadata.annotations` was always dropped, and `spec.metadata.labels` was dropped whenever the resource had a `labelsTemplate` or was tracked by label (a Namespace, or a resource in another namespace). A Namespace's `node-id` label, for example, never reached the cluster. Resources that set labels or annotations in `spec.metadata` are re-applied once after the upgrade with them added. ([#76](https://github.com/k8s-lynq/lynq/pull/76))
- The LynqForm webhook no longer rejects a `nameTemplate`, `labelsTemplate` or `annotationsTemplate` that uses an `extraValueMappings` variable, such as `{{ .plan }}` or `{{ .planId | default "basic" }}`. It executed these templates against a fixed set of sample variables, so `kubectl apply` failed with `map has no entry for key "plan"`. It now checks only their syntax and that every function they call exists. A variable a row does not supply is reported when that LynqNode renders, as for templates inside `spec`. ([#76](https://github.com/k8s-lynq/lynq/pull/76))
- `status.skippedResourceIds` on a LynqNode is now cleared once nothing is skipped. Before, after a failed dependency recovered, `skippedResources` dropped to 0 but the list kept the IDs that had been skipped. ([#75](https://github.com/k8s-lynq/lynq/pull/75))
- The Dashboard classifies a LynqNode the way the controller does: failed for failed or conflicted resources or `Degraded=True`, ready for `Ready=True`, pending otherwise. Before, the node list showed any `Ready=False` node as failed, so a node that was only rolling out showed red, and a Degraded node's page header said pending. The Conditions tab now shows `Degraded=True` and `Conflicted=True` as bad and `Progressing=False` as fine. ([#69](https://github.com/k8s-lynq/lynq/pull/69))

## [1.2.0] - 2026-12-07

### Added
- PostgreSQL and SQLite datasources: a LynqHub can poll PostgreSQL tables and views or an operator-mounted SQLite file, with the same value mappings and node lifecycle as MySQL. PostgreSQL defaults to TLS with hostname verification. SQLite opens the Hub namespace's dataset read-only on each sync. ([#56](https://github.com/k8s-lynq/lynq/pull/56))
- `lynq render` CLI: renders a LynqForm against rows from a CSV or JSON file and prints the objects Lynq would apply, in apply order, with no cluster or database. It runs the controllers' own rendering code, so its output and errors are what a LynqNode would get. Install with `go install github.com/k8s-lynq/lynq/cmd/lynq@latest`. ([#46](https://github.com/k8s-lynq/lynq/pull/46))

### Changed
- A conflicting resource is no longer also counted as failed. A LynqNode whose only problem is a conflict now reports `Degraded=True` with `ResourceConflicts` (`Ready=False` with `ResourcesConflicted`) and `failedResources: 0`; before, every conflict read `ResourceFailuresAndConflicts`. So `lynqnode_resources_failed` and the `LynqNodeResourcesFailed` (critical) alert leave out pure conflicts, which raise `LynqNodeResourcesConflicted` (warning) as before; `LynqNodeResourcesMismatch` now also requires no conflicts. The LynqHub's `failed` count, `maxSkew` and the LynqForm rollout still count such a node as failed (`Conflicted=True`), and its dependents are still skipped. ([#54](https://github.com/k8s-lynq/lynq/pull/54))

### Fixed
- Helm chart: `namespace.create` is now unset by default, and the chart leaves the release namespace to Helm, so `helm install ... --namespace lynq-system --create-namespace` works without `--set namespace.create=false` (it failed with `namespaces "lynq-system" already exists`). `namespace.create=false` renders nothing and looks nothing up for the release namespace. Installed into another release namespace, the chart still creates `lynq-system` when it is missing. A namespace the chart created is now always kept: it stays in the release on every upgrade and carries `helm.sh/resource-policy: keep` and `argocd.argoproj.io/sync-options: Prune=false,Delete=false`, so neither an upgrade, an uninstall, an Argo CD prune nor an Argo CD application deletion deletes it. Rendered without a cluster (`helm template`, Argo CD), the chart renders the namespace unless `namespace.create` is `false`, as the 1.1.23 default did, so an Argo CD application keeps it across the upgrade. Unless `namespace.create` is `false`, the chart looks namespaces up, which needs `get` on namespaces for the identity running Helm (and `patch` to re-apply a namespace the release created). Before, a release installed into another namespace (the chart then created `lynq-system`) **deleted `lynq-system` on its next `helm upgrade`**, the operator included; upgrade such a release straight to 1.2.0 or later, not to 1.1.23 or earlier. Verified on kind. ([#55](https://github.com/k8s-lynq/lynq/pull/55))
- A conflict or apply error hit by the periodic force-reapply now stays on the LynqNode while it lasts: a resource whose last apply failed is applied again on the next reconcile instead of being skipped, so the failure stays visible and clears within one reconcile of being resolved (a controller restart forgets it until the next periodic force-reapply). Before, the next reconcile skipped the apply (the applied-hash still matched) and reported the node as `Conflicted=False`, `Degraded=False`, so an external `kubectl patch` that took over a field stayed in place with no condition, metric or alert; only one `ResourceConflict` event showed it. Seen on kind with Lynq 1.1.23. ([#51](https://github.com/k8s-lynq/lynq/pull/51))
- A Deployment whose RollingUpdate cannot finish (new pods crash while the old ones keep serving) is no longer Ready: a Deployment is Ready only once no pod of an older ReplicaSet is left, as `kubectl rollout status` waits for. Before, the LynqNode turned Ready on the old pods while the LynqHub kept its `maxSkew` slot, so a broken LynqForm change left the rollout `InProgress` forever instead of failing the node after `timeoutSeconds` and the rollout with it (or after `progressDeadlineSeconds`, if that is shorter). The LynqHub and LynqNode controllers now share one Deployment readiness rule. ([#48](https://github.com/k8s-lynq/lynq/pull/48))
- A templated `targetNamespace` (e.g. `"{{ .uid }}-ns"`) is now rendered into the LynqNode spec. The object was already applied to the rendered namespace, but the LynqNode spec kept the template, so the LynqNode controller looked the object up in a namespace that does not exist: the resource counted as failed and its applied-resource key named the wrong namespace. The LynqHub repairs an existing LynqNode that still stores the template on its next sync: it renders the stored template with the node's stored values, so the namespace is the one its objects already live in, and writes only that, outside `maxSkew`, without touching the rollout annotations. A `targetNamespace` that does not render, or renders empty, is kept as written and fails that one resource at apply time, as before. It is rendered with the same variables the object was always applied with (an empty `hostOrUrl` falls back to the uid unless an extra mapping sets `host`/`hostOrUrl`), so existing objects stay in their namespace. A templated `targetNamespace` that renders to the LynqNode's own namespace is now a same-namespace resource (ownerReference) and loses the `lynq.sh/node` tracking labels. ([#50](https://github.com/k8s-lynq/lynq/pull/50))

## [1.1.23] - 2026-10-26

### Added
- `spec.rollout.progressDeadlineSeconds` on a LynqForm now takes effect: `status.rollout.phase` becomes `Failed` when an updated LynqNode is failed, or has not become Ready for its new template generation within the deadline, the message names the stalled nodes, and `RolloutFailed` / `RolloutRecovered` events are emitted. Before, no controller read the field. ([#43](https://github.com/k8s-lynq/lynq/pull/43))
- New `LynqFormRolloutFailed` alert (`lynqform_rollout_phase == 2` for 5m, warning) in `config/prometheus/alerts.yaml`. ([#43](https://github.com/k8s-lynq/lynq/pull/43))
- The LynqHub records `lynq.sh/rollout-completed-generation` on each LynqNode once it is Ready for its current template generation, so a restart or leader change keeps the rollout verdict; LynqNodes without the annotation count as completed. ([#43](https://github.com/k8s-lynq/lynq/pull/43))

### Changed
- `Degraded=True` on a LynqNode now means something needs an operator: failed or conflicted resources, or template, variable or dependency errors. A node that is only not ready is `Ready=False` (`NotAllResourcesReady`) with `Degraded=False`, and the `ResourcesNotReady` reason is no longer emitted. ([#42](https://github.com/k8s-lynq/lynq/pull/42))
- LynqHub `status.failed` and `hub_failed` count only failed LynqNodes (failed or conflicted resources, or `Degraded=True`); a node rolling out or recovering lost pods is counted in neither `ready` nor `failed`, so a spot drain no longer fires `HubManyNodesFailure`. ([#43](https://github.com/k8s-lynq/lynq/pull/43))
- A completed LynqForm rollout stays `Complete`, with the same `completionTime`, while an updated node recovers from a lost pod; such nodes are named in the message as recovering and are excluded from `updatingNodes`, the `Updating` print column and `lynqform_rollout_updating_nodes`. ([#43](https://github.com/k8s-lynq/lynq/pull/43))

### Fixed
- A resource that was Ready and later drops out of readiness (lost pod, node drain, external `kubectl rollout restart`) is no longer marked failed on sight because its months-old `lynq.sh/apply-start-time` exceeded `timeoutSeconds`; it is treated as not ready, does not block or skip its dependents, and fails only on the workload's own `ProgressDeadlineExceeded`. ([#42](https://github.com/k8s-lynq/lynq/pull/42))
- A metadata-only LynqForm change (labels, annotations) applied during an external rollout restart no longer re-times that restart and raises a false `ReadinessTimeout`; only an apply that changes the live `.spec` starts a new readiness clock. ([#42](https://github.com/k8s-lynq/lynq/pull/42))
- `lynqnode_degraded_status` resets every other reason series to 0 on each update, so a change of degraded reason no longer leaves a stale series at 1. ([#42](https://github.com/k8s-lynq/lynq/pull/42))
- A transient LynqNode list error no longer flips a `Failed` rollout to `Idle`, and a deleted LynqForm drops its rollout metric series. ([#43](https://github.com/k8s-lynq/lynq/pull/43))

## [1.1.22] - 2026-08-07

### Fixed
- `maxSkew` is now enforced against API-server state instead of the informer cache: a stale cache could let a second LynqNode start updating under `maxSkew=1`, or free a slot whose Deployment was still rolling. A failed read now refuses admission rather than admitting. ([#41](https://github.com/k8s-lynq/lynq/pull/41))
- `lynq.sh/rollout-update-start` is written with sub-second precision, so the post-update safety margin before a slot is released is the full 2 seconds instead of 1 to 2. ([#41](https://github.com/k8s-lynq/lynq/pull/41))
- Each LynqHub datasource query now has a deadline derived from `syncInterval` (clamped to 10s–2m), so an unreachable database surfaces as a failed sync instead of hanging while the hub keeps reporting Ready. ([#39](https://github.com/k8s-lynq/lynq/pull/39))

### Performance
- The LynqHub keeps one datasource connection per hub across syncs instead of reconnecting every sync, which removes the intermittent DNS and connect timeouts seen on per-sync connection setup; a change to host, port, user, password, database or pool sizing rebuilds the connection on the next sync. ([#39](https://github.com/k8s-lynq/lynq/pull/39))
- MySQL pool defaults lowered to 3 open / 2 idle connections, matching actual use of one connection per hub. ([#39](https://github.com/k8s-lynq/lynq/pull/39))

## [1.1.21] - 2026-08-05

### Fixed
- An idle, fully Ready cluster no longer rewrites most LynqNodes every minute: `status.appliedResources` and `status.skippedResourceIds` are published in a stable order, and the status manager skips writes when no value changed. The reorder-write-reconcile loop had kept the manager at several times its CPU request. ([#38](https://github.com/k8s-lynq/lynq/pull/38))

### Performance
- With `maxSkew` set, the LynqHub counts updating nodes once per LynqForm per sync instead of once per desired node, and the template engine is shared instead of rebuilt per LynqNode create or update. ([#38](https://github.com/k8s-lynq/lynq/pull/38))

## [1.1.20] - 2026-05-19

### Added
- Periodic force-reapply: every 10 minutes the LynqNode controller re-applies every child resource, correcting external edits that kept the `lynq.sh/applied-hash` annotation. The baseline is recorded in the new `status.lastFullReconcileAt` field. ([#36](https://github.com/k8s-lynq/lynq/pull/36))
- Dashboard: radial topology view, a resources mode that shows each LynqNode's managed resources, and conflicted resources in the node drawer.

### Changed
- Whether to apply a child resource is decided only by the `lynq.sh/applied-hash` annotation on the live object, written in the same request as the spec. After upgrading, existing child resources are re-applied once to stamp the annotation. Drift that leaves the annotation intact is corrected on the next force-reapply (up to ~10 minutes) rather than within ~30 seconds. ([#36](https://github.com/k8s-lynq/lynq/pull/36))

### Fixed
- The readiness timeout is measured from `lynq.sh/apply-start-time` instead of `creationTimestamp`, so updating a resource older than `timeoutSeconds` no longer marks it failed at once. Combined with `maxSkew`, those false failures had filled every update slot and stalled the rollout. ([#36](https://github.com/k8s-lynq/lynq/pull/36))
- A controller restart no longer re-applies every unchanged resource. ([#36](https://github.com/k8s-lynq/lynq/pull/36))
- `patchStrategy: replace` no longer loops on re-updates when unrelated writes bump a resource's `resourceVersion`. ([#36](https://github.com/k8s-lynq/lynq/pull/36))
- The Helm chart's CRDs were missing fields added since 1.1.14 (`skipOnDependencyFailure`, `status.skippedResources`, `status.skippedResourceIds`, rollout print columns); they now match the generated CRDs, so a chart install no longer strips those fields.

## [1.1.19] - 2026-03-31

### Added
- `--enable-pprof` flag starts a profiling server on `:6060` (off by default). ([#33](https://github.com/k8s-lynq/lynq/pull/33))

### Changed
- The LynqHub no longer reconciles on LynqNode status-only changes, so hub `status.ready`/`status.failed` can lag until the next `syncInterval`. ([#33](https://github.com/k8s-lynq/lynq/pull/33))

### Fixed
- A LynqNode deleted and recreated under the same name no longer reuses rendered resources from its previous incarnation.
- A previously orphaned resource re-added to the LynqForm is always re-applied, so its owner reference and tracking labels are restored.

### Performance
- Rendered resources are cached per LynqNode, strings without template markers skip rendering, and unchanged resources skip the apply request. ([#33](https://github.com/k8s-lynq/lynq/pull/33))

## [1.1.18] - 2026-03-26

### Fixed
- LynqHub and LynqForm no longer write unchanged status on every reconcile, and condition `lastTransitionTime` only moves when the status changes; the extra writes had re-triggered reconciles. ([#32](https://github.com/k8s-lynq/lynq/pull/32))

### Performance
- Lower controller CPU: parsed templates are cached, orphan detection and readiness checks no longer render full resources, the post-apply read was removed, and the LynqHub no longer fetches the LynqForm once per node. ([#32](https://github.com/k8s-lynq/lynq/pull/32))

## [1.1.17] - 2025-12-23

### Added
- Lynq Dashboard: a web UI with a Hub → Form → Node topology view, a problem mode that highlights failed nodes, overview and detail pages (conditions, managed resources, events, YAML), search, and English/Korean. Ships as `ghcr.io/k8s-lynq/lynq-dashboard` and as an optional Helm component (`dashboard.enabled`, off by default). ([#30](https://github.com/k8s-lynq/lynq/pull/30))

## [1.1.16] - 2025-12-17

### Added
- `spec.rollout.maxSkew` on a LynqForm limits how many LynqNodes update at once when the template changes; `0` (default) keeps updating all at once. `status.rollout` reports phase and progress, `kubectl get lynqforms` shows `ROLLOUT` and `UPDATING` columns, and new metrics `lynqform_rollout_updating_nodes`, `lynqform_rollout_phase` and `lynqform_rollout_progress` are exported. ([#27](https://github.com/k8s-lynq/lynq/pull/27))
- Configurable log level via `--zap-log-level` or Helm `manager.logLevel` (default `info`). ([#27](https://github.com/k8s-lynq/lynq/pull/27))

### Changed
- The manager runs in production logging mode by default; per-apply and cleanup detail moved to debug level. ([#27](https://github.com/k8s-lynq/lynq/pull/27))

### Fixed
- Deployments, StatefulSets and DaemonSets are Ready only after every replica runs the new spec and passes readiness, instead of during a rolling update while old pods are still available. ([#27](https://github.com/k8s-lynq/lynq/pull/27))

## [1.1.15] - 2025-12-08

### Added
- Typed template functions `toInt`, `toFloat` and `toBool` emit real numbers and booleans in rendered resources, for fields such as `replicas` and `containerPort` that the API server rejects as strings. Templates that do not use them are unchanged. ([#26](https://github.com/k8s-lynq/lynq/pull/26))

### Changed
- Grafana dashboard queries updated. ([#26](https://github.com/k8s-lynq/lynq/pull/26))

## [1.1.14] - 2025-11-28

### Added
- `skipOnDependencyFailure` on each resource (default `true`): when a dependency fails or times out, the resource is skipped with a `DependencySkipped` event, or created anyway with `DependencyFailedButProceeding` when `false`. Skips are tracked in `status.skippedResources`, `status.skippedResourceIds` and a `Skipped` print column. ([#24](https://github.com/k8s-lynq/lynq/pull/24))
- Role binding that lets Prometheus read the metrics endpoint. ([#24](https://github.com/k8s-lynq/lynq/pull/24))

### Changed
- Templates render with `missingkey=error`: a reference to a variable that does not exist now fails rendering instead of producing an empty value. ([#24](https://github.com/k8s-lynq/lynq/pull/24))
- A dependency that is still starting up blocks its dependents silently, without an event or skip count; only failed dependencies trigger skip handling. ([#24](https://github.com/k8s-lynq/lynq/pull/24))

### Fixed
- `ignoreFields` keeps the existing value of an ignored field instead of dropping it from the apply. ([#24](https://github.com/k8s-lynq/lynq/pull/24))
- LynqForm webhook validation accepts templates that use `.hubId` and `.templateRef`. ([#24](https://github.com/k8s-lynq/lynq/pull/24))

## [1.1.13] - 2025-11-27

### Changed
- Steady-state reconciles log at debug level, and `ValidationPassed` / `NodeUpdated` events fire only when something changed, cutting log and event volume when nothing happens. ([#23](https://github.com/k8s-lynq/lynq/pull/23))

### Fixed
- LynqNode `observedGeneration` is updated after a spec reconcile, which stops repeated full reconciles; a Degraded node or one with failed resources still gets a full reconcile so conflicts can recover. ([#23](https://github.com/k8s-lynq/lynq/pull/23))
- The LynqHub compares each LynqNode against the LynqForm it actually references when deciding whether to update it. ([#23](https://github.com/k8s-lynq/lynq/pull/23))

## [1.1.12] - 2025-11-26

### Breaking
- Hub metrics renamed `registry_desired`, `registry_ready`, `registry_failed` → `hub_desired`, `hub_ready`, `hub_failed`, with label `registry` → `hub`; the bundled alerts and Grafana dashboard are updated, custom queries need the new names. ([#17](https://github.com/k8s-lynq/lynq/pull/17))

### Changed
- Event messages and structured log keys say `Hub` / `hub` instead of `Registry` / `registry`.

## [1.1.11] - 2025-11-17

### Deprecated
- `valueMappings.hostOrUrl` and the `.hostOrUrl` / `.host` template variables are deprecated in 1.1.11 and will be removed in 1.3.0. Map the column through `extraValueMappings` and use `toHost()` in templates instead; the webhook warns when the deprecated field is used. ([#16](https://github.com/k8s-lynq/lynq/pull/16))

## [1.1.10] - 2025-11-15

### Changed
- Prometheus alert descriptions show ratios as humanized percentages. ([#15](https://github.com/k8s-lynq/lynq/pull/15))

## [1.1.9] - 2025-11-13

### Breaking
- The project is renamed from tenant-operator to lynq. CRDs `TenantRegistry` → `LynqHub`, `TenantTemplate` → `LynqForm`, `Tenant` → `LynqNode`, and API group `operator.kubernetes-tenants.org` → `operator.lynq.sh`. ([#14](https://github.com/k8s-lynq/lynq/pull/14))
- LynqForm `spec.registryId` → `spec.hubId`. ([#14](https://github.com/k8s-lynq/lynq/pull/14))
- Labels, annotations and finalizers move from the `kubernetes-tenants.org/` prefix to `lynq.sh/` (for example `kubernetes-tenants.org/tenant` → `lynq.sh/node`, `kubernetes-tenants.org/registry` → `lynq.sh/hub`), and the SSA field manager `tenant-operator` → `lynq-operator`. ([#14](https://github.com/k8s-lynq/lynq/pull/14))
- Controller flags `--registry-concurrency`, `--template-concurrency`, `--tenant-concurrency` → `--hub-concurrency`, `--form-concurrency`, `--node-concurrency`. ([#14](https://github.com/k8s-lynq/lynq/pull/14))
- Image `ghcr.io/kubernetes-tenants/tenant-operator` → `ghcr.io/k8s-lynq/lynq`, repository `kubernetes-tenants/tenant-operator` → `k8s-lynq/lynq`, default namespace `tenant-operator-system` → `lynq-system`, and docs `docs.kubernetes-tenants.org` → `lynq.sh`. ([#14](https://github.com/k8s-lynq/lynq/pull/14))
- Node metrics renamed `tenant_*` → `lynqnode_*` (for example `tenant_degraded_status` → `lynqnode_degraded_status`), with label `tenant` → `lynqnode`. ([#13](https://github.com/k8s-lynq/lynq/pull/13))

## [1.1.8] - 2025-11-12

### Added
- `namespaces` resource list on the LynqForm for creating a Namespace per node; Namespaces are tracked by labels. ([#12](https://github.com/k8s-lynq/lynq/pull/12))

## [1.1.7] - 2025-11-11

### Added
- `daemonSets` resource list on the LynqForm. ([#11](https://github.com/k8s-lynq/lynq/pull/11))

### Fixed
- The defaulting webhook now sets defaults on `podDisruptionBudgets`, `networkPolicies` and `horizontalPodAutoscalers` entries. ([#11](https://github.com/k8s-lynq/lynq/pull/11))

## [1.1.6] - 2025-11-11

### Changed
- Prometheus alert `runbook_url`s point to a single runbook page with anchors. ([#10](https://github.com/k8s-lynq/lynq/pull/10))

### Fixed
- Metrics are scraped only through the ServiceMonitor with a bearer token; the Pod scrape annotations, which failed against the authenticated `:8443/metrics` endpoint, were removed. ([#10](https://github.com/k8s-lynq/lynq/pull/10))

## [1.1.5] - 2025-11-10

### Added
- `podDisruptionBudgets`, `networkPolicies` and `horizontalPodAutoscalers` resource lists on the LynqForm, with HPA readiness checks and the RBAC they need. ([#9](https://github.com/k8s-lynq/lynq/pull/9))

### Fixed
- The degraded metric clears when a node recovers instead of staying at 1 (regression in 1.1.4); `ResourcesNotReady` and `VariablesBuildError` reasons are now reported. ([#9](https://github.com/k8s-lynq/lynq/pull/9))
- The degraded alert and Grafana query aggregate by reason, so one node no longer fires duplicate alerts. ([#9](https://github.com/k8s-lynq/lynq/pull/9))

## [1.1.4] - 2025-11-10

### Added
- `ignoreFields` on a resource excludes the listed field paths (for example `$.spec.replicas`) from reconciliation. ([#7](https://github.com/k8s-lynq/lynq/pull/7))
- The LynqNode `Ready` condition reports why it is false: `ResourcesConflicted`, `ResourcesFailedAndConflicted`, `ResourcesFailed` or `NotAllResourcesReady`. ([#7](https://github.com/k8s-lynq/lynq/pull/7))

### Changed
- LynqNodes requeue every 30 seconds to pick up child resource status, and child watches trigger only on generation or annotation changes. ([#7](https://github.com/k8s-lynq/lynq/pull/7))
- Grafana dashboard shows node status, conflicts, failures and resource counts. ([#7](https://github.com/k8s-lynq/lynq/pull/7))

### Fixed
- Node status for conflict scenarios and condition transitions. ([#7](https://github.com/k8s-lynq/lynq/pull/7))

## [1.1.3] - 2025-11-06

### Added
- Controller concurrency flags for the three controllers (now `--hub-concurrency`, `--form-concurrency`, `--node-concurrency`). ([#6](https://github.com/k8s-lynq/lynq/pull/6))

### Changed
- Prometheus alert rules carry runbook links and fuller annotations. ([#6](https://github.com/k8s-lynq/lynq/pull/6))
- MySQL datasource retry and error handling adjusted. ([#6](https://github.com/k8s-lynq/lynq/pull/6))

## [1.1.2] - 2025-11-06

### Added
- The LynqForm's hub reference is immutable (CEL validation, requires Kubernetes 1.25+), and every resource list is a map keyed by `id`, so tools such as Terraform update individual resources in place instead of recreating the LynqForm. ([#5](https://github.com/k8s-lynq/lynq/pull/5))
- A retained orphan that is added back to the LynqForm is re-adopted on the next apply, which removes its orphan label and annotations. ([#5](https://github.com/k8s-lynq/lynq/pull/5))

### Fixed
- `deletionPolicy: Retain` is honored at creation: such resources get tracking labels instead of an owner reference, so the garbage collector no longer deletes them with the LynqNode. Orphan cleanup reads the policy stored on the resource, so it stays correct after the LynqForm changes. ([#5](https://github.com/k8s-lynq/lynq/pull/5))

## [1.1.1] - 2025-11-05

### Fixed
- Datasource rows with NULL in the uid, host or activate column no longer fail the sync; NULL is read as an empty string. ([#4](https://github.com/k8s-lynq/lynq/pull/4))

## [1.1.0] - 2025-11-05

### Added
- `targetNamespace` on a resource creates it in another namespace; cross-namespace resources are tracked by labels instead of owner references. ([#3](https://github.com/k8s-lynq/lynq/pull/3))
- Resources removed from a LynqForm are cleaned up according to their `deletionPolicy`, using the new `status.appliedResources` list; retained resources get an `orphaned` label plus `orphaned-at` and `orphaned-reason` annotations. ([#3](https://github.com/k8s-lynq/lynq/pull/3))
- Official Helm chart, published through GitHub Releases. ([#3](https://github.com/k8s-lynq/lynq/pull/3))
