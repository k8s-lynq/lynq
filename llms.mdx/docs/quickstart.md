# Quick Start (/docs/quickstart)

You will run the `customer-web` example: a MySQL table with one row per customer, and a LynqForm that gives every active customer a Deployment and a Service. Then you change rows and watch the cluster follow.

Every output block on this page was printed by these exact commands, run by `website/scripts/capture/capture.sh`.

<Callout type="info" title="No cluster? Try it in your browser">
The [Killercoda scenario](https://killercoda.com/lynq-operator/course/killercoda/lynq-quickstart) runs a similar flow in a disposable cluster, with nothing to install.
</Callout>

## Prerequisites [#prerequisites]

| Tool | Install |
|------|---------|
| Docker | Docker Desktop, OrbStack, or Docker Engine |
| kind | `brew install kind` or [kind.sigs.k8s.io](https://kind.sigs.k8s.io/docs/user/quick-start/#installation) |
| kubectl | `brew install kubectl` or [kubernetes.io](https://kubernetes.io/docs/tasks/tools/) |
| Helm | `brew install helm` or [helm.sh](https://helm.sh/docs/intro/install/) |

<Steps>
<Step>
### Create a cluster and install Lynq [#create-a-cluster-and-install-lynq]

Lynq's admission webhooks get their TLS certificates from cert-manager, so install cert-manager first:

```bash
kind create cluster --name lynq

kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment --all

helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq -n lynq-system --create-namespace --wait
```

`--create-namespace` creates `lynq-system`, and the chart leaves the namespace to Helm. A chart up to 1.1.23 also needs `--set namespace.create=false`, or it fails with `namespaces "lynq-system" already exists`.
</Step>

<Step>
### Start a database with three customers [#start-a-database-with-three-customers]

Get the example files:

```bash
git clone --depth 1 https://github.com/k8s-lynq/lynq
cd lynq/examples/customer-web
```

`rows.sql` is the table. `acme` and `gamma` are active, and `beta` is not:

<RepoFile path="examples/customer-web/rows.sql" />

Load it into a throwaway MySQL:

```bash
kubectl create namespace lynq-demo
kubectl create configmap customers-sql -n lynq-demo --from-file=rows.sql
kubectl apply -f mysql.yaml
kubectl rollout status deployment/mysql -n lynq-demo
```

To start from another table, load another `rows.sql` under the same name: one of
[`examples/datasets`](https://github.com/k8s-lynq/lynq/tree/main/examples/datasets), or the
`rows.sql` the [Playground](/playground) downloads. Apply the `lynqhub.yaml` that comes with it in
the next step instead of this directory's; it maps that table's columns to the variables the
LynqForm uses.

```bash
kubectl create configmap customers-sql -n lynq-demo --from-file=rows.sql=../datasets/saas-tenants/rows.sql
```
</Step>

<Step>
### Point Lynq at the table [#point-lynq-at-the-table]

The LynqHub says where the rows are and which columns are the id and the active flag:

<RepoFile path="examples/customer-web/lynqhub.yaml" />

The LynqForm says what every active row gets:

<RepoFile path="examples/customer-web/lynqform.yaml" />

Apply both in a namespace of their own, with the password the hub reads:

```bash
kubectl create namespace customers
kubectl create secret generic mysql-credentials -n customers --from-literal=password=lynq-demo-password
kubectl apply -n customers -f lynqhub.yaml -f lynqform.yaml
```
</Step>

<Step>
### See what Lynq created [#see-what-lynq-created]

Within one sync (30 seconds here), there is a LynqNode for each active row:

<Captured name="01-get-lynq" />

Each LynqNode applied its Deployment and Service. `beta` is inactive, so it has none:

<Captured name="02-get-resources" />

A LynqNode's status says what it applied and whether it is Ready:

<Captured name="03-describe-node" from="Status:" />
</Step>

<Step>
### Change the table [#change-the-table]

Turn `beta` on:

```bash
kubectl exec -n lynq-demo deploy/mysql -- \
  mysql -uroot -plynq-demo-password -vvv lynq_demo \
  -e "UPDATE customers SET active = TRUE WHERE id = 'beta';"
```

<Captured name="04-activate-beta" />

On the next sync, `beta-web` appears:

<Captured name="05-get-nodes-after-activate" />

Now turn `acme` off:

```bash
kubectl exec -n lynq-demo deploy/mysql -- \
  mysql -uroot -plynq-demo-password -vvv lynq_demo \
  -e "UPDATE customers SET active = FALSE WHERE id = 'acme';"
```

<Captured name="06-deactivate-acme" />

Its LynqNode is deleted, and with it the Deployment and Service:

<Captured name="07-get-resources-after-deactivate" />

The hub counts what it wants and what is Ready:

<Captured name="08-get-hub" />
</Step>
</Steps>

## If something is stuck [#if-something-is-stuck]

**No LynqNodes after a minute.** Check the hub's conditions. A wrong password or host shows here:

```bash
kubectl describe lynqhub customers -n customers
```

**A LynqNode is not Ready.** Its conditions and events name the resource that failed:

```bash
kubectl describe lynqnode acme-web -n customers
```

**The controller is not running.** cert-manager must be Ready first:

```bash
kubectl get pods -n cert-manager
kubectl logs -n lynq-system deploy/lynq-controller-manager
```

More in [Troubleshooting](/docs/operate/troubleshooting).

## Clean up [#clean-up]

```bash
kind delete cluster --name lynq
```

## Next [#next]

- [Installation](/docs/install): a production or staging cluster
- [Datasource Configuration](/docs/guides/datasource): connect your own database
- [Templates](/docs/guides/templates): what a LynqForm can render
- [Policies](/docs/concepts/policies): keep resources on delete, take over existing ones, and the other policies