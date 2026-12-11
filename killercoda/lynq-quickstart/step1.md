# Step 1: Prepare the Cluster

Check the cluster and create the namespaces.

## Verify Kubernetes Cluster

Check that the node is ready:

```bash
kubectl get nodes
```{{exec}}

One node is listed with status `Ready`.

## Create Namespaces

Create the two namespaces this scenario uses:

```bash
kubectl create namespace lynq-system
kubectl create namespace lynq-demo
```{{exec}}

**Checkpoint**:
- The node is `Ready`
- The `lynq-system` and `lynq-demo` namespaces exist

Click **Continue** to deploy the Lynq operator.
