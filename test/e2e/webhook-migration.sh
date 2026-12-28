#!/usr/bin/env bash
# Installs Lynq on a cluster that never had cert-manager. Then moves one Helm release from
# cert-manager to the operator's own webhook certificate, back, and forth again, while LynqHub
# writes keep going. A write may fail while a pod is being replaced; it may never fail on a
# certificate. Then the same for a Kustomize install.
#
# CI only (.github/workflows/test-e2e.yml): it takes over the current kubectl context. $IMAGE must
# already be loaded into the cluster.
set -Eeuo pipefail

OLD=1.2.1
IMAGE="${IMAGE:-example.com/lynq:v0.0.1}"
CERT_MANAGER=https://github.com/cert-manager/cert-manager/releases/download/v1.16.3
NS=lynq-system
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
CHART="$ROOT/chart"
LOG="$(mktemp)"
VWC=lynq-validating-webhook-configuration
image="${IMAGE%:*}"
IMAGE_VALUES=(--set "image.registry=${image%%/*}" --set "image.repository=${image#*/}" --set "image.tag=${IMAGE##*:}")

step() { printf '\n=== %s\n' "$*"; }
fail() { printf 'FAIL: %s\n' "$*" >&2; exit 1; }

PROBE=
cleanup() {
  status=$?
  [[ -z "$PROBE" ]] || kill "$PROBE" 2>/dev/null || true
  if [[ $status -ne 0 ]]; then
    kubectl -n "$NS" get pods,secrets || true
    kubectl -n "$NS" logs -l control-plane=controller-manager --prefix --tail=50 || true
    kubectl get validatingwebhookconfiguration "$VWC" -o yaml || true
    helm history lynq -n "$NS" || true
    tail -20 "$LOG" || true
  fi
  exit "$status"
}
trap cleanup EXIT

upgrade() { # upgrade <chart> [helm args]
  helm upgrade lynq "$@" -n "$NS" --set replicaCount=2 --wait --timeout 5m >/dev/null
}
upgrade_new() { upgrade "$CHART" "${IMAGE_VALUES[@]}" "$@"; }

annotation() { kubectl get validatingwebhookconfiguration "$VWC" -o jsonpath='{.metadata.annotations.cert-manager\.io/inject-ca-from}'; }
args() { kubectl -n "$NS" get deployment lynq-controller-manager -o jsonpath='{.spec.template.spec.containers[0].args}'; }
bundle() { kubectl get validatingwebhookconfiguration "$VWC" -o jsonpath='{.webhooks[*].clientConfig.caBundle}'; }
crt() { kubectl -n "$NS" get secret "$1" -o jsonpath='{.data.tls\.crt}'; }
same() { [[ "$2" == "$3" ]] || fail "$1 changed"; }

# The API server spreads writes over both pods.
writes_work() {
  for i in $(seq 1 10); do
    for _ in $(seq 1 5); do
      kubectl annotate lynqhub probe "check=$i-$RANDOM" --overwrite >/dev/null 2>&1 && continue 2
      sleep 1
    done
    fail "LynqHub writes do not work"
  done
  if hub broken "" | kubectl apply -f - 2>/dev/null; then fail "an invalid LynqHub was accepted"; fi
  same "LynqNode" "$NODE" "$(kubectl get lynqnode probe -o jsonpath='{.metadata.uid}')"
  same "the LynqNode's ConfigMap" "$CONFIGMAP" "$(kubectl get configmap probe -o jsonpath='{.metadata.uid}')"
}
uses_cert_manager() {
  [[ -n "$(annotation)" ]] || fail "the webhook configuration does not use cert-manager"
  [[ "$(args)" != *--webhook-cert-secret* ]] || fail "the operator issues its own certificate"
  writes_work
}
uses_operator() {
  [[ -z "$(annotation)" ]] || fail "the webhook configuration still uses cert-manager"
  [[ "$(args)" == *--webhook-cert-secret=lynq-webhook-cert* ]] || fail "the operator does not issue its certificate"
  writes_work
}

probe_start() {
  : >"$LOG"
  while :; do
    kubectl annotate lynqhub probe "t=$(date +%s%N)" --overwrite >>"$LOG" 2>&1 || true
    sleep 0.2
  done &
  PROBE=$!
}
probe_stop() {
  kill "$PROBE"; wait "$PROBE" 2>/dev/null || true; PROBE=
  echo "$(grep -c annotated "$LOG") writes succeeded, $(grep -vc annotated "$LOG" || true) lines of errors"
  grep -v annotated "$LOG" | sort | uniq -c || true
  if grep -iE 'x509|certificate|tls:' "$LOG"; then fail "writes failed on a certificate"; fi
  [[ "$(grep -c annotated "$LOG")" -gt 25 ]] || fail "too few writes to tell"
}

