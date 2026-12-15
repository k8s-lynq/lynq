# Step 2: Run Tenant Apps and Start Writes

Create what an upgrade must not disturb: a MySQL table of tenants, and an app for each active tenant.

## Create the Tenant Table

```bash
kubectl create namespace lynq-demo
cat <<'EOF' | kubectl apply -f -
apiVersion: v1
kind: Secret
metadata:
  name: mysql-credentials
  namespace: lynq-demo
stringData:
  root-password: "rootpass123"
  password: "lynqpass123"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: mysql-init
  namespace: lynq-demo
data:
  init.sql: |
    CREATE DATABASE IF NOT EXISTS tenants;
    USE tenants;
    CREATE TABLE tenant_configs (
      tenant_id VARCHAR(63) PRIMARY KEY,
      is_active BOOLEAN DEFAULT true
    );
    INSERT INTO tenant_configs VALUES ('acme-corp', true), ('beta-inc', true);
    CREATE USER 'lynq_reader'@'%' IDENTIFIED BY 'lynqpass123';
    GRANT SELECT ON tenants.* TO 'lynq_reader'@'%';
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: mysql
  namespace: lynq-demo
spec:
  selector:
    matchLabels: {app: mysql}
  template:
    metadata:
      labels: {app: mysql}
    spec:
      containers:
      - name: mysql
        image: mysql:8.0
        env:
        - name: MYSQL_ROOT_PASSWORD
          valueFrom:
            secretKeyRef: {name: mysql-credentials, key: root-password}
        readinessProbe:
          exec:
            command: [mysqladmin, ping, -h, "127.0.0.1", -uroot, -prootpass123]
          initialDelaySeconds: 10
          periodSeconds: 5
        volumeMounts:
        - {name: init, mountPath: /docker-entrypoint-initdb.d}
      volumes:
      - name: init
        configMap: {name: mysql-init}
---
apiVersion: v1
kind: Service
metadata:
  name: mysql
  namespace: lynq-demo
spec:
  selector: {app: mysql}
  ports:
  - port: 3306
EOF
kubectl wait --for=condition=Ready --timeout=180s -n lynq-demo pod -l app=mysql
```{{exec}}

## Create the LynqHub and LynqForm

The LynqForm creates one nginx Deployment per active tenant:

```bash
cat <<'EOF' | kubectl apply -f -
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: tenant-hub
  namespace: lynq-demo
spec:
  source:
    type: mysql
    syncInterval: 30s
    mysql:
      host: mysql.lynq-demo.svc.cluster.local
      port: 3306
      username: lynq_reader
      passwordRef: {name: mysql-credentials, key: password}
      database: tenants
      table: tenant_configs
  valueMappings:
    uid: tenant_id
    activate: is_active
---
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: tenant-app
  namespace: lynq-demo
spec:
  hubId: tenant-hub
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-app"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        metadata:
          labels: {lynq.sh/tenant: "{{ .uid }}"}
        spec:
          selector:
            matchLabels: {app: "{{ .uid }}"}
          template:
            metadata:
              labels: {app: "{{ .uid }}", lynq.sh/tenant: "{{ .uid }}"}
            spec:
              containers:
                - name: nginx
                  image: nginx:alpine
EOF
```{{exec}}

Both writes went through the 1.2.1 webhooks. Wait for the LynqHub's next sync to create both apps:

```bash
until [ "$(kubectl get deployment -n lynq-demo -l lynq.sh/tenant -o name | wc -l)" -eq 2 ]; do sleep 2; done
kubectl wait --for=condition=Available --timeout=180s -n lynq-demo deployment -l lynq.sh/tenant
kubectl get lynqnodes -n lynq-demo
```{{exec}}

## Record the Tenant Pods

Save each tenant pod's UID and restart count, to compare at the end:

```bash
kubectl get pods -n lynq-demo -l lynq.sh/tenant --sort-by=.metadata.name \
  -o custom-columns=POD:.metadata.name,UID:.metadata.uid,RESTARTS:.status.containerStatuses[0].restartCount \
  | tee /root/pods-before.txt
```{{exec}}

## Start the Writes

Start a loop in the background that annotates the LynqHub once a second and logs each result to `/root/writes.log`:

```bash
nohup sh -c 'while :; do
  kubectl annotate lynqhub tenant-hub -n lynq-demo "probe=$(date +%s%N)" --overwrite || true
  sleep 1
done' >/root/writes.log 2>&1 &
echo $! >/root/writes.pid
sleep 5; tail -3 /root/writes.log
```{{exec}}

Each line reads `lynqhub.operator.lynq.sh/tenant-hub annotated`. The loop keeps running through every step that follows.

**Checkpoint**: two tenant apps run, and the LynqHub receives a write every second.

Click **Continue** to upgrade to 1.3.0.
