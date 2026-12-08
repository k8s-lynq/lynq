# Lynq: Adopting Existing Kubernetes Resources

In this scenario Lynq takes over ConfigMaps that already exist in the cluster and keeps them in line with a MySQL table.

## The Challenge

You have Kubernetes resources (ConfigMaps, Deployments and others) that were created by hand or by another tool. You want their values to come from a database table, and you want them updated when the table changes, without deleting and recreating them.

The `Force` conflict policy lets Lynq take over resources that already exist.

## What You'll Learn

You will:

1. Create three ConfigMaps that stand in for existing resources
2. Set up a MySQL database with configuration rows
3. Install the Lynq Operator
4. Use `conflictPolicy: Force` to adopt the ConfigMaps
5. Change rows and watch the ConfigMaps follow on the next sync

## Architecture: Before and After

### Before Lynq

```
┌─────────────────────────────────────────────────────────┐
│              Manual Resource Management                  │
├─────────────────────────────────────────────────────────┤
│                                                          │
│  Manual kubectl apply                                    │
│        │                                                 │
│        ▼                                                 │
│  ┌──────────────────┐                                   │
│  │  app-a-config    │  (manually maintained)            │
│  │  app-b-config    │  (out of sync risk)               │
│  │  app-c-config    │  (no audit trail)                 │
│  └──────────────────┘                                   │
│                                                          │
└─────────────────────────────────────────────────────────┘
```

### After Lynq

```
┌─────────────────────────────────────────────────────────┐
│              Database-Driven Management                  │
├─────────────────────────────────────────────────────────┤
│                                                          │
│  ┌──────────┐    ┌──────────┐    ┌─────────────────┐   │
│  │  MySQL   │───►│ LynqHub  │───►│   LynqNode CRs  │   │
│  │ Database │    │(Sync 30s)│    │  (Per app)      │   │
│  │  (SSOT)  │    └──────────┘    └────────┬────────┘   │
│  └──────────┘                              │            │
│                                            ▼            │
│  ┌──────────┐                    ┌─────────────────┐   │
│  │ LynqForm │──────Force───────►│  app-a-config   │   │
│  │(Template)│    (adopt)         │  app-b-config   │   │
│  └──────────┘                    │  app-c-config   │   │
│                                   └─────────────────┘   │
│                                                          │
└─────────────────────────────────────────────────────────┘
```

## Key Feature: ConflictPolicy

| Policy | Behavior |
|--------|----------|
| `Stuck` (default) | Fail if the resource exists with a different owner |
| `Force` | Take ownership of the existing resource with Server-Side Apply |

With `Force`, Lynq updates an existing resource in place instead of deleting and recreating it.

Click **Start** to begin.