cert_manager_up() {
  kubectl apply -f "$CERT_MANAGER/cert-manager.yaml" >/dev/null
  kubectl -n cert-manager wait --for=condition=Available --timeout=5m deployment --all >/dev/null
  # Available does not mean that its own webhook is trusted yet.
  for _ in $(seq 1 60); do
    kubectl -n cert-manager create -f - --dry-run=server >/dev/null 2>&1 <<'YAML' && return
apiVersion: cert-manager.io/v1
kind: Issuer
metadata: {name: probe}
spec: {selfSigned: {}}
YAML
    sleep 2
  done
  fail "cert-manager is not ready"
}
cert_manager_down() { kubectl delete -f "$CERT_MANAGER/cert-manager.yaml" --timeout=5m >/dev/null; }

hub() { # hub <name> <mysql host>
  cat <<YAML
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata: {name: $1}
spec:
  source:
    type: mysql
    syncInterval: 1h
    mysql: {host: "$2", port: 3306, username: u, database: d, table: t}
  valueMappings: {uid: id, activate: active}
YAML
}

create_probe() {
  for _ in $(seq 1 60); do hub probe mysql.invalid | kubectl apply -f - >/dev/null 2>&1 && break; sleep 2; done
  kubectl apply -f - >/dev/null <<'YAML'
apiVersion: operator.lynq.sh/v1
kind: LynqNode
metadata: {name: probe}
spec:
  uid: probe
  templateRef: probe
  configMaps:
    - id: probe
      nameTemplate: probe
      spec: {apiVersion: v1, kind: ConfigMap, data: {k: v}}
YAML
  for _ in $(seq 1 60); do kubectl get configmap probe >/dev/null 2>&1 && break; sleep 2; done
  NODE="$(kubectl get lynqnode probe -o jsonpath='{.metadata.uid}')"
  CONFIGMAP="$(kubectl get configmap probe -o jsonpath='{.metadata.uid}')"
}
helm_uninstall() { # and everything it keeps
  kubectl delete lynqnode/probe lynqhub/probe --timeout=2m >/dev/null
  kubectl wait --for=delete configmap/probe --timeout=2m >/dev/null
  helm uninstall lynq -n "$NS" --wait --timeout 5m >/dev/null
  kubectl delete crd lynqhubs.operator.lynq.sh lynqforms.operator.lynq.sh lynqnodes.operator.lynq.sh --timeout=2m >/dev/null
  kubectl delete namespace "$NS" --timeout=2m >/dev/null
}
rolled_out() { kubectl -n "$NS" rollout status deployment lynq-controller-manager --timeout=5m >/dev/null; }
restart() { kubectl -n "$NS" rollout restart deployment lynq-controller-manager >/dev/null; rolled_out; }
kustomize() { # kustomize <directory or URL> <image>
  kubectl kustomize "$1" | sed "s|image: lynq:latest|image: $2|" | kubectl apply -f - >/dev/null
  rolled_out
}
kustomize_old() { kustomize "https://github.com/k8s-lynq/lynq/config/default?ref=v$OLD" "ghcr.io/k8s-lynq/lynq:$OLD"; }
kustomize_new() { kustomize "$ROOT/config/$1" "$IMAGE"; }

step "0a. A new install on a cluster that never had cert-manager"
if kubectl get crd -o name | grep -q cert-manager; then fail "the cluster has cert-manager"; fi
helm install lynq "$CHART" "${IMAGE_VALUES[@]}" -n "$NS" --create-namespace --set replicaCount=2 --wait --timeout 5m >/dev/null
start=$SECONDS
create_probe
echo "the first LynqHub and its LynqNode work $((SECONDS - start))s after the install"
uses_operator
# A pod without a working webhook server must not get any webhook call.
POD="$(kubectl -n "$NS" get pod -l control-plane=controller-manager -o jsonpath='{.items[0].metadata.name}')"
kubectl get --raw "/api/v1/namespaces/$NS/pods/$POD:8081/proxy/readyz?verbose" | grep -F '[+]webhook ok' || fail "readiness does not check the webhook server"

step "0b. The Dashboard's pods get no webhook or metrics traffic"
upgrade_new --set dashboard.enabled=true --set dashboard.image.tag=latest
for service in lynq-webhook-service lynq-metrics-service; do
  pods="$(kubectl -n "$NS" get endpoints "$service" -o jsonpath='{.subsets[*].addresses[*].targetRef.name}')"
  [[ "$pods" == *lynq-controller-manager-* ]] || fail "$service does not reach the operator: '$pods'"
  [[ "$pods" != *lynq-dashboard-* ]] || fail "$service sends traffic to the Dashboard: $pods"
done
uses_operator
upgrade_new

