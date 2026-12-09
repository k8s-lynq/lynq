# Step 1: Install Prerequisites

Check the cluster and install cert-manager. Lynq's admission webhooks need the certificate that cert-manager issues.

## Verify Kubernetes Cluster

Check that the node is ready:

```bash
kubectl get nodes
```{{exec}}

One node is listed with status `Ready`.

## Install cert-manager

Install cert-manager:

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
```{{exec}}

Wait for the cert-manager Deployments to become available:

```bash
kubectl wait --for=condition=Available --timeout=300s -n cert-manager \
  deployment/cert-manager \
  deployment/cert-manager-webhook \
  deployment/cert-manager-cainjector
```{{exec}}

List the cert-manager pods:

```bash
kubectl get pods -n cert-manager
```{{exec}}

## Create Namespaces

Create the two namespaces this scenario uses:

```bash
kubectl create namespace lynq-system
kubectl create namespace lynq-demo
```{{exec}}

**Checkpoint**:
- The node is `Ready`
- The cert-manager pods are running in the `cert-manager` namespace
- The `lynq-system` and `lynq-demo` namespaces exist

Click **Continue** to deploy the Lynq operator.
