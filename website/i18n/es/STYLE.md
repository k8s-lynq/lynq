# Spanish (es) style

International Spanish for developers: it must sound normal in Mexico City, Bogotá, Buenos Aires and
Madrid. This file wins over a translator's preference.

## Who we sound like
- **GitHub Docs and Vercel in Spanish**, minus their literal sentences: `tú`, short verbs, English for tool names.
- **Platzi / midudev** for how developers really mix English terms into Spanish, without the slang.
- **Stripe in Spanish** for calm, exact sentences.

Test: would you say this sentence to a colleague at a whiteboard? If not, rewrite it.

## Register
- **`tú`**, never `usted`, `vosotros` or `vos`. Instructions: imperative (`Añade una fila`). Do not say `tú` aloud.
- What Lynq does: active voice, present tense, Lynq or the part as the subject (`El LynqHub lee la tabla`).
- What happens without an agent: `se` (`se aplica`, `se elimina`). Never `es creado por`.
- Drop `su`/`tu` when the owner is obvious. Use `tu` only for what really is the reader's (`tu base de datos`).
- No exclamation marks, no `simplemente`, `fácilmente`, `potente`, `robusto`.
- Regional words: prefer the neutral one. `archivo` not `fichero`; `equipo` or `máquina` not `ordenador`/`computadora`;
  `clic`; `añadir` (both sides understand it), never mixed with `agregar` except for aggregating metrics. No `coger`.

## Headings and buttons
- Sentence case: `Cómo funciona`, `Políticas de ciclo de vida`. No final period.
- Concept pages: noun (`Dependencias`). Task pages: infinitive (`Configurar una fuente de datos`) or noun.
  Steps in a walkthrough: imperative (`Crea un sandbox`). Questions open with `¿`.
- Buttons and menu actions: infinitive (`Copiar`, `Abrir el Playground`). State: participle (`Copiado`).
- Arrows stay where they are: `Ver todo →`, `← Todos los artículos`.

## Code that limits a sentence
- `Generated from`-style strings end just before a file name: end in a preposition or a verb.
- CRD field and metric descriptions show as plain text: no backticks or bold unless the English has them.
  Describe the field (`Puerto del servidor MySQL.`), never `X define…`.

## Punctuation, numbers
- `¿…?` and `¡…!` always open. Quotes in prose: "…", and only when needed. Code in backticks, not quotes.
- Colon is followed by lower case. No comma before `y`/`o` in a list (no Oxford comma).
- No em-dash asides. English dashes and stacked colons become a comma, a period or parentheses.
- Space before units in prose (`30 s`), none in values the user types (`30s`). `%` after a space in prose (`50 %`).
- Decimal point stays as in the product (`0.5`). No separator in four digits; `10 000` with a thin space above that.
- Acronyms take no plural `s`: `las CRD`, `los HPA`, `los ID`. Kinds do: `los Pods`, `los LynqNodes`.
- `etc.` only in parentheses. Not `y/o`: use `o`.

## Stays in English

Lynq, LynqHub, LynqForm, LynqNode, Hub, Form, Node (short names), Playground, Dashboard (the product),
Kubernetes kinds (Deployment, Pod, Service, Job, Namespace as a kind), field, condition and event names,
Ready and Degraded as states, verdicts printed by the code, and: pod, commit, push, pull request, webhook,
rollout, hook, namespace, runbook, stack, flag, log, finalizer, owner reference, field manager,
Server-Side Apply, chart, release (of Helm), workflow names, plugin, token, pool, script, backend.

Gender: **el** LynqNode, Deployment, Pod, Job, Service, Secret, ConfigMap, hook, rollout, webhook,
namespace, log, chart, stack, commit · **la** CRD, CA (autoridad de certificación), CLI, CI, API, URL, NetworkPolicy, ServiceAccount, release.

## Terms

