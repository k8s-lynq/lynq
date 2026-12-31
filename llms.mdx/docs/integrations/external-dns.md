# ExternalDNS Integration Guide (/docs/integrations/external-dns)

Use ExternalDNS with Lynq to give each row its own DNS record. Lynq creates an annotated Ingress or Service for the row, and ExternalDNS creates the matching record. When Lynq deletes the Ingress or Service, ExternalDNS deletes the record if it runs with `policy=sync`. With `policy=upsert-only` (used in the Route53 install below), records are never deleted.

## Overview [#overview]

ExternalDNS synchronizes exposed Kubernetes Services and Ingresses with DNS providers such as AWS Route53, Google Cloud DNS and Cloudflare. With Lynq, a row's DNS record follows the row's Ingress or Service: created with it and, with `policy=sync`, deleted with it.

```mermaid
flowchart LR
    Node["LynqNode"]
    Resource["Ingress<br/>or Service"]
    ExternalDNS["ExternalDNS"]
    DNS["DNS record<br/>(Route53, ...)"]

    Node --> Resource --> ExternalDNS --> DNS

    class Node node
    class Resource k8s
    class ExternalDNS ext
    class DNS ok
```

### Use Cases [#use-cases]

- **Multi-customer SaaS**: one subdomain per row (`node-a.example.com`, `node-b.example.com`).
- **Short-lived environments**: a record is created and, with `policy=sync`, deleted with its LynqNode.
- **Multiple domains**: rows on different domains or subdomains.
- **TLS certificates**: with cert-manager, each row's hostname also gets a certificate.

## How It Works [#how-it-works]

1. **LynqNode created**: the LynqHub controller creates a LynqNode for the row.
2. **Resources applied**: the LynqNode controller applies an Ingress or Service with the `external-dns.kubernetes.io/hostname` annotation.
3. **Address assigned**: the load balancer or Ingress controller gives it an IP address.
4. **DNS sync**: ExternalDNS finds the annotated resource and creates the record.
5. **Propagation**: the provider propagates the record (seconds to minutes).
6. **LynqNode deleted**: Lynq deletes the Ingress or Service, and ExternalDNS deletes the record if it runs with `policy=sync`.

```mermaid
sequenceDiagram
    participant Lynq as Lynq
    participant K8s as Kubernetes API
    participant ED as ExternalDNS
    participant DNS as DNS Provider

    Lynq->>K8s: Create Ingress with hostname annotation
    K8s->>K8s: Assign LoadBalancer IP
    ED->>K8s: Watch Ingresses
    ED->>DNS: Create DNS A record
    DNS-->>ED: Record created

    Note over Lynq,DNS: Node Active

    Lynq->>K8s: Delete Ingress
    ED->>K8s: Detect deletion
    opt policy=sync
        ED->>DNS: Delete DNS record
    end
```

## Prerequisites [#prerequisites]

<Callout type="info" title="Requirements">
- Kubernetes cluster v1.28+
- Lynq installed and reconciling
- DNS provider account (AWS Route53, Cloudflare, etc.)
- DNS zone created in your provider
</Callout>

## Installation [#installation]

### 1. Install ExternalDNS [#1-install-externaldns]

#### Using Helm (Recommended) [#using-helm-recommended]

```bash
# Add the ExternalDNS repo
helm repo add external-dns https://kubernetes-sigs.github.io/external-dns/
helm repo update

# Install ExternalDNS for AWS Route53
helm install external-dns external-dns/external-dns \
  --namespace kube-system \
  --set provider.name=aws \
  --set "extraArgs[0]=--aws-zone-type=public" \
  --set "domainFilters[0]=example.com" \
  --set policy=upsert-only \
  --set txtOwnerId=my-cluster-id

# Or for Cloudflare
kubectl create secret generic cloudflare-api-token \
  --namespace kube-system \
  --from-literal=token=<your-api-token>
helm install external-dns external-dns/external-dns \
  --namespace kube-system \
  --set provider.name=cloudflare \
  --set "env[0].name=CF_API_TOKEN" \
  --set "env[0].valueFrom.secretKeyRef.name=cloudflare-api-token" \
  --set "env[0].valueFrom.secretKeyRef.key=token" \
  --set "domainFilters[0]=example.com" \
  --set policy=upsert-only
```

