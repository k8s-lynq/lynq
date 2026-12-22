# Quick Start Complete

You have finished the Lynq Operator Quick Start.

## What You Accomplished

- Installed the Lynq Operator
- Set up a MySQL database with sample tenant rows
- Created a LynqHub that reads the table
- Defined a LynqForm with a ConfigMap, Deployment and Service per row
- Changed rows and watched the cluster follow on the next sync:
  - Inserted a row: its resources were created
  - Deactivated a row: its resources were deleted
  - Activated an inactive row: its resources were created

## Recap

### Architecture

```
Database (MySQL)
     │
     ▼
LynqHub (syncs every 30s)
     │
     ├──► LynqNode (acme-corp)
     │         │
     │         └──► ConfigMap, Deployment, Service
     │
     ├──► LynqNode (delta-co)
     │         │
     │         └──► ConfigMap, Deployment, Service
     │
     └──► LynqNode (gamma-ltd)
               │
               └──► ConfigMap, Deployment, Service
```

### Core Concepts

| Component | Purpose |
|-----------|---------|
| **LynqHub** | Connects to database, syncs rows, creates LynqNodes |
| **LynqForm** | Defines resource templates using Go templating |
| **LynqNode** | Represents one active row, manages its resources |

### Template Variables

Use database columns as template variables:
- `.uid`: unique identifier (required)
- `.activate`: activation flag (required)
- Any other column, mapped through `extraValueMappings`

## Next Steps

**Learn more**:
- [Full Documentation](https://lynq.sh/)
- [Architecture Guide](https://lynq.sh/docs/concepts/how-it-works)
- [Datasource Configuration](https://lynq.sh/docs/guides/datasource): connect PostgreSQL or SQLite instead of MySQL
- [Template Reference](https://lynq.sh/docs/guides/templates)
- [Policy Configuration](https://lynq.sh/docs/concepts/policies)

**More features**:
- [Resource Dependencies](https://lynq.sh/docs/concepts/dependencies)
- [Advanced Use Cases](https://lynq.sh/examples)
- [Monitoring & Metrics](https://lynq.sh/docs/operate/monitoring)

**Get involved**:
- [GitHub Repository](https://github.com/k8s-lynq/lynq)
- [Report Issues](https://github.com/k8s-lynq/lynq/issues)
- [Contribute](https://github.com/k8s-lynq/lynq/blob/main/CONTRIBUTING.md)

---

Thank you for trying Lynq.
