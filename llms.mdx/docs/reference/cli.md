# lynq render (CLI) (/docs/reference/cli)

`lynq render` prints what Lynq would create for each active row: the objects, in apply order, after every template is filled in. It needs no cluster and no database, and it runs the same rendering code as the controllers (`internal/render`), so its output and its errors are what a LynqNode would get.

Use it to check a LynqForm before applying it, in CI, or to see what a new column does. For the same thing in a browser, use the [Playground](/playground).

## Install [#install]

`lynq render` ships with the next release. Until then, install it from the main branch (needs Go):

```bash
go install github.com/k8s-lynq/lynq/cmd/lynq@main
```

## Example [#example]

From `examples/customer-web` in the repository, with the table as a CSV file:

<CliExample part="csv" />

<CliExample part="output" />

`beta` is inactive, so it gets nothing. Each object is commented with its LynqNode and resource ID.

## Rows [#rows]

`--rows` takes a CSV file with a header row, or a JSON array of objects. Keys are **column names**, as in the database: the LynqHub's `valueMappings` and `extraValueMappings` map them to template variables, exactly as they do against MySQL.

| In the file | Read as |
|---|---|
| CSV cell | the string as written |
| JSON `true` / `false` | `"1"` / `"0"`, as MySQL returns a `BOOLEAN` |
| JSON number | its decimal form |
| JSON `null` | `""` |

A row is active when its `activate` column is `1`, `true`, `TRUE`, `True`, `yes`, `YES` or `Yes` — the same rule the LynqHub applies.

## Flags [#flags]

| Flag | Meaning |
|---|---|
| `--hub` | LynqHub manifest (required) |
| `-f` | LynqForm manifest; repeat for several forms (required) |
| `--rows` | rows file, `.csv` or `.json` (required) |
| `--namespace` | namespace of the LynqHub when its manifest sets none (default `default`). LynqNodes, and resources without `targetNamespace`, go here |
| `-o` | `yaml` (default): the objects. `json`: the full result, including dependency levels, inactive rows and errors |

## What it does not show [#what-it-does-not-show]

- **Apply-time metadata.** On apply Lynq adds an ownerReference (or tracking labels for cross-namespace resources and Namespaces) and its own annotations such as `lynq.sh/applied-hash`. `lynq render` shows the object before that.
- **Cluster state.** Readiness, conflicts with existing objects, and policy behavior (`creationPolicy`, `conflictPolicy`) need a cluster.
- **Admission.** The LynqForm is not run through the validating webhook, so a form the webhook would reject can still render here. Cycles and unknown `dependIds` are reported, because rendering builds the dependency graph.

## Exit status [#exit-status]

`0` when every object rendered. `1` when an input cannot be read, a resource failed to render, or a resource would be skipped because a dependency failed (`skipOnDependencyFailure`, default true). Each of these is printed as a `#` comment in place of the object.