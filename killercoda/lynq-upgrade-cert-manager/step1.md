# Step 1: Install cert-manager and Lynq 1.2.1

Set up the cluster as it is before the upgrade.

## Install cert-manager

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.3/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment --all
```{{exec}}

An Available Deployment does not mean that the API server trusts cert-manager's own webhook yet. Wait until it accepts a test Issuer (`--dry-run=server` saves nothing):

```bash
until kubectl create -n cert-manager --dry-run=server -f - >/dev/null 2>&1 <<'YAML'
apiVersion: cert-manager.io/v1
kind: Issuer
metadata: {name: probe}
spec: {selfSigned: {}}
YAML
do sleep 2; done; echo "cert-manager is ready"
```{{exec}}

## Install Lynq 1.2.1

Install the 1.2.1 chart with two operator replicas:

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update
helm install lynq lynq/lynq --version 1.2.1 --namespace lynq-system --create-namespace \
  --set replicaCount=2 --wait --timeout 5m
```{{exec}}

## Check Who Issues the Certificate

The webhook configuration asks cert-manager to inject its CA:

```bash
kubectl get validatingwebhookconfiguration lynq-validating-webhook-configuration \
  -o jsonpath='{.metadata.annotations.cert-manager\.io/inject-ca-from}{"\n"}'
```{{exec}}

It prints `lynq-system/lynq-serving-cert`, the cert-manager Certificate that issues it:

```bash
kubectl get certificate -n lynq-system
```{{exec}}

**Checkpoint**: two Lynq 1.2.1 pods run, and cert-manager issues their webhook certificate.

Click **Continue** to start the tenant apps.
