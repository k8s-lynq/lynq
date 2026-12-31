# Monitoring & Observability (/docs/operate/monitoring)

Lynq exposes 23 Prometheus metrics at `:8443/metrics`, emits Kubernetes events on lifecycle transitions, and includes a Grafana dashboard.

## Setup [#setup]

### Prometheus [#prometheus]

**Enable ServiceMonitor** (requires Prometheus Operator). With Helm, set `monitoring.enabled=true`. With Kustomize, uncomment the prometheus section in `config/default/kustomization.yaml`:

```yaml
- ../prometheus   # uncomment this line
```

With Kustomize, then redeploy:

```bash
kubectl apply -k config/default
```

**Manual scrape config**:

```yaml
# prometheus.yml
scrape_configs:
- job_name: lynq
  scheme: https
  authorization:
    credentials_file: /var/run/secrets/kubernetes.io/serviceaccount/token
  tls_config:
    insecure_skip_verify: true  # the metrics certificate is self-signed
  kubernetes_sd_configs:
  - role: pod
    namespaces:
      names: [lynq-system]
  relabel_configs:
  - source_labels: [__meta_kubernetes_pod_label_control_plane]
    action: keep
    regex: controller-manager
  - source_labels: [__meta_kubernetes_pod_container_port_name]
    action: keep
    regex: https
```

**Test the endpoint**:

```bash
# Allow Prometheus's ServiceAccount to read the metrics. Without this it gets 403
kubectl create clusterrolebinding prometheus-lynq-metrics \
  --clusterrole=lynq-metrics-reader \
  --serviceaccount=<prometheus-namespace>:<prometheus-serviceaccount>

# In another terminal
kubectl port-forward -n lynq-system deployment/lynq-controller-manager 8443:8443

TOKEN=$(kubectl create token -n <prometheus-namespace> <prometheus-serviceaccount>)
curl -k -H "Authorization: Bearer $TOKEN" https://localhost:8443/metrics | grep lynqnode_
```

**If no metrics appear**, check the flag, the Service and the ServiceMonitor:

```bash
# Check flag is set
kubectl get deployment -n lynq-system lynq-controller-manager -o yaml | grep metrics-bind-address
# Should show: --metrics-bind-address=:8443 (not "0")

# Check service exists
kubectl get svc -n lynq-system | grep metrics-service

# Check ServiceMonitor (if using prometheus-operator)
kubectl get servicemonitor -n lynq-system
```

### Grafana Dashboard [#grafana-dashboard]

Import `config/monitoring/grafana-dashboard.json` with **Dashboards → Import** in the Grafana UI, and select your Prometheus datasource. The dashboard has 22 panels in five groups:

- **Top-line stat panels**: Total Desired / Ready / Failed Nodes, Total Conflicted Resources
- **Reconciliation health**: Reconciliation Duration percentiles, Reconciliation Rate, Error Rate, LynqNode Ready Status, Degraded Nodes
- **Resource & conflict breakdowns**: Resource Counts by Node and Total, Conflicted Resources by Node and Total, Conflicts Rate by Node
- **Hub & runtime internals**: Hub Health, Apply Rate by Kind, Work Queue Depth
- **Lifecycle Hooks** (a row of its own): Failed Hooks, Running Hooks with the time since each started, Hook Runs by Result, Hook Duration (p95), Skipped or Ignored Hooks

## Metrics Catalog [#metrics-catalog]

<MetricsTable />

When a LynqNode finishes deleting, Lynq removes its Prometheus series from the metrics endpoint. This applies to series labeled with `lynqnode` and `namespace`.

`hub_ready` counts LynqNodes with `Ready=True`. `hub_failed` counts nodes that need an operator: failed or conflicted resources, or `Degraded`. A node that is rolling out or recovering lost pods is in neither, so `hub_desired - hub_ready - hub_failed` is the number still progressing. The `lynqform_rollout_*` metrics exist since v1.1.16.

`hub_ready` and `hub_failed` count only non-terminating LynqNodes for the pairs included in `hub_desired`.

For PromQL queries using these metrics, see [Prometheus Query Examples](/docs/operate/prometheus-queries).

## Events [#events]

The controllers emit Kubernetes events on lifecycle transitions. List them with:

```bash
# Events for a specific node
kubectl describe lynqnode <name>

# All LynqNode events
kubectl get events -A --field-selector involvedObject.kind=LynqNode --sort-by='.lastTimestamp'
```

<EventsTable />

## Logging [#logging]

Set the log level with the `--zap-log-level` flag: `debug`, `info` (default) or `error`.

Logs are structured JSON:

```json
{"level":"info","ts":"2025-01-15T10:30:00Z","msg":"Reconciliation completed with changes","controller":"lynqnode","namespace":"default","name":"acme-web","changed":1,"ready":10,"failed":0,"conflicted":0}
```

```bash
# Follow all logs
kubectl logs -n lynq-system deployment/lynq-controller-manager -f

# Errors only
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep '"level":"error"'

# Specific node
kubectl logs -n lynq-system deployment/lynq-controller-manager | grep "acme-web"
```

## Alerting [#alerting]

Alert rules are in `config/prometheus/alerts.yaml`. Deploy with:

```bash
kubectl apply -f config/prometheus/alerts.yaml
```

<AlertsTable />

For per-alert diagnosis and resolution steps, see [Alert Runbooks](/docs/operate/runbooks).

## See Also [#see-also]

- [Prometheus Query Examples](/docs/operate/prometheus-queries): PromQL cookbook (50+ queries)
- [Alert Runbooks](/docs/operate/runbooks): diagnosis and resolution for each alert
- [Troubleshooting](/docs/operate/troubleshooting): diagnosis by symptom
- [Performance](/docs/operate/performance): scaling and tuning