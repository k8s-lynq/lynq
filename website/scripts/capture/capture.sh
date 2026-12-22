#!/usr/bin/env bash
# Capture real Lynq output for the website.
#
# Runs examples/customer-web on a kind cluster with the released Helm chart, drives the table
# through the same changes the landing hero shows, then the failure scenarios in
# examples/troubleshooting and the rollout in examples/rollout, and writes what kubectl printed to
# website/generated/capture/*.txt. Pages show those files with <Captured name="…" />, so every
# terminal block on the site is output Lynq actually produced (website/CONTENT.md § Visuals).
#
#   website/scripts/capture/capture.sh            # create or reuse the cluster, capture
#   KEEP=0 website/scripts/capture/capture.sh     # also delete the cluster afterwards
#   LYNQ_VERSION=1.1.23 …                         # pin a chart version (default: latest)
#   KIND_IMAGE=kindest/node:v1.33.0 …              # node image for a new cluster (default: v1.34.0)
#   ONLY="troubleshoot rollout" …                  # run some parts: hero, troubleshoot, rollout, restart, dashboard, namespaces, hooks, customer
#   LYNQ_IMAGE=ghcr.io/k8s-lynq/lynq:dev …         # install ./chart with a locally built image instead (make docker-build IMG=…)
#
# The dashboard part screenshots the Lynq Dashboard (light and dark) into
# website/public/captures/dashboard/; it shows what the other parts left, so run it after them:
#   ONLY="hero troubleshoot dashboard" website/scripts/capture/capture.sh
#
# Needs docker, kind, kubectl and helm; the dashboard part also node and Playwright's Chromium
# (cd website && npx playwright install chromium).
set -Eeuo pipefail # -E: the ERR trap below also fires inside functions (k, sql, ...)

ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
OUT="$ROOT/website/generated/capture"
EXAMPLE="$ROOT/examples/customer-web"
CLUSTER="${CLUSTER:-lynq-capture}"
NS=customers
DB_NS=lynq-demo
CTX="kind-$CLUSTER"
k() { kubectl --context "$CTX" "$@"; }
log() { printf '\n==> %s\n' "$*" >&2; }

mkdir -p "$OUT"

# --- cluster -------------------------------------------------------------------------------
# On failure, print what the cluster was doing: in CI the runner, and the cluster, are gone after.
diagnose() {
  trap - ERR
  log "failed; cluster state follows"
  k get pods -A -o wide >&2 || true
  k get events -A --sort-by=.lastTimestamp >&2 || true
  k -n "$DB_NS" describe pods >&2 || true
  k -n "$DB_NS" logs deployment/mysql --tail=50 >&2 || true
}
trap diagnose ERR

# A Kubernetes version the E2E suite covers (README, .github/workflows/test-e2e.yml), not
# whatever kind defaults to: output captured on an untested version would document it.
KIND_IMAGE="${KIND_IMAGE:-kindest/node:v1.34.0}"
if ! kind get clusters | grep -qx "$CLUSTER"; then
  log "creating kind cluster $CLUSTER ($KIND_IMAGE)"
  # containerd reads registry hosts from certs.d, so the restart part can add a local registry.
  kind create cluster --name "$CLUSTER" --image "$KIND_IMAGE" --wait 120s --config - <<'KIND'
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
containerdConfigPatches:
  - |-
    [plugins."io.containerd.grpc.v1.cri".registry]
      config_path = "/etc/containerd/certs.d"
KIND
fi

if [[ -n "${LYNQ_IMAGE:-}" ]]; then
  # A build that is not released yet: output captured this way documents unreleased behavior.
  log "installing Lynq from ./chart with $LYNQ_IMAGE"
  kind load docker-image "$LYNQ_IMAGE" --name "$CLUSTER" >/dev/null
  repo="${LYNQ_IMAGE%:*}"
  helm upgrade --install lynq "$ROOT/chart" --kube-context "$CTX" -n lynq-system --create-namespace \
    --set image.registry="${repo%%/*}" --set image.repository="${repo#*/}" --set image.tag="${LYNQ_IMAGE##*:}" \
    --set image.pullPolicy=IfNotPresent --wait --timeout 5m >/dev/null
else
  log "installing Lynq from the published chart"
  helm repo add lynq https://k8s-lynq.github.io/lynq --force-update >/dev/null
  helm repo update lynq >/dev/null
  helm upgrade --install lynq lynq/lynq --kube-context "$CTX" -n lynq-system --create-namespace \
    ${LYNQ_VERSION:+--version "$LYNQ_VERSION"} --wait --timeout 5m >/dev/null