| English | Use | Never |
|---|---|---|
| row / active row | fila / fila activa | registro, renglón, línea |
| stack | stack (m.) | pila |
| template | plantilla | template, blueprint as "plano" |
| resource | recurso | |
| sync (n./v.) | sincronización / sincronizar | sync, sincro |
| reconcile | reconciliar, reconciliación | conciliar |
| apply / re-apply | aplicar / reaplicar; "aplicación" only if it cannot read as *app* | |
| rollout | rollout (m.); verb: desplegar (poco a poco) | despliegue alone (reads as Deployment) |
| drift | desviación, cambio externo; "corregir desviaciones" | deriva |
| label (metadata.labels) | etiqueta / etiquetas (f.) | label in prose |
| spec (the field) | el spec (m.) | la spec |
| smoke test | un smoke test (m.) | prueba de humo |
| orphan | recurso huérfano | |
| retain | conservar | retener |
| owner | propietario | dueño |
| field manager | field manager | gestor de campo |
| conflict | conflicto; "en conflicto" | conflictuado |
| datasource | fuente de datos | origen de datos, datasource |
| poll | consultar periódicamente | encuestar, sondear, "hacer polling" |
| customer / tenant | cliente / tenant (m., only as a use case) | inquilino |
| LynqNode | LynqNode, then "nodo" if clear; always LynqNode in a title, `seoTitle` or `description`, except in the list "Hub, Form y Node" | "nodo" in a search result (reads as a machine) |
| database | base de datos, in full in a title, `seoTitle` or `description` | "base" alone |
| the Playground runs a SQLite table | el Playground lleva una tabla SQLite al navegador | ejecutar una tabla |
| Kubernetes node | nodo del clúster | "nodo" alone |
| lifecycle hook | hook de ciclo de vida; apply hooks: "hooks `preApply` y `postApply`" | gancho, hooks de aplicación |
| policy | política | póliza, directiva |
| dependency / dependents | dependencia / los recursos que dependen de él | dependientes |
| readiness | si está listo; "comprobaciones de readiness" for the mechanism | preparación, disponibilidad |
| ready | Ready (state); listo (prose) | preparado |
| degraded | Degraded (state) | degradado |
| failed | fallido, con errores | fallado |
| finalizer | finalizer | finalizador |
| garbage collection | recolección de basura | |
| snapshot / capture | captura | instantánea |
| alert, fires / metric | alerta, se dispara / métrica | alarma |
| dashboard | dashboard (m.) | tablero, panel (that is one Grafana panel) |
| cluster | clúster, clústeres | cluster |
| operator / controller | operador / controlador | controladora |
| upgrade, update | actualizar, actualización | upgradear, migrar |
| sign up | registrarse, darse de alta | suscribirse |
| workspace | espacio de trabajo | workspace |
| workload | carga de trabajo | carga alone (reads as *load*) |
| throttle / limit | limitar; maxSkew slot: cupo | estrangular, ranura, slot |
| clean up | limpiar, limpieza | higienizar |
| deprecated | obsoleto | deprecado |
| default | predeterminado, de forma predeterminada | por defecto (avoid), default |
| timeout | tiempo de espera, tiempo máximo; "se agota el tiempo" | timeout in prose |

## Translationese: before → after

| Sounds translated | Say |
|---|---|
| Un LynqNode es creado por el LynqHub para cada fila. | El LynqHub crea un LynqNode por cada fila. |
| Lynq provee a cada fila activa en su base de datos con su propio stack. | Lynq le da a cada fila activa de tu base de datos su propio stack. |
| ¿Nuevo cliente? Solo agregue una fila. | ¿Cliente nuevo? Añade una fila y listo. |
| El LynqHub lee la tabla, creando un LynqNode por fila. | El LynqHub lee la tabla y crea un LynqNode por fila. |
| Lynq soporta MySQL, PostgreSQL y SQLite. | Lynq lee MySQL, PostgreSQL y SQLite. |
| En orden a prevenir que todos los nodos se actualicen simultáneamente… | Para que no se actualicen todos a la vez… |
| La eliminación de una fila resulta en la limpieza de sus recursos. | Cuando borras una fila, Lynq limpia sus recursos. |
| Determina si omitir la creación de este recurso cuando una dependencia falla. | Indica si se omite este recurso cuando falla una dependencia. |
| Representa las últimas observaciones disponibles del estado del nodo. | Últimas condiciones observadas del LynqNode. |
| Lynq no es la herramienta correcta para todo. | Lynq no sirve para todo. |
| Ningún paso de aprobación por cambio. | No pide aprobación. |
| El recurso falló debido a que su plantilla no renderizó. | El recurso falló porque su plantilla no se pudo renderizar. |
| Nada es aplicado hasta que ellos tienen éxito. | No se aplica nada hasta que terminan bien. |

Other traps: `debe ser` chains for what simply happens (present tense); `una vez que` for every "once" (use
`cuando`); `basado en` (`según`); `mientras que` for "while" in time (`mientras`); `asegurarse de que` as filler;
`consistente` for *coherente*; `eventualmente` for *al final* (it means "perhaps"); `actualmente` for *en realidad*;
`aplicar` for *corresponder*; adjective chains (`cambios externos de campos gestionados`); capital letters after a
colon or in headings.
