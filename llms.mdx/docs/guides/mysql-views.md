# Datasource Views (/docs/guides/mysql-views)

When your schema does not match the columns Lynq expects, create a view in your datasource that transforms the data. Set the hub's `table` to the view name, and Lynq reads the view's output instead of the raw table. The examples use MySQL syntax. A PostgreSQL or SQLite LynqHub reads a view the same way: set `table` to the view name (and, for PostgreSQL, `schema` to the schema that holds it).

```
Your table (any schema)  →  MySQL VIEW (normalized)  →  LynqHub
```

## When to Use a VIEW [#when-to-use-a-view]

- The activate column holds strings such as `"active"` and `"inactive"` instead of `"1"` and `"0"`.
- The node ID is built from several columns.
- Only some rows should count, such as paying customers or nodes that have not expired.
- Templates need derived values, such as computed strings or mapped values.
- Lynq should see only some columns.

## Patterns [#patterns]

### Pattern 1: Transform a Status String [#pattern-1-transform-a-status-string]

**Problem:** the `status` column holds values such as `"active"`, `"inactive"` and `"suspended"`.

```sql
CREATE VIEW node_configs AS
SELECT
    id           AS node_id,
    CASE
        WHEN status = 'active' THEN '1'
        ELSE '0'
    END          AS is_active,
    plan         AS subscription_plan,
    region       AS deployment_region
FROM nodes
WHERE status IN ('active', 'inactive');  -- exclude 'suspended' entirely
```

### Pattern 2: Combine Columns into a Node ID [#pattern-2-combine-columns-into-a-node-id]

**Problem:** no single column is a unique identifier.

```sql
CREATE VIEW node_configs AS
SELECT
    CONCAT('customer-', customer_id) AS node_id,
    CONCAT('https://', subdomain, '.', domain) AS node_url,
    IF(enabled = 1, '1', '0')        AS is_active,
    plan
FROM customers;
```

### Pattern 3: Filter with Business Logic [#pattern-3-filter-with-business-logic]

**Problem:** a node is active only with a paid subscription that has not expired.

```sql
CREATE VIEW active_paying_nodes AS
SELECT
    n.node_id,
    '1'                    AS is_active,
    s.subscription_tier    AS plan,
    MAX(s.license_count)   AS max_users
FROM nodes n
JOIN subscriptions s ON n.id = s.node_id
WHERE
    s.status         = 'active'
    AND s.payment_status = 'paid'
    AND s.expiry_date     > NOW()
GROUP BY n.node_id, s.subscription_tier;
```

### Pattern 4: Add Computed Columns [#pattern-4-add-computed-columns]

**Problem:** templates need derived values, such as a CDN URL or a replica count per plan.

```sql
CREATE VIEW node_configs AS
SELECT
    node_id,
    is_active,
    subscription_plan,
    CONCAT('https://cdn-', deployment_region, '.example.com') AS cdn_url,
    CASE subscription_plan
        WHEN 'enterprise' THEN '100'
        WHEN 'business'   THEN '50'
        ELSE                       '10'
    END AS max_replicas
FROM nodes;
```

Then in the hub:

```yaml
extraValueMappings:
  cdnUrl: cdn_url
  maxReplicas: max_replicas
```

And in templates:

```yaml
spec:
  replicas: {{ .maxReplicas }}
  containers:
  - name: app
    env:
    - name: CDN_URL
      value: "{{ .cdnUrl }}"
```

## Pre-Deployment Verification Checklist [#pre-deployment-verification-checklist]

Run these checks before you point a LynqHub at the view.

### Step 1: Verify structure [#step-1-verify-structure]

```sql
DESCRIBE node_configs;
-- Check that uid and activate columns are present with expected names
```

### Step 2: Check activate values [#step-2-check-activate-values]

```sql
SELECT
    is_active,
    COUNT(*) AS count,
    CASE
        WHEN is_active IN ('1', 'true', 'TRUE', 'yes', 'YES') THEN 'active'
        WHEN is_active IN ('0', 'false', 'FALSE', 'no', 'NO', '') THEN 'inactive'
        ELSE 'INVALID'
    END AS status
FROM node_configs
GROUP BY is_active;
-- "INVALID" rows will be ignored by Lynq; no error is raised
```