The Route53 install also needs AWS credentials: give the ExternalDNS ServiceAccount an IAM role that can change records in your hosted zone. The [ExternalDNS AWS Setup](https://github.com/kubernetes-sigs/external-dns/blob/master/docs/tutorials/aws.md) has the IAM policy.

#### Using Manifests [#using-manifests]

For detailed YAML manifests and provider-specific configurations, see:
- [ExternalDNS AWS Setup](https://github.com/kubernetes-sigs/external-dns/blob/master/docs/tutorials/aws.md)
- [ExternalDNS Cloudflare Setup](https://github.com/kubernetes-sigs/external-dns/blob/master/docs/tutorials/cloudflare.md)
- [ExternalDNS GCP Setup](https://github.com/kubernetes-sigs/external-dns/blob/master/docs/tutorials/gke.md)

### 2. Verify Installation [#2-verify-installation]

```bash
# Check ExternalDNS pod
kubectl get pods -n kube-system -l app.kubernetes.io/name=external-dns

# Check logs
kubectl logs -n kube-system -l app.kubernetes.io/name=external-dns
```

## Integration with Lynq [#integration-with-lynq]

### Basic Example: Ingress with a DNS Record [#basic-example-ingress-with-a-dns-record]

This LynqForm sets the ExternalDNS annotations on each row's Ingress:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: web-app-with-dns
  namespace: default
spec:
  hubId: my-hub

  # Deployment
  deployments:
  - id: app
    nameTemplate: "{{ .uid }}-app"
    spec:
      apiVersion: apps/v1
      kind: Deployment
      spec:
        replicas: 2
        selector:
          matchLabels:
            app: "{{ .uid }}"
        template:
          metadata:
            labels:
              app: "{{ .uid }}"
          spec:
            containers:
            - name: app
              image: nginx:alpine
              ports:
              - containerPort: 80

  # Service
  services:
  - id: app-service
    nameTemplate: "{{ .uid }}-svc"
    spec:
      apiVersion: v1
      kind: Service
      spec:
        selector:
          app: "{{ .uid }}"
        ports:
        - port: 80
          targetPort: 80

  # Ingress with ExternalDNS annotation
  ingresses:
  - id: web-ingress
    nameTemplate: "{{ .uid }}-ingress"
    annotationsTemplate:
      external-dns.kubernetes.io/hostname: "{{ .host }}"
      external-dns.kubernetes.io/ttl: "300"
    spec:
      apiVersion: networking.k8s.io/v1
      kind: Ingress
      spec:
        ingressClassName: nginx
        rules:
        - host: "{{ .host }}"
          http:
            paths:
            - path: /
              pathType: Prefix
              backend:
                service:
                  name: "{{ .uid }}-svc"
                  port:
                    number: 80
```

What happens:

1. Lynq creates an Ingress for each row (for example `acme-corp-ingress`).
2. ExternalDNS finds the Ingress by its `external-dns.kubernetes.io/hostname` annotation.
3. ExternalDNS creates an A or AAAA record that points at the Ingress load balancer IP.
4. When the LynqNode is deleted, Lynq deletes the Ingress, and ExternalDNS deletes the record if it runs with `policy=sync`.

Each row gets its own record:
- `acme-corp.example.com` → 1.2.3.4
- `beta-inc.example.com` → 1.2.3.4

### LoadBalancer Service Example [#loadbalancer-service-example]

For a LoadBalancer Service instead of an Ingress:

```yaml
services:
- id: lb-service
  nameTemplate: "{{ .uid }}-lb"
  annotationsTemplate:
    external-dns.kubernetes.io/hostname: "{{ .host }}"
    external-dns.kubernetes.io/ttl: "300"
  spec:
    apiVersion: v1
    kind: Service
    spec:
      type: LoadBalancer
      selector:
        app: "{{ .uid }}"
      ports:
      - port: 80
        targetPort: 80
```

## Common Annotations [#common-annotations]

ExternalDNS 0.22 changed the prefix of its annotations from `external-dns.alpha.kubernetes.io/` to `external-dns.kubernetes.io/`. If you run an older release, use the old prefix in the examples on this page. By default, ExternalDNS ignores annotations with the other prefix, and with `policy=sync` it then deletes their records. Before you upgrade ExternalDNS to 0.22 or later with existing records, set `--annotation-prefix=external-dns.alpha.kubernetes.io/` to keep the old prefix, or read its [release notes](https://github.com/kubernetes-sigs/external-dns/releases/tag/v0.22.0).

### Required [#required]

| Annotation | Description | Example |
|------------|-------------|---------|
| `external-dns.kubernetes.io/hostname` | DNS hostname to create | `node.example.com` |

### Optional [#optional]

| Annotation | Description | Default | Example |
|------------|-------------|---------|---------|
| `external-dns.kubernetes.io/ttl` | DNS TTL in seconds | `300` | `600` |
| `external-dns.kubernetes.io/target` | Override target IP/CNAME | Auto-detected | `1.2.3.4` |
| `external-dns.kubernetes.io/alias` | Use DNS alias (AWS Route53) | `false` | `true` |

### Provider-Specific [#provider-specific]

**AWS Route53:**
```yaml
annotations:
  external-dns.kubernetes.io/aws-weight: "100"
  external-dns.kubernetes.io/set-identifier: "primary"
```

**Cloudflare:**
```yaml
annotations:
  external-dns.kubernetes.io/cloudflare-proxied: "true"
```

## Multi-Domain Example [#multi-domain-example]

Put each row on its own domain with a template variable:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: multi-domain-template
spec:
  hubId: my-hub

  ingresses:
  - id: node-ingress
    nameTemplate: "{{ .uid }}-ingress"
    annotationsTemplate:
      # Use .host which is auto-extracted from .hostOrUrl
      external-dns.kubernetes.io/hostname: "{{ .host }}"
    spec:
      apiVersion: networking.k8s.io/v1
      kind: Ingress
      spec:
        ingressClassName: nginx
        rules:
        - host: "{{ .host }}"
          http:
            paths:
            - path: /
              pathType: Prefix
              backend:
                service:
                  name: "{{ .uid }}-svc"
                  port:
                    number: 80
```

The rows:
```sql
node_id      node_url                       is_active
---------    --------------------------     ---------
acme-corp    https://acme.example.com       1
beta-inc     https://beta.example.io        1
gamma-co     https://custom.domain.net      1
```

The resulting records:

- `acme.example.com` → acme-corp node
- `beta.example.io` → beta-inc node
- `custom.domain.net` → gamma-co node

## Verification Commands [#verification-commands]

After deploying, check each side:

```bash
# 1. Check Ingress has annotation and IP assigned
kubectl get ingress acme-corp-ingress

# Example output:
# NAME                    CLASS   HOSTS                    ADDRESS       PORTS   AGE
# acme-corp-ingress       nginx   acme.example.com         10.0.0.50     80      5m

# 2. Verify ExternalDNS annotation is present
kubectl get ingress acme-corp-ingress -o jsonpath='{.metadata.annotations.external-dns\.kubernetes\.io/hostname}'
# Expected: acme.example.com

# 3. Check ExternalDNS logs for record creation
kubectl logs -n kube-system -l app.kubernetes.io/name=external-dns --tail=50 | grep acme.example.com

# Expected log entries:
# time="..." level=info msg="Desired change: CREATE acme.example.com A [Id: /hostedzone/Z...]"
# time="..." level=info msg="Desired change: CREATE a-acme.example.com TXT [Id: /hostedzone/Z...]"
# time="..." level=info msg="Record in target zone: acme.example.com. 300 IN A 10.0.0.50"

# 4. Verify DNS record with dig (global DNS servers)
dig acme.example.com @8.8.8.8 +short
# Expected: 10.0.0.50 (the LoadBalancer IP)

dig acme.example.com @1.1.1.1 +short
# Expected: 10.0.0.50

# 5. Check TXT ownership record (the record type is part of its name)
dig TXT a-acme.example.com +short
# Expected: "heritage=external-dns,external-dns/owner=my-cluster-id,..."
```

Check the records with your provider's CLI:

```bash tab="AWS Route53"
# List hosted zones
aws route53 list-hosted-zones

# Get all records in zone
aws route53 list-resource-record-sets --hosted-zone-id Z1234567890 | jq '.ResourceRecordSets[] | select(.Name | contains("acme"))'

# Example output:
# {
#   "Name": "acme.example.com.",
#   "Type": "A",
#   "TTL": 300,
#   "ResourceRecords": [{"Value": "10.0.0.50"}]
# }

# Check specific record
aws route53 test-dns-answer --hosted-zone-id Z1234567890 --record-name acme.example.com --record-type A
# Expected: "ResponseCode": "NOERROR", "RecordData": ["10.0.0.50"]
```

```bash tab="Google Cloud DNS"
# List managed zones
gcloud dns managed-zones list

# List records in zone
gcloud dns record-sets list --zone=example-zone --filter="name=acme.example.com."

# Example output:
# NAME                  TYPE  TTL  DATA
# acme.example.com.     A     300  10.0.0.50

# Describe specific record
gcloud dns record-sets describe acme.example.com. --zone=example-zone --type=A
```

```bash tab="Cloudflare"
# Get zone ID
curl -X GET "https://api.cloudflare.com/client/v4/zones?name=example.com" \
  -H "Authorization: Bearer $CF_API_TOKEN" | jq '.result[0].id'

# List DNS records
curl -X GET "https://api.cloudflare.com/client/v4/zones/$ZONE_ID/dns_records?name=acme.example.com" \
  -H "Authorization: Bearer $CF_API_TOKEN" | jq '.result'

# Example output:
# [{
#   "name": "acme.example.com",
#   "type": "A",
#   "content": "10.0.0.50",
#   "ttl": 300,
#   "proxied": false
# }]
```

Check both systems together:

```bash
# Combined health check
echo "=== LynqNode Status ===" && \
kubectl get lynqnode acme-corp-web-app-with-dns -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' && \
echo "" && \
echo "=== Ingress IP ===" && \
kubectl get ingress acme-corp-ingress -o jsonpath='{.status.loadBalancer.ingress[0].ip}' && \
echo "" && \
echo "=== DNS Resolution ===" && \
dig +short acme.example.com @8.8.8.8

# Expected:
# === LynqNode Status ===
# True
# === Ingress IP ===
# 10.0.0.50
# === DNS Resolution ===
# 10.0.0.50
```

Resolve the hostname of every LynqNode:

```bash
# Get all node hostnames and verify DNS
kubectl get ingress -o jsonpath='{range .items[*]}{.spec.rules[0].host}{"\n"}{end}' | while read host; do
  ip=$(dig +short $host @8.8.8.8 | head -1)
  if [ -n "$ip" ]; then
    echo "✅ $host → $ip"
  else
    echo "❌ $host → NOT RESOLVED"
  fi
done

# Example output:
# ✅ acme.example.com → 10.0.0.50
# ✅ beta.example.com → 10.0.0.50
# ❌ gamma.example.com → NOT RESOLVED (propagating...)
```

Check propagation from several public resolvers:

```bash
# Online tools
# - https://dnschecker.org/#A/acme.example.com
# - https://www.whatsmydns.net/#A/acme.example.com

# Multiple DNS servers check
for ns in 8.8.8.8 1.1.1.1 208.67.222.222 9.9.9.9; do
  echo "DNS Server $ns: $(dig +short acme.example.com @$ns)"
done

# Example output:
# DNS Server 8.8.8.8: 10.0.0.50
# DNS Server 1.1.1.1: 10.0.0.50
# DNS Server 208.67.222.222: 10.0.0.50
# DNS Server 9.9.9.9: 10.0.0.50
```

## Troubleshooting [#troubleshooting]

### DNS Records Not Created [#dns-records-not-created]

**Problem:** DNS records don't appear in provider.

**Solution:**

1. **Check ExternalDNS logs:**
   ```bash
   kubectl logs -n kube-system -l app.kubernetes.io/name=external-dns
   ```

2. **Verify Ingress has IP:**
   ```bash
   kubectl get ingress <lynqnode-ingress> -o jsonpath='{.status.loadBalancer.ingress[0].ip}'
   ```

3. **Check annotation syntax:**
   ```bash
   kubectl get ingress <lynqnode-ingress> -o yaml | grep external-dns
   ```

4. **Verify domain filter:**
   ```bash
   kubectl get deployment external-dns -n kube-system -o yaml | grep domain-filter
   ```

### DNS Records Not Deleted [#dns-records-not-deleted]

**Problem:** DNS records remain after node deletion.

**Solution:**

1. **Check ExternalDNS policy:**
   - `policy=upsert-only` prevents deletion (change to `policy=sync`)
   - `policy=sync` allows ExternalDNS to delete records

2. **Check TXT records:**
   ```bash
   dig TXT a-<node-domain>  # cname-<node-domain> for a CNAME record
   ```
   ExternalDNS records ownership in TXT records. If the owner does not match, it does not delete the record.

### DNS Propagation Delays [#dns-propagation-delays]

**Problem:** DNS changes take too long to propagate.

**Solution:**

1. **Reduce TTL:**
   ```yaml
   annotations:
     external-dns.kubernetes.io/ttl: "60"  # 1 minute
   ```

2. **Check DNS propagation:**
   ```bash
   dig <node-domain> @8.8.8.8
   dig <node-domain> @1.1.1.1
   ```

3. **Use DNS checker:**
   - https://dnschecker.org
   - https://www.whatsmydns.net

## Best Practices [#best-practices]

### 1. Use Separate Hosted Zones [#1-use-separate-hosted-zones]

Use a dedicated DNS zone for row subdomains:

```bash
# Production nodes
--domain-filter=example.com

# Staging nodes
--domain-filter=staging.example.com
```

### 2. Set Appropriate TTLs [#2-set-appropriate-ttls]

```yaml
annotations:
  external-dns.kubernetes.io/ttl: "300"  # 5 minutes (good for production)
  # external-dns.kubernetes.io/ttl: "60"  # 1 minute (good for testing)
```

### 3. Use Policy: upsert-only for Safety [#3-use-policy-upsert-only-for-safety]

With `upsert-only`, ExternalDNS creates and updates records but never deletes them. Records of deleted LynqNodes then stay until you remove them:

```bash
helm install external-dns external-dns/external-dns \
  --set policy=upsert-only
```

### 4. Monitor ExternalDNS Logs [#4-monitor-externaldns-logs]

```bash
kubectl logs -n kube-system -l app.kubernetes.io/name=external-dns -f
```

### 5. Combine with cert-manager [#5-combine-with-cert-manager]

Lynq does not need cert-manager, but your Ingresses can use it. Have it issue a certificate per row with the DNS-01 challenge:

```yaml
ingresses:
- id: secure-ingress
  nameTemplate: "{{ .uid }}-ingress"
  annotationsTemplate:
    external-dns.kubernetes.io/hostname: "{{ .host }}"
    cert-manager.io/cluster-issuer: "letsencrypt-prod"
  spec:
    apiVersion: networking.k8s.io/v1
    kind: Ingress
    spec:
      tls:
      - hosts:
        - "{{ .host }}"
        secretName: "{{ .uid }}-tls"
      rules:
      - host: "{{ .host }}"
        http:
          paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: "{{ .uid }}-svc"
                port:
                  number: 80
```

## See Also [#see-also]

- [ExternalDNS Documentation](https://github.com/kubernetes-sigs/external-dns)
- [ExternalDNS Provider List](https://github.com/kubernetes-sigs/external-dns#status-of-providers)
- [Templates](/docs/guides/templates)
- [cert-manager Integration](https://cert-manager.io/docs/)
- [Integration with Flux](/docs/integrations/flux)