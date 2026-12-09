# Step 6: Test Tenant Lifecycle

Change rows in the table and watch the LynqHub pick up each change on its next sync (every 30 seconds).

## Scenario 1: Add a New Tenant

Insert a new row:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "INSERT INTO tenants.tenant_configs (tenant_id, tenant_url, is_active, plan) VALUES ('delta-co', 'https://delta.example.com', true, 'pro');"
```{{exec}}

Wait one sync interval (30 seconds), then list the LynqNodes:

```bash
sleep 35 && kubectl get lynqnodes -n lynq-demo
```{{exec}}

A new LynqNode, `delta-co-webapp-template`, appears.

List its resources:

```bash
kubectl get configmaps,deployments,services -n lynq-demo -l app=delta-co
```{{exec}}

---

## Scenario 2: Deactivate a Tenant

Deactivate `beta-inc`:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "UPDATE tenants.tenant_configs SET is_active = false WHERE tenant_id = 'beta-inc';"
```{{exec}}

Wait one sync interval, then list the LynqNodes:

```bash
sleep 35 && kubectl get lynqnodes -n lynq-demo
```{{exec}}

The `beta-inc-webapp-template` LynqNode is gone. Check its resources:

```bash
kubectl get all -n lynq-demo -l app=beta-inc
```{{exec}}

The output is `No resources found`: Lynq deleted them with the LynqNode.

---

## Scenario 3: Reactivate a Tenant

Activate `gamma-ltd`, which was inactive from the start:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e \
  "UPDATE tenants.tenant_configs SET is_active = true WHERE tenant_id = 'gamma-ltd';"
```{{exec}}

Wait one sync interval, then list the LynqNodes and Deployments:

```bash
sleep 35 && kubectl get lynqnodes,deployments -n lynq-demo
```{{exec}}

A LynqNode and a Deployment for `gamma-ltd` appear.

---

## View Final State

Show every row:

```bash
kubectl exec -n lynq-demo deployment/mysql -- \
  mysql -h 127.0.0.1 -u root -prootpass123 -e "SELECT tenant_id, is_active, plan FROM tenants.tenant_configs;"
```{{exec}}

List the LynqNodes:

```bash
kubectl get lynqnodes -n lynq-demo -o wide
```{{exec}}

List the resources:

```bash
kubectl get configmaps,deployments,services -n lynq-demo -l lynq.sh/tenant
```{{exec}}

**Checkpoint**: You have:
- Inserted a row, and its resources were created
- Deactivated a row, and its resources were deleted
- Activated an inactive row, and its resources were created

Click **Continue** for a summary.