### Step 3: Check for duplicate UIDs [#step-3-check-for-duplicate-uids]

```sql
-- Must return empty
SELECT node_id, COUNT(*) AS count
FROM node_configs
GROUP BY node_id
HAVING count > 1;
```

### Step 4: Check for NULL UIDs [#step-4-check-for-null-uids]

```sql
-- Must return empty
SELECT * FROM node_configs WHERE node_id IS NULL OR node_id = '';
```

### Step 5: Preview what Lynq will read [#step-5-preview-what-lynq-will-read]

```sql
SELECT * FROM node_configs LIMIT 10;
-- Verify UIDs, activate values, and extra columns look correct
```

### Step 6: Test as the read-only user [#step-6-test-as-the-read-only-user]

```bash
mysql -h mysql-server -u node_reader -p
# Then:
mysql> SELECT * FROM mydb.node_configs LIMIT 5;
```

### Step 7: Test from inside the cluster [#step-7-test-from-inside-the-cluster]

```bash
kubectl run mysql-test --rm -it --image=mysql:8 -- \
  mysql -h mysql.default.svc.cluster.local \
        -u node_reader \
        -p'your-password' \
        -e "SELECT * FROM mydb.node_configs LIMIT 5"
```

### Step 8: Count expected LynqNodes [#step-8-count-expected-lynqnodes]

```sql
SELECT COUNT(*) AS expected_lynqnodes
FROM node_configs
WHERE is_active IN ('1', 'true', 'TRUE', 'yes', 'YES');
-- This count × number of LynqForms = total LynqNodes that will be created
```

### Automated Script [#automated-script]

Save as `verify_view.sql` and run `mysql -u root < verify_view.sql`:

```sql
USE mydb;

SELECT '=== Structure ===' AS step;
DESCRIBE node_configs;

SELECT '=== Required columns ===' AS step;
SELECT
    MAX(CASE WHEN COLUMN_NAME = 'node_id'   THEN 'FOUND' ELSE 'MISSING' END) AS uid_column,
    MAX(CASE WHEN COLUMN_NAME = 'is_active' THEN 'FOUND' ELSE 'MISSING' END) AS activate_column
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = 'mydb' AND TABLE_NAME = 'node_configs';

SELECT '=== Activate distribution ===' AS step;
SELECT is_active, COUNT(*) AS count FROM node_configs GROUP BY is_active;

SELECT '=== Duplicate UIDs (must be empty) ===' AS step;
SELECT node_id, COUNT(*) FROM node_configs GROUP BY node_id HAVING COUNT(*) > 1;

SELECT '=== NULL UIDs (must be empty) ===' AS step;
SELECT * FROM node_configs WHERE node_id IS NULL OR node_id = '';

SELECT '=== Sample rows ===' AS step;
SELECT * FROM node_configs LIMIT 10;

SELECT '=== Expected LynqNodes ===' AS step;
SELECT COUNT(*) AS active_rows
FROM node_configs
WHERE is_active IN ('1', 'true', 'TRUE', 'yes', 'YES');
```

### After Deploying the Hub [#after-deploying-the-hub]

```bash
kubectl get lynqhub my-hub -n lynq-system -o jsonpath='{.status}'
# "desired" should match the active_rows count from Step 8 (times number of forms)

kubectl get lynqnodes -n lynq-system
# One LynqNode per active row per LynqForm
```

## Security: Restrict Column Access [#security-restrict-column-access]

Grant the read-only user access only to the view, not the underlying table:

```sql
-- ❌ Too broad
GRANT SELECT ON nodes.* TO 'node_reader'@'%';

-- ✅ View only (sensitive columns never exposed)
GRANT SELECT ON nodes.node_configs TO 'node_reader'@'%';
```

## See Also [#see-also]

- [Datasource Configuration](/docs/guides/datasource): connection setup, column mappings, basic schema examples
- [Templates](/docs/guides/templates): using mapped variables in LynqForm templates
- [Contributing a Datasource](/docs/contribute/datasource-adapter): add support for another datasource