fi
CHART_VERSION="$(helm list --kube-context "$CTX" -n lynq-system -f '^lynq$' -o json | sed -E 's/.*"chart":"lynq-([^"]+)".*"app_version":"([^"]*)".*/\1 \2/')"

# --- database ------------------------------------------------------------------------------
log "starting MySQL with $EXAMPLE/rows.sql"
# The same files and commands as /docs/quickstart.
DB_PASSWORD="$(sed -n 's/^  password: //p' "$EXAMPLE/mysql.yaml")"
k create namespace "$DB_NS" --dry-run=client -o yaml | k apply -f - >/dev/null
k -n "$DB_NS" create configmap customers-sql --from-file=rows.sql="$EXAMPLE/rows.sql" --dry-run=client -o yaml | k apply -f - >/dev/null
k apply -f "$EXAMPLE/mysql.yaml" >/dev/null
k -n "$DB_NS" rollout status deployment/mysql --timeout=300s >/dev/null
sql() { k -n "$DB_NS" exec deploy/mysql -- mysql -h127.0.0.1 -uroot -p"$DB_PASSWORD" lynq_demo -e "$1" 2>/dev/null; }
# The pod is Available before MySQL accepts connections (it initializes from rows.sql first).
for _ in $(seq 1 60); do sql "SELECT 1" >/dev/null && break; sleep 3; done

# Start every run from the seed rows.
sql "DELETE FROM customers; $(sed -n '/^INSERT/,$p' "$EXAMPLE/rows.sql")"

# --- the example -----------------------------------------------------------------------------
log "applying the customer-web example in namespace $NS"
k create namespace "$NS" --dry-run=client -o yaml | k apply -f - >/dev/null
k -n "$NS" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" --dry-run=client -o yaml | k apply -f - >/dev/null
k -n "$NS" apply -f "$EXAMPLE/lynqhub.yaml" -f "$EXAMPLE/lynqform.yaml" >/dev/null

# Wait until the LynqNodes match the active rows and are Ready.
wait_nodes() { # wait_nodes "acme-web gamma-web"
  local want="$1" have
  for _ in $(seq 1 90); do
    # kubectl's JSONPath has no nested filters: print name=ReadyStatus and filter here.
    local rows all
    rows="$(k -n "$NS" get lynqnodes -o jsonpath='{range .items[*]}{.metadata.name}={.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' 2>/dev/null || true)"
    all="$(sed -n 's/=.*//p' <<<"$rows" | sort | xargs)"
    have="$(sed -n 's/=True$//p' <<<"$rows" | sort | xargs)"
    [[ "$have" == "$want" && "$all" == "$want" ]] && return 0
    sleep 2
  done
  echo "timed out waiting for LynqNodes [$want], have [$all], ready [$have]" >&2
  return 1
}

# capture NAME "shown command" -- real command…
capture() {
  local name="$1" shown="$2"; shift 3
  log "capture $name"
  { printf '$ %s\n' "$shown"; "$@" 2>&1; } >"$OUT/$name.txt"
}
# Same, for kubectl: the page shows the command without --context.
kc() { local name="$1"; shift; capture "$name" "kubectl $*" -- k "$@"; }
# And for SQL: shown as the statement, run through the MySQL pod.
# -vvv makes the mysql client echo the statement and print its own "Query OK" line.
sc() {
  local name="$1" stmt="$2"; log "sql $stmt"
  k -n "$DB_NS" exec deploy/mysql -- mysql -h127.0.0.1 -uroot -p"$DB_PASSWORD" -vvv lynq_demo -e "$stmt" 2>/dev/null >"$OUT/$name.txt"
}

# allow_fail CMD… — run CMD and keep going when it fails (for captures of an expected error).
allow_fail() { "$@" || true; }
# in_dir DIR CMD… — run CMD from DIR, so an error that names the file shows a relative path.
in_dir() { local d="$1"; shift; pushd "$d" >/dev/null; "$@"; local rc=$?; popd >/dev/null; return $rc; }
# log_line TEXT — the first controller log line containing TEXT.
# Reads every manager pod, so a leader on another replica is covered. A missing line stops the
# run with a message instead of capturing an empty file.
log_line() {
  { k -n lynq-system logs -l control-plane=controller-manager --tail=-1 || true; } | grep -m1 -F "$1" \
    || { echo "no controller log line contains: $1" >&2; return 1; }
}

run() { [[ -z "${ONLY:-}" || " $ONLY " == *" $1 "* ]]; }