step "0c. A deleted certificate is replaced, and no write fails on a certificate"
CERT="$(crt lynq-webhook-cert)"
probe_start
kubectl -n "$NS" delete secret lynq-webhook-cert >/dev/null
for _ in $(seq 1 60); do kubectl -n "$NS" get secret lynq-webhook-cert >/dev/null 2>&1 && break; sleep 1; done
NEW="$(crt lynq-webhook-cert)"
[[ -n "$NEW" && "$NEW" != "$CERT" ]] || fail "the certificate was not replaced"
sleep 30 # three syncs
# Trust only the new CA: from here on, a pod that still serves the old certificate fails.
CA="$(kubectl -n "$NS" get secret lynq-webhook-cert -o jsonpath='{.data.ca\.crt}')"
for kind in validating mutating; do
  kubectl patch "${kind}webhookconfiguration" "lynq-$kind-webhook-configuration" --type=json -p "[
    {\"op\":\"replace\",\"path\":\"/webhooks/0/clientConfig/caBundle\",\"value\":\"$CA\"},
    {\"op\":\"replace\",\"path\":\"/webhooks/1/clientConfig/caBundle\",\"value\":\"$CA\"}]" >/dev/null
done
uses_operator
probe_stop

helm_uninstall

step "1. Lynq $OLD with cert-manager"
cert_manager_up
helm repo add lynq https://k8s-lynq.github.io/lynq --force-update >/dev/null
helm install lynq lynq/lynq --version "$OLD" -n "$NS" --create-namespace --set replicaCount=2 --wait --timeout 5m >/dev/null
create_probe
uses_cert_manager
CERT="$(crt lynq-serving-cert)"
probe_start

step "2. The new image on the $OLD chart keeps cert-manager"
upgrade lynq/lynq --version "$OLD" "${IMAGE_VALUES[@]}"
uses_cert_manager

step "3. The new chart without values keeps cert-manager"
upgrade_new
uses_cert_manager
same "cert-manager's certificate" "$CERT" "$(crt lynq-serving-cert)"

step "4. So does --reuse-values from $OLD"
helm rollback lynq 1 -n "$NS" --wait --timeout 5m >/dev/null
upgrade_new --reuse-values
uses_cert_manager

step "5. certManager.enabled=false moves to the operator's certificate"
upgrade_new --set certManager.enabled=false
uses_operator

step "6. Upgrades without values stay there and keep the certificate"
CERT="$(crt lynq-webhook-cert)"; BUNDLE="$(bundle)"
for _ in 1 2; do
  upgrade_new
  restart
  uses_operator
done
same "the certificate" "$CERT" "$(crt lynq-webhook-cert)"
same "caBundle" "$BUNDLE" "$(bundle)"
probe_stop

step "7. helm rollback returns to cert-manager"
start=$SECONDS
helm rollback lynq 1 -n "$NS" --wait --timeout 5m >/dev/null
for _ in $(seq 1 120); do kubectl annotate lynqhub probe "t=$RANDOM" --overwrite >/dev/null 2>&1 && break; sleep 1; done
echo "writes work $((SECONDS - start))s after the rollback began"
uses_cert_manager
upgrade_new --set certManager.enabled=false
uses_operator

step "8. Nothing is left that needs cert-manager"
cert_manager_down
restart
upgrade_new
uses_operator

step "9. cert-manager removed too early: its CRDs are enough to move"
cert_manager_up
upgrade_new --set certManager.enabled=true
uses_cert_manager
cert_manager_down
if upgrade_new --set certManager.enabled=false 2>/dev/null; then fail "the upgrade was expected to fail without the CRDs"; fi
kubectl apply -f "$CERT_MANAGER/cert-manager.crds.yaml" >/dev/null
upgrade_new --set certManager.enabled=false
uses_operator

step "10. webhook.port moves the webhook server"
upgrade_new --set webhook.port=10443
uses_operator

step "11. Kustomize: config/default moves $OLD with cert-manager to the operator's certificate"
helm_uninstall
cert_manager_up
kustomize_old
create_probe
uses_cert_manager
probe_start
kustomize_new default
uses_operator
restart
uses_operator
probe_stop

step "12. Kustomize: applying $OLD again returns to cert-manager"
start=$SECONDS
kustomize_old
for _ in $(seq 1 120); do kubectl annotate lynqhub probe "t=$RANDOM" --overwrite >/dev/null 2>&1 && break; sleep 1; done
echo "writes work $((SECONDS - start))s after the rollback began"
uses_cert_manager
# Both webhooks trust cert-manager's CA and nothing else.
CA="$(kubectl -n "$NS" get secret webhook-server-cert -o jsonpath='{.data.ca\.crt}')"
for _ in $(seq 1 60); do [[ "$(bundle)" != "$CA $CA" ]] || break; sleep 2; done
same "caBundle" "$CA $CA" "$(bundle)"

step "13. Kustomize: config/certmanager keeps cert-manager"
CERT="$(crt webhook-server-cert)"
probe_start
kustomize_new certmanager
restart
writes_work
probe_stop
[[ -n "$(annotation)" ]] || fail "the webhook configuration does not use cert-manager"
same "cert-manager's certificate" "$CERT" "$(crt webhook-server-cert)"
same "caBundle" "$CA $CA" "$(bundle)"

step "14. Kustomize: nothing is left that needs cert-manager after config/default"
kustomize_new default
cert_manager_down
restart
uses_operator

step "Done"
