# Step 4: Deploy Lynq Operator

Install the Lynq Operator with Helm.

## Create Lynq Namespace

```bash
kubectl create namespace lynq-system
```{{exec}}

## Add the Helm Repository

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update
```{{exec}}

## Install Lynq Operator

Install the chart into `lynq-system`:

```bash
helm install lynq lynq/lynq --namespace lynq-system
```{{exec}}

Wait for the operator Deployment to become available:

```bash
kubectl wait --for=condition=Available --timeout=300s -n lynq-system \
  deployment/lynq-controller-manager
```{{exec}}

## Verify Installation

List the pods in `lynq-system`:

```bash
kubectl get pods -n lynq-system
```{{exec}}

The `lynq-controller-manager` pod is `Running`.

## Verify CRDs

List the installed Custom Resource Definitions:

```bash
kubectl get crds | grep lynq
```{{exec}}

Three CRDs are listed:
- `lynqhubs.operator.lynq.sh`: the datasource connection and column mappings
- `lynqforms.operator.lynq.sh`: the resource templates
- `lynqnodes.operator.lynq.sh`: one object per active row and LynqForm

## Verify Existing ConfigMaps Still Exist

Installing Lynq does not touch existing resources. Confirm the ConfigMaps are unchanged:

```bash
kubectl get configmaps -n lynq-demo -l team=platform
```{{exec}}

Show the old value in one of them:

```bash
kubectl get configmap app-alpha-config -n lynq-demo -o jsonpath='{.data.DATABASE_URL}'; echo ""
```{{exec}}

The output is `postgres://old-db:5432/alpha`. It changes when Lynq adopts the ConfigMap in step 6.

**Checkpoint**:
- The Lynq operator is running
- The ConfigMaps still have their original values

Click **Continue** to create the LynqHub.
