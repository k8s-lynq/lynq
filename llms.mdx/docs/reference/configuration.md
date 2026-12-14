# Configuration (/docs/reference/configuration)

This page covers the controller manager's runtime flags. For resource-level configuration (hub connection, form policies, templates), follow the links in each section.

## Controller Flags [#controller-flags]

Set in `config/manager/manager.yaml` under `spec.template.spec.containers[].args`:

```yaml
args:
  # Leader election
  - --leader-elect=true                        # required in HA deployments

  # Concurrency (tune for cluster scale)
  - --hub-concurrency=3                        # concurrent hub syncs (default: 3)
  - --form-concurrency=5                       # concurrent form reconciliations (default: 5)
  - --node-concurrency=10                      # concurrent node reconciliations (default: 10)

  # Metrics and health
  - --metrics-bind-address=:8443               # Prometheus scrape endpoint (0 = disabled)
  - --health-probe-bind-address=:8081          # liveness/readiness probes
  - --metrics-secure=true                      # serve metrics over HTTPS

  # Webhook certificate, issued by the operator and kept in this Secret
  - --webhook-cert-secret=lynq-webhook-cert
  - --webhook-validating-config=lynq-validating-webhook-configuration
  - --webhook-mutating-config=lynq-mutating-webhook-configuration
  # ...or read from files, such as the ones cert-manager issues (takes precedence)
  # - --webhook-cert-path=/tmp/k8s-webhook-server/serving-certs

  # Metrics certificate (self-signed when unset)
  - --metrics-cert-path=/tmp/k8s-metrics-server/serving-certs

  # Logging
  - --zap-log-level=info                       # debug | info | error
  - --zap-encoder=json                         # json | console
  - --zap-devel=false                          # true enables development mode
```

**Concurrency guidance:**

| Scale | hub | form | node |
|---------------|-----|------|------|
| Small (&lt;50 LynqNodes) | 3 | 5 | 10 |
| Medium (50–500 LynqNodes) | 5 | 8 | 20 |
| Large (500+ LynqNodes) | 8 | 10 | 30 |

For more tuning options, see [Performance](/docs/operate/performance).

## Resource Limits [#resource-limits]

The shipped manifests and chart use conservative defaults:

```yaml
resources:
  requests:
    cpu: 10m
    memory: 64Mi
  limits:
    cpu: 500m
    memory: 128Mi
```

Increase memory before scaling beyond a few hundred LynqNodes — the controller-runtime cache grows with total managed object count. For observed benchmarks, a sizing table, and a CPU/memory model, see [Resource Sizing](/docs/operate/sizing).

## Configuration by Topic [#configuration-by-topic]

| Topic | Where to configure | Reference |
|-------|--------------------|-----------|
| Database connection, sync interval, column mappings | `LynqHub` spec | [Datasource Configuration](/docs/guides/datasource) |
| Resource blueprints, rollout settings | `LynqForm` spec | [Templates](/docs/guides/templates) |
| CreationPolicy, DeletionPolicy, ConflictPolicy, PatchStrategy | Per-resource in `LynqForm` | [Policies](/docs/concepts/policies) |
| Lifecycle hooks (migrations, smoke tests, external cleanup) | `LynqForm` `spec.hooks` | [Lifecycle hooks](/docs/concepts/lifecycle-hooks) |
| Prometheus metrics, alerting | Operator flags + Prometheus config | [Monitoring](/docs/operate/monitoring) |
| RBAC, network policies, credentials | Cluster config + SecretRef | [Security](/docs/operate/security) |

## See Also [#see-also]

- [Installation](/docs/install) — deploying the operator
- [Performance](/docs/operate/performance) — scaling and optimization
- [Security](/docs/operate/security) — RBAC and credential management