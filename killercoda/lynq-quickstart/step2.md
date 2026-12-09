# Step 2: Deploy Lynq Operator

Install the Lynq Operator with Helm.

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

The chart installs three Custom Resource Definitions:

```bash
kubectl get crds | grep lynq
```{{exec}}

Three CRDs are listed:
- `lynqhubs.operator.lynq.sh`: the datasource connection and column mappings
- `lynqforms.operator.lynq.sh`: the resource templates
- `lynqnodes.operator.lynq.sh`: one object per active row and LynqForm

## View Operator Logs (Optional)

Show the last 20 lines of the operator log:

```bash
kubectl logs -n lynq-system -l control-plane=controller-manager --tail=20
```{{exec}}

**Checkpoint**: The Lynq operator is running.

Click **Continue** to set up the MySQL database.
