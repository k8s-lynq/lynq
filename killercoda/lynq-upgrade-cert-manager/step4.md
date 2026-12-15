# Step 4: Move to the Operator's Certificate

Set `certManager.enabled=false`. The operator issues its own certificate and adds its CA to the webhook configurations before any pod serves that certificate.

## Upgrade

```bash
helm upgrade lynq lynq/lynq --namespace lynq-system --version 1.3.0 \
  -f /root/lynq-values.yaml --set certManager.enabled=false --wait --timeout 5m
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
```{{exec}}

To keep this setting in later upgrades, add `certManager.enabled: false` to `/root/lynq-values.yaml`.

## Check Who Issues the Certificate

The cert-manager annotation is gone (the line is empty):

```bash
kubectl get validatingwebhookconfiguration lynq-validating-webhook-configuration \
  -o jsonpath='{.metadata.annotations.cert-manager\.io/inject-ca-from}{"\n"}'
```{{exec}}

The operator now writes the certificate to the Secret `lynq-webhook-cert`:

```bash
kubectl get secret -n lynq-system lynq-webhook-cert
kubectl get deployment -n lynq-system lynq-controller-manager \
  -o jsonpath='{.spec.template.spec.containers[0].args}{"\n"}'
```{{exec}}

## Both Certificates Are Trusted

The `caBundle` of each webhook keeps cert-manager's certificate and adds the operator's CA. While the pods were replaced, an old pod served cert-manager's certificate and a new pod the operator's, and the API server trusted both:

```bash
kubectl get validatingwebhookconfiguration lynq-validating-webhook-configuration \
  -o jsonpath='{.webhooks[0].clientConfig.caBundle}' | base64 -d > /root/ca-bundle.pem
grep -c 'BEGIN CERTIFICATE' /root/ca-bundle.pem
openssl crl2pkcs7 -nocrl -certfile /root/ca-bundle.pem | openssl pkcs7 -print_certs -noout
```{{exec}}

Two certificates are listed. The operator keeps every certificate in `caBundle` until it expires.

## Check the Writes

```bash
tail -3 /root/writes.log
```{{exec}}

**Checkpoint**: the operator issues the webhook certificate, and `caBundle` trusts both certificates.

Click **Continue** to remove cert-manager.