# until SECONDS CMD… — retry CMD every 3s until it succeeds or SECONDS pass.
until_ok() {
  local deadline=$((SECONDS + $1)); shift
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < deadline)) || { echo "timed out: $*" >&2; return 1; }
    sleep 3
  done
}
# has NS KIND/NAME JSONPATH VALUE — the field at JSONPATH equals VALUE.
has() { [[ "$(k -n "$1" get "$2" -o jsonpath="$3" 2>/dev/null)" == "$4" ]]; }
# hasc KIND/NAME JSONPATH VALUE — the same for a cluster-scoped object.
hasc() { [[ "$(k get "$1" -o jsonpath="$2" 2>/dev/null)" == "$3" ]]; }
# Capture in namespace $NS2 (shown with -n).
# Arguments with shell metacharacters are shown single-quoted, so the command can be copied.
kn() {
  local name="$1" shown="" a; shift
  for a in "$@"; do [[ "$a" == *[\[\(\{\"\ ]* ]] && shown+="'$a' " || shown+="$a "; done
  capture "$name" "kubectl ${shown}-n $NS2" -- k -n "$NS2" "$@"
}

if run hero; then
wait_nodes "acme-web gamma-web"
kc 01-get-lynq get lynqhubs,lynqforms,lynqnodes -n "$NS"
kc 02-get-resources get deployments,services -n "$NS"
kc 03-describe-node describe lynqnode acme-web -n "$NS"

sc 04-activate-beta "UPDATE customers SET active = TRUE WHERE id = 'beta';"
wait_nodes "acme-web beta-web gamma-web"
kc 05-get-nodes-after-activate get lynqnodes -n "$NS"

sc 06-deactivate-acme "UPDATE customers SET active = FALSE WHERE id = 'acme';"
wait_nodes "beta-web gamma-web"
for _ in $(seq 1 30); do k -n "$NS" get deployment acme-web >/dev/null 2>&1 || break; sleep 2; done
kc 07-get-resources-after-deactivate get deployments,services -n "$NS"
kc 08-get-hub get lynqhub customers -n "$NS"
fi

# --- troubleshooting: three ways a LynqNode goes wrong (blog: debug a Degraded LynqNode) -------
if run troubleshoot; then
NS2=troubleshoot
TS="$ROOT/examples/troubleshooting"
log "troubleshooting scenarios in namespace $NS2"
sql "DELETE FROM customers; $(sed -n '/^INSERT/,$p' "$EXAMPLE/rows.sql")"
k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
k -n "$NS2" apply -f "$EXAMPLE/lynqhub.yaml" >/dev/null
# Someone created acme's settings by hand before Lynq was set up.
capture ts-01-existing-configmap "kubectl create configmap acme-settings --from-literal=plan=legacy -n $NS2" -- \
  k -n "$NS2" create configmap acme-settings --from-literal=plan=legacy
k -n "$NS2" apply -f "$TS/lynqform-typo.yaml" -f "$TS/lynqform-conflict.yaml" -f "$TS/lynqform-timeout.yaml" >/dev/null
until_ok 120 has "$NS2" lynqnode/acme-typo '{.status.conditions[?(@.type=="Degraded")].status}' True
until_ok 120 has "$NS2" lynqnode/acme-settings '{.status.conditions[?(@.type=="Degraded")].status}' True
until_ok 120 has "$NS2" lynqnode/gamma-settings '{.status.conditions[?(@.type=="Ready")].status}' True
# The image does not exist: not ready, but not failed until timeoutSeconds (60s) has passed.
until_ok 60 has "$NS2" lynqnode/acme-slow '{.status.conditions[?(@.type=="Ready")].reason}' NotAllResourcesReady
kn ts-02-get-nodes-early get lynqnodes
# Blocked: svc waits on app without an event (docs: concepts/dependencies).
kn ts-08-describe-blocked describe lynqnode acme-slow
until_ok 240 has "$NS2" lynqnode/acme-slow '{.status.conditions[?(@.type=="Degraded")].status}' True
until_ok 240 has "$NS2" lynqnode/gamma-slow '{.status.conditions[?(@.type=="Degraded")].status}' True
kn ts-03-get-nodes get lynqnodes
kn ts-04-events-typo events --for lynqnode/acme-typo
kn ts-05-events-conflict events --for lynqnode/acme-settings
kn ts-06-events-timeout events --for lynqnode/acme-slow
kn ts-07-degraded-reasons get lynqnodes -o 'custom-columns=NAME:.metadata.name,DEGRADED:.status.conditions[?(@.type=="Degraded")].reason'
# Failed: app timed out and svc was skipped (docs: concepts/dependencies).
kn ts-09-describe-failed describe lynqnode acme-slow
# A dependency cycle is rejected at admission (docs: concepts/dependencies). The apply fails.
capture ts-10-apply-cycle "kubectl apply -f lynqform-cycle.yaml -n $NS2" -- \
  allow_fail in_dir "$TS" k -n "$NS2" apply -f lynqform-cycle.yaml
# The controller's log lines for a render error and a reconcile that changed resources
# (docs: guides/debug-templates). The first matching line of each.
LOGS="kubectl logs -n lynq-system deployment/lynq-controller-manager"
capture ts-11-log-render-error "$LOGS | grep -m1 'Failed to render resource'" -- \
  log_line "Failed to render resource"
capture ts-12-log-reconciled "$LOGS | grep -m1 'Reconciliation completed with changes'" -- \
  log_line "Reconciliation completed with changes"
fi

# --- dashboard: the Lynq Dashboard on this cluster, light and dark (docs: operate/dashboard) -----
# Before rollout: the screenshots (and their alt text) show what hero and troubleshoot left.
if run dashboard; then
APP_VERSION="${CHART_VERSION#* }"
DASH_IMAGE="ghcr.io/k8s-lynq/lynq-dashboard:${APP_VERSION#v}"
DASH_PORT="${DASH_PORT:-18080}"
log "dashboard $DASH_IMAGE on http://localhost:$DASH_PORT"
# The dashboard runs next to the cluster on kind's docker network and reads it with the kubeconfig
# kind gives containers there — local mode, as /docs/operate/dashboard runs it. The image starts in
# cluster mode, so the command sets the mode; it runs as a non-root user, so the path is explicit.
KCFG="$(mktemp)"
kind get kubeconfig --internal --name "$CLUSTER" >"$KCFG"
# mktemp creates the file 0600; on Linux the image's non-root user cannot read that through the
# bind mount (Docker Desktop on macOS does not enforce it, so this only fails on CI).
chmod 644 "$KCFG"
docker rm -f lynq-capture-dashboard >/dev/null 2>&1 || true
# No --rm: if the server exits, its logs are still there to print.
docker run -d --name lynq-capture-dashboard --network kind -p "$DASH_PORT:8080" \
  -v "$KCFG:/kubeconfig:ro" "$DASH_IMAGE" /app/bff-server -mode local -addr :8080 -kubeconfig /kubeconfig >/dev/null
dash_up=false
for _ in $(seq 1 60); do curl -fsS "http://localhost:$DASH_PORT/" >/dev/null 2>&1 && { dash_up=true; break; }; sleep 2; done
if [ "$dash_up" != true ]; then
  log "dashboard did not answer on :$DASH_PORT; container state and log follow"
  docker ps -a --filter name=lynq-capture-dashboard >&2 || true
  docker logs lynq-capture-dashboard >&2 || true
  false
fi
node "$ROOT/website/scripts/capture/dashboard.mjs" "http://localhost:$DASH_PORT" "$ROOT/website/public/captures/dashboard"
docker rm -f lynq-capture-dashboard >/dev/null
rm -f "$KCFG"
fi

# --- rollout: maxSkew and progressDeadlineSeconds (blog: roll out a LynqForm change) -----------
if run rollout; then
NS2=rollout
RO="$ROOT/examples/rollout"
log "rollout scenario in namespace $NS2"
sql "DROP TABLE IF EXISTS shops; $(cat "$RO/rows.sql")"
k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
k -n "$NS2" apply -f "$RO/lynqhub.yaml" -f "$RO/lynqform.yaml" >/dev/null
until_ok 300 has "$NS2" lynqhub/shops '{.status.ready}' 10
kn ro-01-get-form get lynqform web

# A template change: every shop gets nginx:1.28, two at a time.
capture ro-02-apply-update "kubectl apply -f lynqform-1.28.yaml -n $NS2" -- k -n "$NS2" apply -f "$RO/lynqform-1.28.yaml"
until_ok 120 has "$NS2" lynqform/web '{.status.rollout.updatingNodes}' 2
kn ro-03-get-form-in-progress get lynqform web
kn ro-04-get-nodes-in-progress get lynqnodes
kn ro-05-rollout-status get lynqform web -o 'jsonpath={.status.rollout}'
until_ok 600 has "$NS2" lynqform/web '{.status.rollout.phase}' Complete
kn ro-06-get-form-complete get lynqform web

# A broken change: the first two shops never become Ready, the rollout stops after 120s.
capture ro-07-apply-broken "kubectl apply -f lynqform-broken.yaml -n $NS2" -- k -n "$NS2" apply -f "$RO/lynqform-broken.yaml"
until_ok 400 has "$NS2" lynqform/web '{.status.rollout.phase}' Failed
kn ro-08-get-form-failed get lynqform web
kn ro-09-rollout-message get lynqform web -o 'jsonpath={.status.rollout.message}'
kn ro-10-images get deployments -o 'custom-columns=NAME:.metadata.name,IMAGE:.spec.template.spec.containers[0].image,READY:.status.readyReplicas'
kn ro-11-events get events --field-selector involvedObject.kind=LynqForm

# Recover by applying a working template again.
capture ro-12-apply-fix "kubectl apply -f lynqform-1.28.yaml -n $NS2" -- k -n "$NS2" apply -f "$RO/lynqform-1.28.yaml"
until_ok 600 has "$NS2" lynqform/web '{.status.rollout.phase}' Complete
kn ro-13-get-form-recovered get lynqform web
fi

# --- restart: rollout.restartedAt redeploys a mutable tag (blog: redeploy latest from CI) ------
if run restart; then
NS2=redeploy
RR="$ROOT/examples/rollout-restart"
REG=lynq-capture-registry
log "restart scenario in namespace $NS2"
# A registry the nodes pull localhost:5001/... from, standing in for the one CI pushes to.
if [[ "$(docker inspect -f '{{.State.Running}}' "$REG" 2>/dev/null)" != true ]]; then
  docker rm -f "$REG" >/dev/null 2>&1 || true
  docker run -d --restart=always -p 127.0.0.1:5001:5000 --network bridge --name "$REG" registry:2 >/dev/null
fi
docker network connect kind "$REG" 2>/dev/null || true
for node in $(kind get nodes --name "$CLUSTER"); do
  docker exec "$node" mkdir -p /etc/containerd/certs.d/localhost:5001
  printf '[host."http://%s:5000"]\n' "$REG" | docker exec -i "$node" cp /dev/stdin /etc/containerd/certs.d/localhost:5001/hosts.toml
done
# A good build is nginx; a broken one is busybox, which exits at once and never serves.
push() { docker pull -q "$1" >/dev/null; docker tag "$1" localhost:5001/shop:latest; docker push -q localhost:5001/shop:latest >/dev/null; }
push nginx:1.27

sql "DROP TABLE IF EXISTS shops; $(cat "$ROOT/examples/rollout/rows.sql")"
k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
k -n "$NS2" apply -f "$ROOT/examples/rollout/lynqhub.yaml" -f "$RR/lynqform.yaml" -f "$RR/ci-rbac.yaml" >/dev/null
until_ok 300 has "$NS2" lynqhub/shops '{.status.ready}' 10
kn rr-01-get-form get lynqform web
ci="system:serviceaccount:$NS2:ci"
kc rr-02-can-i-patch auth can-i patch lynqforms --as="$ci" -n "$NS2"
# "no" exits 1: that is the point.
capture rr-03-can-i-deploy "kubectl auth can-i patch deployments --as=$ci -n $NS2" -- allow_fail k auth can-i patch deployments --as="$ci" -n "$NS2"
restarted() { kn "$1" get deployments -o 'custom-columns=NAME:.metadata.name,RESTARTED-AT:.spec.template.metadata.annotations.lynq\.sh/restarted-at,READY:.status.readyReplicas'; }

# CI pushed a new latest and runs restart.sh as the ci ServiceAccount, in the background so the
# rollout can be watched while it waits.
push nginx:1.28
rr() { KUBECTL="kubectl --context $CTX --as=$ci" in_dir "$RR" ./restart.sh "$NS2" web "$1"; }
capture rr-04-restart "./restart.sh $NS2 web build-42" -- rr build-42 &
waiter=$!
until_ok 120 has "$NS2" lynqform/web '{.status.rollout.phase}' InProgress
kn rr-05-get-form-in-progress get lynqform web
restarted rr-06-deployments-in-progress
wait "$waiter"
restarted rr-07-deployments-complete

# A broken build: the first two shops never become Ready, the rollout stops after 120s.
push busybox:1.36
capture rr-08-restart-broken "./restart.sh $NS2 web build-43" -- allow_fail rr build-43
kn rr-09-get-form-failed get lynqform web
kn rr-10-pods get pods

# The fix is a new build: push it and restart again.
push nginx:1.28
capture rr-11-restart-fix "./restart.sh $NS2 web build-44" -- rr build-44
kn rr-12-get-form-recovered get lynqform web
fi

# --- namespaces: one namespace per customer row (blog: provision a namespace per customer) ----
if run namespaces; then
NS2=tenants
NSX="$ROOT/examples/namespace-per-customer"
log "namespace-per-customer scenario in namespace $NS2"
sql "DROP TABLE IF EXISTS tenants; $(cat "$NSX/rows.sql")"
for n in acme beta gamma delta; do k delete namespace "$n" --ignore-not-found --wait >/dev/null; done
k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
# ResourceQuota is not in Lynq's default role: grant it (examples/namespace-per-customer/rbac.yaml).
k apply -f "$NSX/rbac.yaml" >/dev/null
k -n "$NS2" apply -f "$NSX/lynqhub.yaml" -f "$NSX/lynqform.yaml" >/dev/null
until_ok 300 has "$NS2" lynqhub/tenants '{.status.ready}' 3
kn ns-01-get-nodes get lynqnodes
kc ns-02-get-namespaces get namespaces -L lynq.sh/node -l lynq.sh/node-namespace="$NS2"
kc ns-03-get-acme get resourcequota,networkpolicy,deployment -n acme
kc ns-04-quotas get resourcequota -A -l lynq.sh/node-namespace="$NS2" \
  -o 'custom-columns=NAMESPACE:.metadata.namespace,CPU:.spec.hard.requests\.cpu,MEMORY:.spec.hard.requests\.memory,PODS:.spec.hard.pods'

# A customer whose namespace already exists, with a quota someone set by hand. Lynq takes over the
# namespace (nothing in it conflicts), but does not overwrite the quota's limits, which another
# manager owns (conflictPolicy: Stuck), so the new row's node reports a conflict.
k create namespace delta >/dev/null
capture ns-05-existing-namespace "kubectl create quota quota --hard=pods=3 -n delta" -- k create quota quota --hard=pods=3 -n delta
sc ns-06-insert-delta "INSERT INTO tenants (id, plan) VALUES ('delta', 'pro');"
until_ok 180 has "$NS2" lynqnode/delta-tenant '{.status.conditions[?(@.type=="Conflicted")].status}' True
kn ns-07-get-nodes-conflict get lynqnodes
kn ns-08-events-conflict events --for lynqnode/delta-tenant
# Deleting the hand-made quota hands the fields back; the next reconcile creates Lynq's.
capture ns-09-delete-quota "kubectl delete resourcequota quota -n delta" -- k delete resourcequota quota -n delta
until_ok 180 has "$NS2" lynqnode/delta-tenant '{.status.conditions[?(@.type=="Ready")].status}' True
kc ns-10-delta-resolved get resourcequota quota -n delta -o 'custom-columns=NAME:.metadata.name,PODS:.spec.hard.pods,MANAGED-BY:.metadata.labels.lynq\.sh/node'

# A row that goes away: its namespace and everything in it are deleted (deletionPolicy: Delete).
sc ns-11-deactivate-beta "UPDATE tenants SET active = FALSE WHERE id = 'beta';"
until_ok 240 bash -c "! kubectl --context $CTX get namespace beta"
kc ns-12-after-deactivate get namespaces -L lynq.sh/node -l lynq.sh/node-namespace="$NS2"

# The same with deletionPolicy: Retain on the Namespace: it stays, marked as orphaned.
capture ns-13-apply-retain "kubectl apply -f lynqform-retain.yaml -n $NS2" -- k -n "$NS2" apply -f "$NSX/lynqform-retain.yaml"
until_ok 120 hasc namespace/gamma '{.metadata.annotations.lynq\.sh/deletion-policy}' Retain
sc ns-14-deactivate-gamma "UPDATE tenants SET active = FALSE WHERE id = 'gamma';"
until_ok 180 hasc namespace/gamma '{.metadata.labels.lynq\.sh/orphaned}' true
kc ns-15-retained get namespace gamma --show-labels
kc ns-16-retained-contents get resourcequota,networkpolicy,deployment -n gamma
fi

# --- hooks: lifecycle hooks around a row's life (docs: concepts/lifecycle-hooks, blog) ----------
# Needs a chart with lifecycle hooks (1.3.0 or later).
if run hooks; then
NS2=hooks
HK="$ROOT/examples/lifecycle-hooks"
log "lifecycle hooks scenario in namespace $NS2"
sql "DELETE FROM customers; $(sed -n '/^INSERT/,$p' "$EXAMPLE/rows.sql")"
k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
k -n "$NS2" apply -f "$EXAMPLE/lynqhub.yaml" -f "$HK/lynqform.yaml" >/dev/null
# A new row: migrate runs before anything is applied, smoke once the Deployment is Ready.
until_ok 300 has "$NS2" lynqnode/acme-web '{.status.hooks.phase}' Synced
until_ok 300 has "$NS2" lynqnode/gamma-web '{.status.hooks.phase}' Synced
kn hk-01-get-nodes get lynqnodes
kn hk-02-get-jobs get jobs -L lynq.sh/hook-stage,lynq.sh/hook-id
kn hk-03-events events --for lynqnode/acme-web
kn hk-04-hook-status get lynqnode acme-web -o 'jsonpath={.status.hooks}'

# A row change is a new revision: both apply hooks run again, once. Lynq keeps one Job per hook,
# so the first revision's Jobs are gone afterwards; wait for the new revision to complete.
REV1="$(k -n "$NS2" get lynqnode acme-web -o jsonpath='{.status.hooks.completedRevision}')"
sc hk-05-update-image "UPDATE customers SET image = 'nginx:1.28' WHERE id = 'acme';"
until_ok 300 bash -c "rev=\$(kubectl --context $CTX -n $NS2 get lynqnode acme-web -o jsonpath='{.status.hooks.completedRevision}'); [ -n \"\$rev\" ] && [ \"\$rev\" != $REV1 ]"
until_ok 300 has "$NS2" lynqnode/acme-web '{.status.hooks.phase}' Synced
kn hk-06-jobs-after-update get jobs -l lynq.sh/node=acme-web -L lynq.sh/hook-id,lynq.sh/hook-revision

# A deactivated row: the postDelete hook runs after cleanup and reads .deleteReason.
sc hk-07-deactivate-acme "UPDATE customers SET active = FALSE WHERE id = 'acme';"
until_ok 300 bash -c "! kubectl --context $CTX -n $NS2 get lynqnode acme-web"
# The lynq.sh/ labels are on the Job, not its pods: read the logs through the Job.
kn hk-08-farewell-logs logs "$(k -n "$NS2" get jobs -l lynq.sh/node=acme-web,lynq.sh/hook-id=farewell -o name)"
kn hk-09-delete-events get events --field-selector involvedObject.name=acme-web --sort-by=.lastTimestamp
fi

# --- customer: one SaaS customer from sign-up to leaving (blog: kubernetes-environment-per-customer) ---
# Needs a chart with lifecycle hooks (1.2.1 or later).
if run customer; then
NS2=saas
CX="$ROOT/examples/customer-lifecycle"
log "customer lifecycle scenario in namespace $NS2"
nodes_ready() { # nodes_ready beta-app gamma-app ...: exactly these LynqNodes exist, all Ready
  [[ "$(k -n "$NS2" get lynqnodes -o jsonpath='{range .items[*]}{.metadata.name}={.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}' | sort | xargs)" == "$(printf '%s=True\n' "$@" | sort | xargs)" ]]
}
root_sql() { k -n "$DB_NS" exec -i deploy/mysql -- mysql -h127.0.0.1 -uroot -p"$DB_PASSWORD" 2>/dev/null; }
# Like sc, in the saas database instead of lynq_demo.
saas() {
  local name="$1" stmt="$2"; log "sql $stmt"
  k -n "$DB_NS" exec deploy/mysql -- mysql -h127.0.0.1 -uroot -p"$DB_PASSWORD" -vvv saas -e "$stmt" 2>/dev/null >"$OUT/$name.txt"
}
rolled_out() { [[ "$(k -n "$NS2" get lynqform app -o jsonpath='{.metadata.generation}/{.status.rollout.targetGeneration}/{.status.rollout.phase}')" == "$1/$1/Complete" ]]; }

k delete namespace "$NS2" --ignore-not-found --wait >/dev/null
for c in acme beta gamma; do k delete namespace "customer-$c" --ignore-not-found --wait >/dev/null; done
root_sql <<<'DROP DATABASE IF EXISTS saas; DROP DATABASE IF EXISTS customer_acme; DROP DATABASE IF EXISTS customer_beta; DROP DATABASE IF EXISTS customer_gamma;'
root_sql <"$CX/rows.sql"
k apply -f "$ROOT/examples/namespace-per-customer/rbac.yaml" >/dev/null
k create namespace "$NS2" >/dev/null
k -n "$NS2" create secret generic mysql-credentials --from-literal=password="$DB_PASSWORD" >/dev/null
k -n "$NS2" apply -f "$CX/exports.yaml" -f "$CX/lynqhub.yaml" -f "$CX/lynqform.yaml" -f "$CX/lynqform-worker.yaml" >/dev/null
until_ok 400 nodes_ready beta-app gamma-app gamma-worker
until_ok 120 rolled_out 1
kn cl-01-get-nodes get lynqnodes

# Sign-up.
saas cl-02-insert-acme "INSERT INTO customers (id, plan) VALUES ('acme', 'free');"
until_ok 120 k -n "$NS2" get lynqnode acme-app
kn cl-03-wait-ready wait --for=condition=Ready lynqnode/acme-app --timeout=5m
kn cl-04-get-acme-node get lynqnode acme-app
kn cl-05-events events --for lynqnode/acme-app
kc cl-06-get-acme get resourcequota,networkpolicy,deployment,service -n customer-acme
kn cl-07-migrate-logs logs "$(k -n "$NS2" get jobs -l lynq.sh/node=acme-app,lynq.sh/hook-id=migrate -o name)"

# Free to Pro: the quota and the replicas change in place, and the worker's LynqNode appears.
saas cl-08-plan-pro "UPDATE customers SET plan = 'pro' WHERE id = 'acme';"
until_ok 240 has customer-acme deployment/web '{.status.readyReplicas}' 2
until_ok 240 nodes_ready acme-app acme-worker beta-app gamma-app gamma-worker
kc cl-09-get-acme-pro get resourcequota,deployment -n customer-acme
kn cl-10-get-nodes-pro get lynqnodes

# Pro to Free, for another customer: the worker goes and the quota shrinks around the running app.
saas cl-11-plan-free "UPDATE customers SET plan = 'free' WHERE id = 'gamma';"
until_ok 240 has customer-gamma deployment/web '{.spec.replicas}/{.status.readyReplicas}' 1/1
until_ok 240 nodes_ready acme-app acme-worker beta-app gamma-app
kc cl-12-get-gamma-free get resourcequota,deployment -n customer-gamma

# The next version, for every customer.
capture cl-13-apply-version "sed 's/nginx:1.27/nginx:1.28/' lynqform.yaml | kubectl apply -n $NS2 -f -" -- \
  k -n "$NS2" apply -f <(sed 's/nginx:1.27/nginx:1.28/' "$CX/lynqform.yaml")
until_ok 120 has "$NS2" lynqform/app '{.status.rollout.updatingNodes}' 2
kn cl-14-get-form-in-progress get lynqform app
images() { kc "$1" get deployments -A -l "lynq.sh/node-namespace=$NS2" -o 'custom-columns=NAMESPACE:.metadata.namespace,NAME:.metadata.name,IMAGE:.spec.template.spec.containers[0].image,READY:.status.readyReplicas'; }
until_ok 600 rolled_out 2
until_ok 120 nodes_ready acme-app acme-worker beta-app gamma-app
kn cl-15-get-form-complete get lynqform app
kn cl-16-jobs get jobs -L lynq.sh/node,lynq.sh/hook-id --sort-by=.status.startTime
images cl-17-images

# Leaving: export, cleanup, then the database.
saas cl-18-deactivate-acme "UPDATE customers SET active = FALSE WHERE id = 'acme';"
until_ok 400 bash -c "! kubectl --context $CTX -n $NS2 get lynqnode acme-app"
until_ok 240 nodes_ready beta-app gamma-app
capture cl-19-leaving-events "kubectl get events -n $NS2 --field-selector involvedObject.name=acme-app --sort-by=.lastTimestamp | tail -5" -- \
  bash -c "kubectl --context $CTX get events -n $NS2 --field-selector involvedObject.name=acme-app --sort-by=.lastTimestamp | tail -5"
kn cl-20-export-logs logs "$(k -n "$NS2" get jobs -l lynq.sh/node=acme-app,lynq.sh/hook-id=export -o name)"
kn cl-21-drop-logs logs "$(k -n "$NS2" get jobs -l lynq.sh/node=acme-app,lynq.sh/hook-id=drop-database -o name)"
until_ok 120 bash -c "! kubectl --context $CTX get namespace customer-acme"
kc cl-22-namespaces get namespaces -L lynq.sh/node -l lynq.sh/node-namespace="$NS2"
fi

# meta.json labels every capture on the site; output from an unreleased build must not relabel them.
if [[ -n "${LYNQ_IMAGE:-}" ]]; then
  log "LYNQ_IMAGE set: meta.json left as it is"
else
cat >"$OUT/meta.json" <<EOF
{ "chart": "${CHART_VERSION% *}", "appVersion": "${CHART_VERSION#* }", "kubernetes": "$(k version -o json | sed -n 's/.*"gitVersion": "\(v[^"]*\)".*/\1/p' | tail -1)" }
EOF
fi
log "wrote $(ls "$OUT" | wc -l | xargs) files to ${OUT#$ROOT/}"

if [[ "${KEEP:-1}" == 0 ]]; then kind delete cluster --name "$CLUSTER"; fi
