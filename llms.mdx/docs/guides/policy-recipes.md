# Policy Combinations - Practical Examples (/docs/guides/policy-recipes)

Each resource type needs its own combination of `creationPolicy`, `deletionPolicy`, `conflictPolicy` and `patchStrategy`. The four examples below cover a PVC, an init Job, an application Deployment and a ConfigMap that outlives its node.

## Overview [#overview]

| Example | Use Case | Key Pattern | Policies |
|---------|----------|-------------|----------|
| [Example 1](#example-1-stateful-data-pvc) | Persistent Data | Immutable + Retained | `Once + Retain + Stuck` |
| [Example 2](#example-2-init-job) | One-time Setup | Run Once + Cleanup | `Once + Delete + Force` |
| [Example 3](#example-3-application-deployment) | Main Application | Sync + Cleanup | `WhenNeeded + Delete + Stuck` |
| [Example 4](#example-4-shared-infrastructure) | Shared Config | Sync + Retained | `WhenNeeded + Retain + Force` |

## Example 1: Stateful Data (PVC) [#example-1-stateful-data-pvc]

**Use case:** storage that stays when its LynqNode is deleted.

### Configuration [#configuration]

```yaml
persistentVolumeClaims:
  - id: data
    creationPolicy: Once        # Create only once
    deletionPolicy: Retain      # Keep data after node deletion
    conflictPolicy: Stuck       # Don't overwrite existing PVCs
    patchStrategy: apply        # Standard SSA
    nameTemplate: "{{ .uid }}-data"
    spec:
      apiVersion: v1
      kind: PersistentVolumeClaim
      spec:
        accessModes: ["ReadWriteOnce"]
        resources:
          requests:
            storage: 10Gi
```

### Lifecycle Flow [#lifecycle-flow]

```mermaid
flowchart TD
    Start([Node Created])
    CheckExists{PVC Exists?}
    HasAnnotation{Has created-once<br/>annotation?}
    CreatePVC[Create PVC<br/>+ Add annotation<br/>+ Label tracking only<br/>NO ownerReference]
    SkipCreate[Skip Creation<br/>Count as Ready]
    TemplateChange[Template Updated]
    SkipUpdate[Skip Update<br/>CreationPolicy=Once]
    NodeDelete[Node Deleted]
    RemoveLabels[Remove Tracking Labels<br/>Add Orphan Labels]
    PVCRetained[PVC Retained in Cluster<br/>Data Preserved]
    ConflictDetect{PVC owned by<br/>another controller?}
    MarkDegraded[Mark Node Degraded<br/>Emit ResourceConflict Event]

    Start --> CheckExists
    CheckExists -->|No| ConflictDetect
    CheckExists -->|Yes| HasAnnotation

    ConflictDetect -->|No| CreatePVC
    ConflictDetect -->|Yes| MarkDegraded

    HasAnnotation -->|Yes| SkipCreate
    HasAnnotation -->|No| CreatePVC

    CreatePVC --> TemplateChange
    SkipCreate --> TemplateChange
    TemplateChange --> SkipUpdate

    SkipUpdate --> NodeDelete
    NodeDelete --> RemoveLabels
    RemoveLabels --> PVCRetained

    class SkipCreate,SkipUpdate skip
    class PVCRetained ok
    class MarkDegraded fail
```

### Rationale [#rationale]

- **`Once`**: the PVC spec should not change after creation. Many storage classes do not allow a size change.
- **`Retain`**: the PVC is created without an ownerReference, so the garbage collector does not delete it with the LynqNode.
- **`Stuck`**: Lynq does not overwrite a PVC that another manager owns when it first creates this one.
- **`apply`**: Server-Side Apply, the default.

### Key Behaviors [#key-behaviors]

- Created once and not updated, even when the template changes.
- Stays when the LynqNode is deleted. Lynq tracks it by label.
- A conflict is detected only when Lynq first creates it.
- Once the `created-once` annotation is set, `ApplyResource` is not called for it again.

### Delete and Recreate Scenario [#delete-and-recreate-scenario]

<Callout type="warn" title="CreationPolicy=Once Limitation">
With `creationPolicy: Once`, the operator skips any resource that has the `created-once` annotation. When the LynqNode is recreated:

- The resource is not re-adopted.
- The orphan markers stay on it.
- No conflict is detected, because `ApplyResource` is not called.
- The resource counts as Ready, but Lynq does not manage it.
</Callout>

The sequence for a PVC named `acme-data`:

```mermaid
sequenceDiagram
    participant User
    participant Node as LynqNode CR
    participant Operator
    participant PVC as PVC (acme-data)

    Note over Node,PVC: Phase 1: Initial State
    User->>Node: Create Node (uid: acme)
    Node->>Operator: Reconcile
    Operator->>PVC: Create PVC<br/>+ created-once: true<br/>+ NO ownerReference
    Note over PVC: Active & Managed Once

    Note over Node,PVC: Phase 2: Deletion
    User->>Node: Delete Node
    Node->>Operator: Finalizer runs
    Operator->>PVC: Add orphan labels<br/>(created-once: true REMAINS)
    Note over PVC: Orphaned but exists<br/>orphaned: true<br/>created-once: true

    Note over Node,PVC: Phase 3: Recreation (Same UID)
    User->>Node: Create Node (uid: acme)
    Node->>Operator: Reconcile
    Operator->>PVC: Check exists & has created-once?
    PVC-->>Operator: Yes, has created-once
    Operator->>Operator: SKIP (continue)<br/>Count as Ready<br/>NO ApplyResource call
    Note over PVC: STILL ORPHANED<br/>orphaned: true remains<br/>created-once: true remains
```

To recover, remove the annotation by hand:

```bash
# Remove the created-once annotation to allow re-adoption
kubectl annotate pvc acme-data lynq.sh/created-once-

# Next reconciliation will call ApplyResource and remove orphan markers
```

---

## Example 2: Init Job [#example-2-init-job]

**Use case:** an initialization task that runs once per node and is deleted with the node.

To run a migration for every new revision, or to gate the node on its result, use a `preApply`
[lifecycle hook](/docs/concepts/lifecycle-hooks) instead. A hook runs once per revision, a failed
hook blocks the revision and marks the node `Degraded`, and its Job is not one of the node's
resources. Keep this recipe for a Job that runs once per node lifetime.

### Configuration [#configuration-1]

```yaml
jobs:
  - id: init
    creationPolicy: Once        # Run only once
    deletionPolicy: Delete      # Clean up after node deletion
    conflictPolicy: Force       # No effect with patchStrategy: replace
    patchStrategy: replace      # Exact job spec
    nameTemplate: "{{ .uid }}-init"
    spec:
      apiVersion: batch/v1
      kind: Job
      spec:
        template:
          spec:
            containers:
            - name: init
              image: busybox
              command: ["sh", "-c", "echo Initializing {{ .uid }}"]
            restartPolicy: Never
```

### Lifecycle Flow [#lifecycle-flow-1]

```mermaid
flowchart TD
    Start([Node Created])
    CheckExists{Job Exists?}
    HasAnnotation{Has created-once<br/>annotation?}
    ReplaceJob[Overwrite Job<br/>Update with resourceVersion<br/>no ownership check]
    CreateJob[Create Job<br/>+ Add annotation<br/>+ ownerReference]
    SkipCreate[Skip Creation<br/>Job Already Completed]
    RunJob[Job Executes Once]
    TemplateChange[Template Updated]
    SkipUpdate[Skip Update<br/>CreationPolicy=Once<br/>Job keeps running]
    ManualDelete[User Manually<br/>Deletes Job]
    RecreateJob[Recreate Job<br/>on Next Reconcile<br/>Job runs again]
    NodeDelete[Node Deleted]
    AutoDelete[Kubernetes GC<br/>Deletes Job<br/>via ownerReference]
    Cleanup[Cleanup Complete]

    Start --> CheckExists
    CheckExists -->|No| CreateJob
    CheckExists -->|Yes| HasAnnotation

    HasAnnotation -->|Yes| SkipCreate
    HasAnnotation -->|No| ReplaceJob

    CreateJob --> RunJob
    ReplaceJob --> RunJob
    SkipCreate --> TemplateChange

    RunJob --> TemplateChange
    TemplateChange --> SkipUpdate
    SkipUpdate --> ManualDelete
    ManualDelete --> RecreateJob
    RecreateJob --> NodeDelete

    SkipUpdate --> NodeDelete
    NodeDelete --> AutoDelete
    AutoDelete --> Cleanup

    class SkipCreate,SkipUpdate skip
    class Cleanup ok
    class AutoDelete k8s
    class ReplaceJob key
```

### Rationale [#rationale-1]

- **`Once`**: a template change does not re-run the Job.
- **`Delete`**: the Job's history is not needed after the node is deleted.
- **`Force`**: has no effect in this combination. Force applies only to Server-Side Apply (`patchStrategy: apply`); with `replace`, Lynq writes the Job with a plain Update.
- **`replace`**: the live Job matches the template spec exactly.

### Key Behaviors [#key-behaviors-1]

- Runs once while the Job exists.
- Deleted by the Kubernetes garbage collector when the LynqNode is deleted (ownerReference).
- Re-created if someone deletes it, and the re-created Job runs again. The `created-once` annotation is on the Job, so it is deleted with it.

---

## Example 3: Application Deployment [#example-3-application-deployment]

**Use case:** the main application, which follows every template change and is deleted with the node.

### Configuration [#configuration-2]

```yaml
deployments:
  - id: app
    creationPolicy: WhenNeeded  # Keep updated
    deletionPolicy: Delete      # Clean up on deletion
    conflictPolicy: Stuck       # Safe default
    patchStrategy: apply        # Kubernetes best practice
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
              image: "nginx:latest"
```

### Lifecycle Flow [#lifecycle-flow-2]

```mermaid
flowchart TD
    Start([Node Created])
    CheckExists{Deployment<br/>Exists?}
    CheckConflict{Owned by another<br/>controller?}
    MarkDegraded[Mark Node Degraded<br/>Stop Reconciliation<br/>Emit ResourceConflict]
    CreateDeploy[Create Deployment<br/>SSA with fieldManager<br/>+ ownerReference]
    DeployRunning[Deployment Running]
    TemplateChange[Template Updated<br/>DB Data Changed]
    ApplyUpdate[Apply Changes<br/>SSA updates only<br/>managed fields]
    DriftDetect[Manual Change<br/>Detected]
    AutoCorrect[Auto-Correct Drift<br/>Revert to desired state]
    NodeDelete[Node Deleted]
    AutoDelete[Kubernetes GC<br/>Deletes Deployment<br/>+ Pods + ReplicaSets]
    Cleanup[Complete Cleanup]

    Start --> CheckExists
    CheckExists -->|No| CreateDeploy
    CheckExists -->|Yes| CheckConflict

    CheckConflict -->|Yes| MarkDegraded
    CheckConflict -->|No| DeployRunning

    CreateDeploy --> DeployRunning
    DeployRunning --> TemplateChange
    TemplateChange --> ApplyUpdate
    ApplyUpdate --> DeployRunning

    DeployRunning --> DriftDetect
    DriftDetect --> AutoCorrect
    AutoCorrect --> DeployRunning

    DeployRunning --> NodeDelete
    NodeDelete --> AutoDelete
    AutoDelete --> Cleanup

    class MarkDegraded,DriftDetect fail
    class DeployRunning,Cleanup ok
    class AutoCorrect key
    class AutoDelete k8s
```

### Rationale [#rationale-2]

- **`WhenNeeded`**: the Deployment follows the template and the row data.
- **`Delete`**: the garbage collector deletes it through its ownerReference.
- **`Stuck`**: a conflict stops the apply so that someone looks at it, instead of overriding the other manager.
- **`apply`**: Server-Side Apply leaves fields that the template does not set to their other managers.

### Key Behaviors [#key-behaviors-2]

- Re-applied whenever the template or the row changes.
- Manual drift is reverted on the next apply, on fields that no other field manager owns. A field another manager owns is a conflict under `Stuck`.
- Fields the template does not set stay with other controllers.
- Deleted, with its ReplicaSets and Pods, when the LynqNode is deleted.
- Stops on a conflict.

---

## Example 4: Shared Infrastructure [#example-4-shared-infrastructure]

**Use case:** configuration that follows the template but stays after the node is deleted, for debugging or because other resources reference it.

### Configuration [#configuration-3]

```yaml
configMaps:
  - id: shared-config
    creationPolicy: WhenNeeded  # Maintain config
    deletionPolicy: Retain      # Keep config for investigation
    conflictPolicy: Force       # Operator manages configs
    patchStrategy: apply        # SSA
    nameTemplate: "{{ .uid }}-shared-config"
    spec:
      apiVersion: v1
      kind: ConfigMap
      data:
        config.json: |
          {
            "tenantId": "{{ .uid }}",
            "environment": "production",
            "version": "1.0"
          }
```

### Lifecycle Flow [#lifecycle-flow-3]

```mermaid
flowchart TD
    Start([Node Created])
    CheckExists{ConfigMap<br/>Exists?}
    CheckConflict{Owned by another<br/>controller?}
    ForceTake[Force Take Ownership<br/>SSA with force=true<br/>+ Label tracking only<br/>NO ownerReference]
    CreateCM[Create ConfigMap<br/>SSA apply<br/>+ Label tracking only<br/>NO ownerReference]
    CMActive[ConfigMap Active]
    TemplateChange[Template Updated<br/>DB Data Changed]
    ApplyUpdate[Apply Changes<br/>SSA updates config data<br/>Force if conflict]
    OtherPodRef[Other Pods/Services<br/>Reference ConfigMap]
    NodeDelete[Node Deleted]
    RemoveLabels[Remove Tracking Labels<br/>Add Orphan Labels<br/>+ Timestamp + Reason]
    CMRetained[ConfigMap Retained<br/>Available for Investigation<br/>or Shared Use]

    Start --> CheckExists
    CheckExists -->|No| CreateCM
    CheckExists -->|Yes| CheckConflict

    CheckConflict -->|Yes| ForceTake
    CheckConflict -->|No| CMActive

    CreateCM --> CMActive
    ForceTake --> CMActive

    CMActive --> TemplateChange
    TemplateChange --> ApplyUpdate
    ApplyUpdate --> CMActive

    CMActive --> OtherPodRef
    OtherPodRef --> CMActive

    CMActive --> NodeDelete
    NodeDelete --> RemoveLabels
    RemoveLabels --> CMRetained

    class CMActive,CMRetained ok
    class ForceTake key
    class OtherPodRef ext
```

### Rationale [#rationale-3]

- **`WhenNeeded`**: the ConfigMap data follows the template and the row.
- **`Retain`**: other resources may reference it, or you may need it for debugging. It is created without an ownerReference, so it is not deleted with the node.
- **`Force`**: Lynq takes ownership of conflicting fields.
- **`apply`**: Server-Side Apply, which `Force` needs.

### Key Behaviors [#key-behaviors-3]

- Re-applied whenever the template or the row changes.
- Takes ownership of conflicting fields.
- Stays when the LynqNode is deleted. Lynq tracks it by label.
- Resources outside the node can reference it.

### Delete and Recreate with WhenNeeded [#delete-and-recreate-with-whenneeded]

Unlike the `Once` PVC in Example 1, a `WhenNeeded` resource is re-adopted when the LynqNode is recreated. The next apply removes its orphan markers:

```mermaid
sequenceDiagram
    participant User
    participant Node as LynqNode CR
    participant Operator
    participant ConfigMap as ConfigMap<br/>(acme-shared-config)

    Note over Node,ConfigMap: Phase 1: Active Updates
    User->>Node: Create Node (uid: acme)
    Node->>Operator: Reconcile
    Operator->>ConfigMap: Create ConfigMap<br/>Labels: lynqnode=acme-web<br/>NO ownerReference
    Note over ConfigMap: Active & Managed<br/>Syncs with template

    User->>Node: Update Template<br/>(change config data)
    Node->>Operator: Reconcile
    Operator->>ConfigMap: Apply Updates<br/>Force if conflict
    Note over ConfigMap: Updated with new data

    Note over Node,ConfigMap: Phase 2: Deletion & Retention
    User->>Node: Delete Node
    Node->>Operator: Finalizer runs
    Operator->>ConfigMap: Remove tracking labels<br/>Add orphan labels
    Note over ConfigMap: Orphaned but exists<br/>Last data preserved

    Note over Node,ConfigMap: Phase 3: Re-adoption & Resume Updates
    User->>Node: Create Node (uid: acme)
    Node->>Operator: Reconcile
    Operator->>ConfigMap: Check exists & orphan?
    ConfigMap-->>Operator: Yes, found orphan
    Operator->>ConfigMap: Re-adopt + Apply Updates
    Note over ConfigMap: Active & Managed again<br/>Updates resume

    User->>Node: Update Template<br/>(more changes)
    Node->>Operator: Reconcile
    Operator->>ConfigMap: Apply Updates
    Note over ConfigMap: Syncs continuously
```

How Example 4 differs from Example 1:

| Aspect | Example 1 (PVC)<br />Once + Retain | Example 4 (ConfigMap)<br />WhenNeeded + Retain |
|--------|-----------------------------------|-----------------------------------------------|
| **Updates** | Never after creation | On every template or row change |
| **Retention** | Yes, orphaned on delete | Yes, orphaned on delete |
| **Re-adoption** | No, skipped because of `created-once` | Yes, on the next apply after recreation |
| **Force ownership** | No (`Stuck`) | Yes (`Force`) |

---

## Policy Combinations Summary [#policy-combinations-summary]

| Aspect | PVC (Stateful) | Init Job | App Deployment | Shared Config |
|--------|----------------|----------|----------------|---------------|
| **CreationPolicy** | `Once` | `Once` | `WhenNeeded` | `WhenNeeded` |
| **DeletionPolicy** | `Retain` | `Delete` | `Delete` | `Retain` |
| **ConflictPolicy** | `Stuck` | `Force` | `Stuck` | `Force` |
| **PatchStrategy** | `apply` | `replace` | `apply` | `apply` |
| **ownerReference** | No | Yes | Yes | No |
| **Updates** | Never | Never | On every change | On every change |
| **Survives deletion** | Yes | No | No | Yes |
| **Cleanup** | Manual | Garbage collector | Garbage collector | Manual |
| **Drift correction** | No (`Once`) | No (`Once`) | Yes | Yes |
| **On conflict** | Stops | No effect with `replace` | Stops | Takes ownership |

## Decision Tree [#decision-tree]

Pick a combination by answering these questions:

```mermaid
flowchart TD
    Start([Choose Policy Combination])
    Q1{Resource holds<br/>persistent data?}
    Q2{Runs only once?}
    Q3{Should survive<br/>node deletion?}

    Result1[Example 1: PVC<br/>Once + Retain + Stuck]
    Result2[Example 2: Init Job<br/>Once + Delete + replace]
    Result3[Example 3: App Deployment<br/>WhenNeeded + Delete + Stuck]
    Result4[Example 4: Shared Config<br/>WhenNeeded + Retain + Force]

    Start --> Q1
    Q1 -->|Yes| Result1
    Q1 -->|No| Q2
    Q2 -->|Yes| Result2
    Q2 -->|No| Q3
    Q3 -->|Yes| Result4
    Q3 -->|No| Result3

    class Result1,Result2,Result3,Result4 ok
```

## See Also [#see-also]

- [Policies](/docs/concepts/policies): what each policy does
- [Field-Level Ignore](/docs/guides/field-ignore): ignore single fields
- [Dependencies](/docs/concepts/dependencies): resource ordering
- [Troubleshooting](/docs/operate/troubleshooting): common policy issues