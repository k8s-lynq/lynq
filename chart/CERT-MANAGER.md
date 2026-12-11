# Webhook Certificate

The API server calls Lynq's admission webhooks over TLS. The webhooks validate LynqHubs and LynqForms and fill in their defaults, and they are always on. `certManager.enabled` decides who issues their certificate:

| `certManager.enabled` | Issued by |
|---|---|
| unset (default) | cert-manager if this release already uses it, otherwise the operator |
| `false` | The operator |
| `true` | cert-manager |

Helm finds out whether the release uses cert-manager by reading the `cert-manager.io/inject-ca-from` annotation of its webhook configurations in the cluster. `helm template` and Argo CD cannot read it, so there an unset value means the operator. Set the value explicitly with those.

## The Operator's Certificate

The operator issues a self-signed certificate valid for one year, renews it 120 days before it expires, and puts its CA into the `caBundle` of both webhook configurations. Every replica checks this every 10 seconds.

- The certificate is in Secret `<fullname>-webhook-cert`, in the operator's namespace. The CA's private key is not stored. Deleting the Secret makes the operator issue a new certificate, but the old one stays trusted until it expires. If its key leaked, see [Replace a leaked key](https://lynq.sh/docs/operate/troubleshooting#replace-a-leaked-key).
- The operator needs `get` and `patch` on its two webhook configurations. The chart grants this, unless `rbac.create` is `false`.
- `helm uninstall` leaves the Secret. A later install reuses it.
- The `lynq_webhook_cert_expiry_timestamp_seconds` metric is the time at which the certificate in use expires. The `LynqWebhookCertExpiring` alert fires when less than 90 days are left.

## cert-manager

Install cert-manager v1.13 or later first:

```bash
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.3/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment --all

helm install lynq lynq/lynq \
  --namespace lynq-system --create-namespace \
  --set certManager.enabled=true
```

The chart creates an `Issuer` and a `Certificate`. `webhook.certificate.*` in `values.yaml` sets the issuer, duration and renewal time.

To move an existing release to the operator's certificate, see [Stop using cert-manager](https://lynq.sh/docs/upgrade#stop-using-cert-manager).
