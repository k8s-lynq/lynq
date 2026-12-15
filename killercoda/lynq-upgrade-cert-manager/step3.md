# Step 3: Upgrade to 1.3.0

Upgrade the chart. An existing release that uses cert-manager keeps it.

## Save the Values

```bash
helm get values lynq -n lynq-system -o yaml | tee /root/lynq-values.yaml
```{{exec}}

The file holds what you set at install (`replicaCount: 2`). Pass it to every upgrade, instead of `--reuse-values`, so the new chart's defaults apply.

## Upgrade

```bash
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.0 \
  -f /root/lynq-values.yaml --wait --timeout 5m
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
```{{exec}}

## Check Who Issues the Certificate

The values do not set `certManager.enabled`, so the chart looks at the release and finds cert-manager in use. The annotation is still there:

```bash
kubectl get validatingwebhookconfiguration lynq-validating-webhook-configuration \
  -o jsonpath='{.metadata.annotations.cert-manager\.io/inject-ca-from}{"\n"}'
```{{exec}}

The operator does not issue a certificate of its own: its arguments have no `--webhook-cert-secret` flag.

```bash
kubectl get deployment -n lynq-system lynq-controller-manager \
  -o jsonpath='{.spec.template.spec.containers[0].args}{"\n"}'
```{{exec}}

## Check the Writes

```bash
tail -3 /root/writes.log
```{{exec}}

**Checkpoint**: Lynq 1.3.0 runs, and cert-manager still issues its certificate.

Click **Continue** to move to the operator's own certificate.
