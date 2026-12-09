# LynqNode condition reasons (/docs/reference/conditions)

A LynqNode reports trouble on two conditions. `Degraded=True` means something needs you: a
resource failed or conflicts, the node's template could not be used, or a lifecycle hook failed.
`Ready=False` without `Degraded` means resources are still on their way or a lifecycle hook is
running, and usually needs nothing.

Read a node's conditions with:

```bash
kubectl get lynqnode <name> -o jsonpath='{range .status.conditions[*]}{.type}={.status} {.reason}{"\n"}{end}'
```

The events on the node name the resource behind a failure: `kubectl describe lynqnode <name>`.

## Reasons [#reasons]

<ConditionsTable />

## Events behind a failure [#events-behind-a-failure]

A failed resource always has a Warning event on its LynqNode that names it. The ones you will
see most:

| Event | Means |
|---|---|
| `TemplateRenderError` | The resource's template did not render, for example a variable the hub does not map |
| `ApplyFailed` | The API server rejected the object |
| `ReadinessTimeout` | The object was applied but did not become Ready within `timeoutSeconds` |
| `ResourceConflict` | The object exists and another field manager owns fields Lynq sets |
| `DependencySkipped` | Not applied because a resource in its `dependIds` failed |

Every event Lynq records is listed in [Monitoring](/docs/operate/monitoring#events).

## Alerts [#alerts]

`lynqnode_degraded_status` is 1 for the node's current reason, and the `LynqNodeDegraded` alert
fires on it. Each alert has a runbook in [Alert runbooks](/docs/operate/runbooks).