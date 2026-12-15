# Upgrade Complete

You upgraded Lynq from 1.2.1 to 1.3.0 and removed cert-manager while writes and tenant apps kept going.

## What You Did

1. Installed Lynq 1.2.1 with cert-manager, two tenant apps and a write every second
2. Upgraded to 1.3.0: the Helm release kept cert-manager
3. Set `certManager.enabled=false`: the operator issued its own certificate, and `caBundle` trusted both
4. Removed cert-manager and restarted the operator

No write failed on a certificate, and the tenant pods never restarted.

## On Your Own Cluster

- Follow [Upgrading from 1.2.1 to 1.3.0](https://lynq.sh/docs/upgrade#upgrading-from-121-to-130). It also covers Argo CD and Kustomize, which move to the operator's certificate during the upgrade.
- With `rbac.create=false`, grant `get` and `patch` on Lynq's two webhook configurations before you move.
- Run two or more operator replicas, so a write rarely meets a pod that is stopping. A client that writes LynqHubs or LynqForms should retry a failed write.
- Remove cert-manager last, and only if nothing else uses it.

## Learn More

- [Webhook certificate](https://lynq.sh/docs/operate/troubleshooting#webhook-certificate) in Troubleshooting
- [Lynq documentation](https://lynq.sh/)
- [GitHub repository](https://github.com/k8s-lynq/lynq)
