# Lynq Operator: Database-Driven Kubernetes Automation

In this scenario you install Lynq on a one-node cluster, point it at a MySQL table, and watch it create and remove Kubernetes resources as rows change.

## What is Lynq?

Lynq is a Kubernetes operator that reads rows from a datasource (MySQL, PostgreSQL or SQLite; this scenario uses MySQL) and creates a set of Kubernetes resources for each active row. When a row changes, it updates the resources; when a row is deactivated or deleted, it removes them.

```
Database Row ──► Lynq Operator ──► Kubernetes Resources
   (MySQL)                         (Deployments, Services, etc.)
```

## What You'll Learn

You will:

1. Install the Lynq Operator on a Kubernetes cluster
2. Set up a MySQL database with sample tenant rows
3. Create a LynqHub that reads the table
4. Define a LynqForm that says what to create for each row
5. Insert, deactivate and reactivate rows, and watch the resources follow

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                    Lynq Architecture                     │
├─────────────────────────────────────────────────────────┤
│                                                          │
│  ┌──────────┐    ┌──────────┐    ┌─────────────────┐   │
│  │  MySQL   │───►│ LynqHub  │───►│   LynqNode CRs  │   │
│  │ Database │    │(Sync DB) │    │  (Per active    │   │
│  └──────────┘    └──────────┘    │   row)          │   │
│                                   └────────┬────────┘   │
│                                            │            │
│  ┌──────────┐                              ▼            │
│  │ LynqForm │──────────────────►  K8s Resources        │
│  │(Template)│                    (Deployments,         │
│  └──────────┘                     Services, etc.)      │
│                                                          │
└─────────────────────────────────────────────────────────┘
```

## Use Cases

- **Multi-tenant SaaS**: a set of resources per customer
- **Development environments**: dev or staging environments listed in a table
- **Feature flags**: resources that exist only while a column is set
- **Blue-green deployments**: a column that picks which Deployment receives traffic

Click **Start** to begin.
