# Killercoda Scenarios for Lynq

Interactive scenarios for [Killercoda](https://killercoda.com/). Each one runs in a disposable cluster in the browser.

## Available Scenarios

### [lynq-quickstart](./lynq-quickstart/)

**Database-Driven Kubernetes Automation in 10 Minutes**

Steps:
1. Install the Lynq Operator
2. Set up a MySQL database with sample rows
3. Create a LynqHub that reads the rows
4. Define a LynqForm
5. Insert, deactivate and reactivate rows, and watch the resources follow

**Duration**: ~10 minutes
**Environment**: Kubernetes (kubeadm 1-node)

---

### [lynq-existing-resources](./lynq-existing-resources/)

**Adopt Existing Resources with Database Sync**

Lynq takes over Kubernetes resources that already exist. Steps:
1. Create three ConfigMaps that stand in for existing resources
2. Set up a MySQL table that holds their values
3. Install the Lynq Operator
4. Use `conflictPolicy: Force` to adopt the ConfigMaps
5. Change rows and watch the ConfigMaps update on the next sync
6. Edit a ConfigMap by hand and see when Lynq reverts it

**Key concept**: with `conflictPolicy: Force`, Lynq applies with Server-Side Apply and `force=true`. It takes ownership of the template's fields and updates the resource in place instead of deleting and recreating it.

**Use cases**:
- Moving resources managed with `kubectl` by hand to a database table
- Keeping configuration for several apps in one table
- Reverting manual edits to managed fields

**Duration**: ~15 minutes
**Environment**: Kubernetes (kubeadm 1-node)

---

### [lynq-upgrade-cert-manager](./lynq-upgrade-cert-manager/)

**Upgrade 1.2.1 to 1.3.0 and Stop Using cert-manager**

Steps:
1. Install cert-manager and Lynq 1.2.1 with two replicas
2. Run two tenant apps from a MySQL table, and write to the LynqHub once a second
3. Upgrade to 1.3.0: the Helm release keeps cert-manager
4. Move to the operator's own certificate with `certManager.enabled=false`
5. Remove cert-manager, then check that no write failed on a certificate and that the tenant pods never restarted

**Duration**: ~15 minutes
**Environment**: Kubernetes (kubeadm 1-node)

## Publishing to Killercoda

### Prerequisites

1. Create an account on [Killercoda](https://killercoda.com/)
2. Fork/clone this repository

### Setup

1. Go to [Killercoda Creator](https://killercoda.com/creator/)
2. Connect your GitHub repository
3. Select the `killercoda` directory as the scenarios root
4. Publish the scenarios

### Scenario Structure

Each scenario follows this structure:

```
scenario-name/
├── index.json      # Scenario configuration
├── intro.md        # Introduction page
├── step1.md        # Step 1
├── step2.md        # Step 2
├── ...
└── finish.md       # Completion page
```

### `index.json` Configuration

```json
{
  "title": "Scenario Title",
  "description": "Short description",
  "details": {
    "intro": { "text": "intro.md" },
    "steps": [
      { "title": "Step Title", "text": "step1.md" }
    ],
    "finish": { "text": "finish.md" }
  },
  "backend": {
    "imageid": "kubernetes-kubeadm-1node"
  }
}
```

### Available Backend Images

- `kubernetes-kubeadm-1node`: single-node Kubernetes cluster
- `kubernetes-kubeadm-2nodes`: two-node Kubernetes cluster
- `ubuntu`: plain Ubuntu environment

## Contributing

When creating new scenarios:

1. Create a new directory under `killercoda/`
2. Add `index.json` with scenario metadata
3. Add markdown files for each step
4. Use `{{exec}}` suffix for executable code blocks
5. Test locally using Killercoda's preview feature

### Markdown Syntax for Executable Commands

```markdown
```bash
kubectl get pods
```{{exec}}
```

Killercoda renders this as a command the reader can click to run.

## Links

- [Killercoda Documentation](https://killercoda.com/docs)
- [Lynq Documentation](https://lynq.sh/)
- [Lynq GitHub Repository](https://github.com/k8s-lynq/lynq)
