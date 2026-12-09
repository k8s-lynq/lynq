# cert-manager Dependency Guide

## Why is cert-manager Required?

The Lynq Operator uses Kubernetes admission webhooks for two jobs.

1. **Validation webhooks**
   - Reject an invalid LynqHub or LynqForm when it is created or updated
   - Check template syntax at admission time, before any reconcile
   - Check references inside a LynqForm: `hubId` must be set, and every `dependIds` entry must name a resource in the form with no cycle. Whether the LynqHub exists is checked by the LynqForm controller, not the webhook
   - Check value mappings: `uid` and `activate` are required; `hostOrUrl` is deprecated and returns a warning

2. **Mutating webhooks (defaulting)**
   - Set default values for optional fields, so manifests can leave them out

## Why Webhooks Need TLS Certificates

The Kubernetes API server calls admission webhooks only over TLS (HTTPS). The certificate lets the API server verify that it is talking to the webhook server.

cert-manager handles the certificate:
- Issues it (CSR and CA signing)
- Renews it before it expires
- Injects the CA bundle into the webhook configurations

## Installation Options

### Standard Installation (cert-manager Required)

cert-manager is required for every installation, so the same validation runs in every environment.

```bash
# Step 1: Install cert-manager
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml

# Step 2: Wait for cert-manager to be ready
kubectl wait --for=condition=Available --timeout=300s -n cert-manager \
  deployment/cert-manager \
  deployment/cert-manager-webhook \
  deployment/cert-manager-cainjector

# Step 3: Verify
kubectl get pods -n cert-manager

# Step 4: Install lynq
helm repo add lynq https://k8s-lynq.github.io/lynq
helm repo update
helm install lynq lynq/lynq \
  --namespace lynq-system \
  --create-namespace
```

**Result**: validation and defaulting run as they do in every other environment.

### Local Development

Use the same steps with `values-local.yaml`, which sets smaller resource limits and shorter probe delays:

```bash
# Install cert-manager (same as above)
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook

# Install with local development values
helm install lynq lynq/lynq \
  -f https://raw.githubusercontent.com/k8s-lynq/lynq/main/chart/values-local.yaml \
  --namespace lynq-system \
  --create-namespace
```

With these values:
- Invalid objects are rejected at admission time
- Optional fields get their defaults from the webhook
- Behavior matches production
- The operator uses a lower CPU limit (`200m`)

---

## What Happens Without cert-manager?

### Scenario: Webhooks Enabled, cert-manager Not Installed

```bash
# This configuration will FAIL
helm install lynq lynq/lynq \
  --namespace lynq-system --create-namespace \
  --set webhook.enabled=true \
  --set certManager.enabled=true
# (but cert-manager is not actually installed in the cluster)
```

**Result**:
1. Certificate resource is created
2. Certificate remains in "Pending" state (no cert-manager to fulfill it)
3. Webhook secret is never created
4. Operator pod fails to start (cannot mount webhook certificate)
5. ValidatingWebhookConfiguration has no CA bundle (admission fails)

**Error logs**:
```
Error: secret "lynq-serving-cert" not found
```

**Fix**:
```bash
# Install cert-manager
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook

# Wait for certificate to be issued
kubectl wait --for=condition=Ready --timeout=60s -n lynq-system \
  certificate/lynq-serving-cert

# Restart operator pod to pick up certificate
kubectl rollout restart deployment -n lynq-system
```

---

## Why We Require cert-manager for All Environments

Earlier versions allowed disabling webhooks for local development. We no longer support this, for these reasons:

1. **Consistency**: development behaves like production.
2. **Early detection**: validation rejects errors at admission time, before a reconcile fails.
3. **One install path**: one supported configuration is easier to support.
4. **Common dependency**: most Kubernetes clusters already run cert-manager.

### What You Would Lose Without Webhooks

The CRD schema already rejects a LynqHub with a missing field or a datasource block that does not match `source.type`. It accepts empty strings, though, so without webhooks this invalid LynqHub is accepted:

```yaml
# This INVALID config would be accepted (empty required fields)
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: broken-registry
spec:
  source:
    type: mysql
    mysql:
      host: ""
      username: ""
      database: nodes
      table: nodes
  valueMappings:
    uid: id
    activate: active
  # Operator will fail at reconciliation time (not admission time)
```

