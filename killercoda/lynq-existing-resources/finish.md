# Scenario Complete

You have finished the Lynq "Adopt Existing Resources" scenario.

## What You Accomplished

- Created three ConfigMaps that stood in for existing resources
- Set up a MySQL table as the one place their values are set
- Installed the Lynq Operator
- Used `conflictPolicy: Force` to adopt the ConfigMaps in place, without deleting them
- Changed rows and watched the cluster follow:
  - A changed value: the ConfigMap was updated on the next sync
  - A new row: a new ConfigMap was created
  - A deactivated row: its ConfigMap was deleted
  - A manual edit: reverted on the periodic re-apply (at most 10 minutes), for fields in the template

## Recap

### The Force Policy

```yaml
configMaps:
  - id: config
    nameTemplate: "{{ .uid }}-config"
    conflictPolicy: Force    # adopt the existing ConfigMap
```

With `Force`, Lynq:
1. Adopts an existing resource without deleting it
2. Takes ownership of the template's fields with Server-Side Apply (SSA)
3. Sets those fields to the values from the database
4. Re-applies them on later reconciles, which reverts manual edits to those fields

### Before vs After

| Aspect | Before Lynq | After Lynq |
|--------|-------------|------------|
| Source of Truth | Each ConfigMap | Database |
| Updates | Manual kubectl | Database UPDATE |
| Consistency | Risk of drift | Enforced by operator |
| Audit Trail | None | Database logs |
| New Apps | Manual creation | Automatic from DB |
| Decommission | Manual cleanup | Automatic on deactivate |

### Architecture

```
┌─────────────────────────────────────────────────────────┐
│           Lynq: Database-Driven GitOps                   │
├─────────────────────────────────────────────────────────┤
│                                                          │
│  Database (SSOT)          Lynq Operator                  │
│  ┌──────────────┐         ┌────────────────┐            │
│  │ app_configs  │────────►│   LynqHub      │            │
│  │   table      │  sync   │  (every 30s)   │            │
│  └──────────────┘         └───────┬────────┘            │
│                                   │                      │
│                    ┌──────────────┼──────────────┐      │
│                    ▼              ▼              ▼      │
│              ┌─────────┐   ┌─────────┐   ┌─────────┐   │
│              │LynqNode │   │LynqNode │   │LynqNode │   │
│              │app-alpha│   │app-beta │   │app-delta│   │
│              └────┬────┘   └────┬────┘   └────┬────┘   │
│                   │             │             │         │
│              ┌────▼────┐  ┌────▼────┐  ┌────▼────┐    │
│              │ConfigMap│  │ConfigMap│  │ConfigMap│    │
│              │(adopted)│  │(adopted)│  │ (new)   │    │
│              └─────────┘  └─────────┘  └─────────┘    │
│                                                          │
└─────────────────────────────────────────────────────────┘
```

## Use Cases for Force Policy

1. **Legacy migration**: adopt resources that were created by hand
2. **Tool migration**: move resources from Helm or Kustomize to a table
3. **Configuration in one place**: replace ConfigMaps that are edited one by one
4. **Several clusters**: point a Lynq in each cluster at the same database
5. **Disaster recovery**: recreate resources from a database backup

## Important Considerations

**Before you use `Force`**:
- The `nameTemplate` must render to the existing resource's exact name
- Database values overwrite the existing values of the template's fields
- Back up the existing resources before adoption
- Try it in a non-production environment first

## Next Steps

**Learn more**:
- [Full Documentation](https://lynq.sh/)
- [Policy Reference](https://lynq.sh/docs/concepts/policies)
- [Datasource Configuration](https://lynq.sh/docs/guides/datasource): connect PostgreSQL or SQLite instead of MySQL
- [Template Functions](https://lynq.sh/docs/guides/templates)
- [Advanced Use Cases](https://lynq.sh/examples)

**More features**:
- [Resource Dependencies](https://lynq.sh/docs/concepts/dependencies)
- [Deletion Policies](https://lynq.sh/docs/concepts/policies#deletionpolicy)
- [Monitoring & Alerts](https://lynq.sh/docs/operate/monitoring)

**Get involved**:
- [GitHub Repository](https://github.com/k8s-lynq/lynq)
- [Report Issues](https://github.com/k8s-lynq/lynq/issues)
- [Contribute](https://github.com/k8s-lynq/lynq/blob/main/CONTRIBUTING.md)

---

Thank you for trying Lynq.
