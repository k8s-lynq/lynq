# Step 7: Test Database-Driven Updates

Change rows in the table and watch the ConfigMaps follow. The LynqHub reads the table every 30 seconds, and the LynqNodes apply the new values.

## Scenario 1: Update Configuration in Database

Update `max_connections` and `log_level` for `app-alpha`:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "UPDATE config_db.app_configs SET max_connections = 500, log_level = 'debug' WHERE app_id = 'app-alpha';"
```{{exec}}

Wait one sync interval (30 seconds):

```bash
echo "Waiting for sync..." && sleep 35
```{{exec}}

Show the two values in the ConfigMap:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.MAX_CONNECTIONS}' && echo " (was 100, now 500)"
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.LOG_LEVEL}' && echo " (was info, now debug)"
```{{exec}}

The ConfigMap holds the new values.

---

## Scenario 2: Add a New Application

Insert a row for a new application:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "INSERT INTO config_db.app_configs (app_id, app_name, database_url, feature_flag, max_connections, log_level, is_active) VALUES ('app-delta', 'Delta Application v1.0', 'postgres://new-db.prod:5432/delta', true, 150, 'info', true);"
```{{exec}}

Wait one sync interval, then list the managed ConfigMaps:

```bash
sleep 35 && kubectl get configmaps -n lynq-demo -l managed-by=lynq
```{{exec}}

A new ConfigMap, `app-delta-config`, appears. Show its data:

```bash
kubectl get configmap app-delta-config -n lynq-demo -o jsonpath='{.data}'  | jq .
```{{exec}}

---

## Scenario 3: Deactivate an Application

Deactivate `app-gamma` (set `is_active = false`):

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "UPDATE config_db.app_configs SET is_active = false WHERE app_id = 'app-gamma';"
```{{exec}}

Wait one sync interval, then list the LynqNodes:

```bash
sleep 35 && kubectl get lynqnodes -n lynq-demo
```{{exec}}

The `app-gamma` LynqNode is gone. List the ConfigMaps:

```bash
kubectl get configmaps -n lynq-demo -l team=platform
```{{exec}}

`app-gamma-config` is gone: Lynq deleted it with the LynqNode.

---

## Scenario 4: Bulk Update (Database Migration)

Point every app at a new database server with one UPDATE:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "UPDATE config_db.app_configs SET database_url = REPLACE(database_url, 'new-db.prod', 'db-cluster.prod');"
```{{exec}}

Wait one sync interval, then show `DATABASE_URL` in every managed ConfigMap:

```bash
sleep 35 && \
kubectl get configmaps -n lynq-demo -l managed-by=lynq -o jsonpath='{range .items[*]}{.metadata.name}: {.data.DATABASE_URL}{"\n"}{end}'
```{{exec}}

Every ConfigMap points to `db-cluster.prod`.

---

## Scenario 5: Manual Change Protection (Drift Correction)

Edit a ConfigMap by hand, and remove Lynq's `lynq.sh/applied-hash` annotation the way a `kubectl replace` from an old copy would:

```bash
kubectl patch configmap app-alpha-config -n lynq-demo \
  --type merge -p '{"data":{"LOG_LEVEL":"manual-override","HACKED":"true"}}'
kubectl annotate configmap app-alpha-config -n lynq-demo lynq.sh/applied-hash-
```{{exec}}

Show the two keys:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.LOG_LEVEL}' && echo ""
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.HACKED}' && echo ""
```{{exec}}

Neither edit starts a reconcile: a ConfigMap has no `metadata.generation`, and Lynq ignores changes to its own annotations. Annotate the LynqNode to start one, then show the keys again:

```bash
kubectl annotate lynqnode app-alpha-app-config-template -n lynq-demo "reconcile-at=$(date +%s)" --overwrite
sleep 5
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.LOG_LEVEL}' && echo ""
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.HACKED}' && echo ""
```{{exec}}

`LOG_LEVEL` is back to the value from the database. With the hash annotation gone, the reconcile cannot skip the apply, and `conflictPolicy: Force` takes the field back from `kubectl patch`. `HACKED` stays: Server-Side Apply sets only the fields in the template and does not remove a key that another field manager added.

An edit that keeps `lynq.sh/applied-hash` (a plain `kubectl patch` of `data`) is not reverted by that reconcile, because the hash still matches. Lynq corrects it on its periodic full re-apply, at most 10 minutes (`ForceReapplyInterval`) after the previous one.

---

## View Final State

Show the rows:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "SELECT app_id, app_name, is_active FROM config_db.app_configs;"
```{{exec}}

List the LynqNodes:

```bash
kubectl get lynqnodes -n lynq-demo
```{{exec}}

List the managed ConfigMaps:

```bash
kubectl get configmaps -n lynq-demo -l managed-by=lynq
```{{exec}}

**Checkpoint**: You have:
- Updated a row, and its ConfigMap changed
- Inserted a row, and a new ConfigMap was created
- Deactivated a row, and its ConfigMap was deleted
- Updated every row at once, and every ConfigMap changed
- Edited a ConfigMap by hand, which Lynq reverts on its periodic re-apply

Click **Continue** for a summary.
