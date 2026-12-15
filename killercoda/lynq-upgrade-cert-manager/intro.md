# Upgrade Lynq 1.2.1 to 1.3.0 and Stop Using cert-manager

Lynq 1.2.1 needs cert-manager to issue its webhook certificate. From 1.3.0, the operator can issue and renew that certificate itself.

You start from a cluster that runs Lynq 1.2.1 with cert-manager and two tenant apps. Then you:

1. Upgrade to 1.3.0. The Helm release keeps cert-manager.
2. Move to the operator's own certificate with `certManager.enabled=false`.
3. Remove cert-manager.

A loop writes to a LynqHub once a second the whole time. Each write goes through Lynq's mutating and validating webhooks, so a certificate the API server does not trust makes it fail.

## What You Check at the End

- **No write fails on a certificate.** The old and the new certificate are both trusted while the operator pods are replaced.
- **The tenant apps never restart.** At the end they run in the same pods as at the start.

A write can still fail to connect while an operator pod stops. The operator runs two replicas here, so that is rare. Such a write needs a retry; it is not a certificate error.

The steps follow [Upgrading from 1.2.1 to 1.3.0](https://lynq.sh/docs/upgrade#upgrading-from-121-to-130).

**Duration**: about 15 minutes.

Click **Start** to begin.