With webhooks, it is rejected:
```
Error from server (Forbidden): error when creating "broken-registry.yaml":
admission webhook "vlynqhub.kb.io" denied the request: mysql.host is required
```

---

## FAQ

### Q: Can I use my own certificate instead of cert-manager?

**A:** Yes, but we do not recommend it. You need to:
1. Create the TLS secret with your certificate
2. Inject the CA bundle into the webhook configurations
3. Renew the certificate before it expires
4. Set `certManager.enabled=false` so the chart creates no Certificate resource

```bash
# Create secret manually
kubectl create secret tls lynq-serving-cert \
  --cert=path/to/cert.pem \
  --key=path/to/key.pem \
  -n lynq-system

# Install without cert-manager resources
helm install lynq lynq/lynq \
  --namespace lynq-system --create-namespace \
  --set webhook.enabled=true \
  --set certManager.enabled=false
```

We do not recommend this because a missed manual renewal breaks admission for every LynqHub and LynqForm, and cert-manager does the renewal for you.

---

### Q: Can I disable webhooks for local development?

**A:** No. Webhooks are required in every environment.

cert-manager installs in a local cluster (minikube, kind, k3d) with one command:
```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
```

With webhooks, configuration and template syntax errors are rejected when you apply the object, in every environment.

---

### Q: What if cert-manager is already installed in my cluster?

**A:** Install the operator as usual:

```bash
# Verify cert-manager is present
kubectl get pods -n cert-manager

# Install lynq (will use existing cert-manager)
helm install lynq lynq/lynq \
  --namespace lynq-system --create-namespace
```

The chart does not install cert-manager as a dependency. It expects cert-manager to be installed already.

---

### Q: Can I use a different cert-manager version?

**A:** Yes, if it serves the `cert-manager.io/v1` API:
- cert-manager v1.0 or later (API version `cert-manager.io/v1`)
- Recommended: v1.13 or later

The operator's Certificate resource uses `cert-manager.io/v1` API.

---

### Q: What about clusters without internet access (air-gapped)?

**A:** You need to:
1. Pre-load cert-manager images into your private registry
2. Install cert-manager from your registry
3. Install lynq

```bash
# Example for air-gapped environments
helm install cert-manager jetstack/cert-manager \
  --set image.repository=my-registry.com/cert-manager-controller \
  --set webhook.image.repository=my-registry.com/cert-manager-webhook \
  --set cainjector.image.repository=my-registry.com/cert-manager-cainjector

helm install lynq lynq/lynq \
  --namespace lynq-system --create-namespace \
  --set image.registry=my-registry.com
```

---

## Verification Checklist

After installation, run these checks:

```bash
# 1. Check cert-manager pods
kubectl get pods -n cert-manager
# Expected: cert-manager, cert-manager-webhook, cert-manager-cainjector (all Running)

# 2. Check certificate is issued
kubectl get certificate -n lynq-system
# Expected: lynq-serving-cert (Ready=True)

# 3. Check secret is created
kubectl get secret lynq-serving-cert -n lynq-system
# Expected: Type=kubernetes.io/tls

# 4. Check webhook configurations
kubectl get validatingwebhookconfiguration | grep lynq
kubectl get mutatingwebhookconfiguration | grep lynq
# Expected: CA bundle is populated (not empty)

# 5. Test webhook validation
kubectl apply -f - <<EOF
apiVersion: operator.lynq.sh/v1
kind: LynqHub
metadata:
  name: test-invalid
spec:
  # Missing required fields - should be rejected
EOF
# Expected: Error from server (admission webhook denied the request)
```

If any step fails, see [Troubleshooting](./README.md#troubleshooting) in the chart README.

---

## Summary

| Scenario | cert-manager | webhook.enabled | Result | Use Case |
|----------|--------------|-----------------|--------|----------|
| **Standard (All Environments)** | Installed | true | Full validation & defaulting | All deployments (prod, dev, test) |
| **Broken Configuration** | Not installed | true | Installation fails | Misconfiguration: install cert-manager first |

**Policy**: cert-manager is required for every installation, so the same validation runs in every environment.
