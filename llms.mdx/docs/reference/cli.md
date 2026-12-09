# lynq render (CLI) (/docs/reference/cli)

`lynq render` prints what Lynq would create for each active row: the objects, in apply order, after every template is filled in. It needs no cluster and no database, and it runs the same rendering code as the controllers (`internal/render`), so its output and its errors are what a LynqNode would get.

Use it to check a LynqForm before applying it, in CI, or to see what a new column does. For the same thing in a browser, use the [Playground](/playground).

## Install [#install]

`lynq render` ships with Lynq 1.2.0 and later. Install it with Go:

```bash
go install github.com/k8s-lynq/lynq/cmd/lynq@latest
```

## Example [#example]

From `examples/customer-web` in the repository, with the table as a CSV file:

<CliExample part="csv" />

<CliExample part="output" />

`beta` is inactive, so it gets nothing. Each object is commented with its LynqNode and resource ID.

## Rows [#rows]

`--rows` takes a CSV file with a header row, or a JSON array of objects. Keys are **column names**, as in the database: the LynqHub's `valueMappings` and `extraValueMappings` map them to template variables, exactly as they do when reading the datasource.

| In the file | Read as |
|---|---|
| CSV cell | the string as written |
| JSON `true` / `false` | `"1"` / `"0"` |
| JSON number | Go's default form: `123456` and `1.5` as written, `1000000` and larger as `1e+06`. Quote a large number to keep its digits |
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
- **Lifecycle hooks.** `spec.hooks` Jobs are not rendered; a template error in a hook (including `.hook.*` or `.deleteReason`) only shows when the hook runs, as a `HookFailed` event on the LynqNode.
- **Admission.** The LynqForm is not run through the validating webhook, so a form the webhook would reject can still render here. Cycles and unknown `dependIds` are reported, because rendering builds the dependency graph.

## Exit status [#exit-status]

With `-o yaml` (the default): `0` when every object rendered, `1` when a resource failed to render or would be skipped because a dependency failed (`skipOnDependencyFailure`, default true). Each of those is printed as a `#` comment in place of the object.

With `-o json`: `0` whenever the result was printed. Errors are fields of the result, so check them yourself in CI.

Either way, `1` when an input cannot be read (the error goes to stderr as `lynq render: …`), and `2` without the `render` subcommand.