# Step 5: Remove cert-manager and Check

Nothing in Lynq needs cert-manager any more. Remove it, restart the operator without it, then read the results.

## Remove cert-manager

Delete the Secret cert-manager issued for Lynq, which the chart no longer uses:

```bash
kubectl delete secret -n lynq-system lynq-serving-cert
```{{exec}}

On your own cluster, first check that nothing else uses cert-manager. Uninstalling it with its CRDs deletes every Certificate this lists:

```bash
kubectl get certificates.cert-manager.io -A
```{{exec}}

Here the list is empty. Uninstall cert-manager:

```bash
kubectl delete -f https://github.com/cert-manager/cert-manager/releases/download/v1.16.3/cert-manager.yaml --timeout=5m
```{{exec}}

## Restart the Operator Without cert-manager

```bash
kubectl rollout restart -n lynq-system deployment/lynq-controller-manager
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
```{{exec}}

## Stop the Writes and Read the Log

```bash
kill "$(cat /root/writes.pid)"
echo "$(grep -c annotated /root/writes.log) writes succeeded"
grep -v annotated /root/writes.log | sort | uniq -c
```{{exec}}

The second command lists each failed write. Usually there are none, or a few `connection refused` or `no endpoints available` lines from the moments an operator pod stopped. Search them for certificate errors:

```bash
grep -iE 'x509|certificate|tls:' /root/writes.log || echo "no write failed on a certificate"
```{{exec}}

It prints `no write failed on a certificate`.

## Compare the Tenant Pods

```bash
kubectl get pods -n lynq-demo -l lynq.sh/tenant --sort-by=.metadata.name \
  -o custom-columns=POD:.metadata.name,UID:.metadata.uid,RESTARTS:.status.containerStatuses[0].restartCount \
  > /root/pods-after.txt
diff /root/pods-before.txt /root/pods-after.txt && echo "same pods, no restarts"
```{{exec}}

It prints `same pods, no restarts`: the upgrade and the move replaced only the operator's pods.

## Check the Webhooks Once More

A server-side dry run calls both webhooks and saves nothing:

```bash
kubectl annotate lynqhub tenant-hub -n lynq-demo lynq-check=1 --dry-run=server
```{{exec}}

**Checkpoint**: cert-manager is gone, the operator serves its own certificate, no write failed on a certificate, and the tenant apps never restarted.

Click **Continue** to finish.
