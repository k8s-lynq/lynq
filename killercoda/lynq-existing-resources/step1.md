# Step 1: Prepare the Cluster

Check the cluster and create a namespace.

## Verify Kubernetes Cluster

Check that the node is ready:

```bash
kubectl get nodes
```{{exec}}

One node is listed with status `Ready`.

## Create Demo Namespace

Create the namespace for this scenario:

```bash
kubectl create namespace lynq-demo
```{{exec}}

**Checkpoint**:
- The node is `Ready`
- The `lynq-demo` namespace exists

Click **Continue** to create the resources Lynq will adopt.
