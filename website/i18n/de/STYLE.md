# German (de)

## Who we sound like

A senior platform engineer explaining Lynq to a colleague: friendly, precise, no decoration.
References for tone: heise Developer (iX) tutorials for how German mixes with English terms, the
DeepL and Hetzner developer docs for short, calm sentences. Not an authority's letter, not a pitch.

## Form of address

- **du**, lowercase (`du`, `dein`). Current German developer docs, GitLab-style communities and our Playground
  use it; "Sie" sounds like enterprise software. Use it only where the reader acts or owns something.
  If a sentence works without "du", leave it out.
- Steps: imperative singular ("Öffne …", "Wende die LynqForm an"). Buttons, menu items, step titles:
  infinitive ("Zeile einfügen", "Auf GitHub ansehen").
- No "bitte", no "einfach", no "wir" for the product. The subject is Lynq, the hub, the row.
- People: a customer is "Kunde" (plural "Kunden"); for developers prefer "Team", "alle im Team" or a
  compound (Entwickler-Sandbox). No `*`, `:` or `/in` forms.

## Sentences

- One idea per sentence, about 15 words, rarely over 22. Main verb early. No subordinate clause inside another.
- Active. "Lynq löscht …", not "wird von Lynq gelöscht". Passive only when nobody matters.
- Verbs, not nouns in -ung ("bevor Lynq anwendet", not "vor der Durchführung der Anwendung").
- "if" is often a verb-first clause: "Fällt die Zeile weg, …". Conditions come first.
- An English semicolon becomes a full stop.
- Present tense. In release notes: "jetzt" for the new, "bisher" for the old behavior.

## Headings, labels, buttons

- Docs headings: noun phrase or infinitive, no final period: "Drift korrigieren", "So funktioniert es".
  Not "Wie man … macht". Sentence case: only nouns are capitalized.
- Landing section and card titles: one plain phrase in the infinitive, no period, no slogan ("Template-Änderungen schrittweise ausrollen").
- A field description is a noun phrase: "Name des Secrets", never "Definiert den Namen …".
- Table headers one word where possible: Bedeutung, Meldung, Standard.

## Punctuation, numbers

- Quotes „…“ (never "…" in prose). Code, fields and values in backticks, not quotes.
- Thousands with a point from 10.000, decimal comma in prose (1,5 GB). Versions stay (v1.32).
  Space before units: 30 s, 5 min, 10 %.
- En dash with spaces ( – ) sparingly; never an em-dash. Colon + full sentence: capital letter.
- z. B. with a space; in prose rather "zum Beispiel". "&" only in product names.
- Comma before "um … zu", "ob", "dass", and between two main clauses with different subjects.

## Compounds and gender

- English + German or kind + noun: hyphenate all the way through. LynqNode-Controller, Kubernetes-Ressource,
  Image-Tag, Drift-Korrektur, Argo-CD-Application, Template-Änderung. Never "LynqNode Controller".
- Fixed English names stay open: Server-Side Apply, Field Manager, Custom Resource, Quickstart.
- der LynqHub, der LynqNode, **die LynqForm**, das Deployment, der Service, der Job, die ConfigMap, das Secret,
  der Namespace, der Pod, das Image-Tag, das Template, die CRD, das Label, die Annotation, der Hook, der Sync,
  der Reconcile, das Apply, der Rollout, der Drift, das Upgrade, der Workload, der Alert, die Policy, das Release.
- Genitive with s: des LynqNodes, des Deployments, Lynqs Engine. Plural: die LynqNodes, Policies, Controller.

## Stays in English

Everything in `code`, kinds, condition and event names, status words that are Kubernetes values (Ready,
Degraded, Progressing, Stuck, Retain): capitalized, unquoted, not inflected ("der Node ist Degraded").
Also: Pod, Rollout, Commit, Image, Cluster, Namespace, Template, Hook, Controller, Operator, Finalizer,
Garbage Collector, Runbook, Alert, Dashboard, Playground, Slot, Deadline, Timeout, Infrastructure as Data.
Product names stay open: "Lynq Dashboard", "Lynq Operator" (genitive "des Lynq Operators").

## Terms

| English | German | Never |
|---|---|---|
| row / active row | Zeile / aktive Zeile | Reihe, Datensatz (only "record") |
| stack | Stack | Stapel |
| set of resources | ein Satz Ressourcen, seine Ressourcen | Ressourcenset |
| template | Template | Vorlage, Schablone |
| blueprint | Bauplan | Blaupause |
| resource / child resource | Ressource / untergeordnete Ressource | Kindressource |
| sync | der Sync, synchronisieren | Synchronisation, Synchronisierung |
| reconcile | abgleichen; one pass: der Reconcile; loop: Reconcile-Schleife | versöhnen, rekonziliieren |
| apply | anwenden; noun: das Apply | applizieren, Anwendung (means app) |
| re-apply, force-reapply | neu anwenden, Force-Reapply | Wiederanwendung |
| create (a resource) | anlegen | kreieren, erschaffen |
| provision | bereitstellen, anlegen | provisionieren |
| rollout / roll out | Rollout / ausrollen | Ausrollung |
| drift / external edit | Drift / externe Änderung | Abdrift, Abweichung |
| orphan | verwaiste Ressource | Waise, Orphan |
| retain | behalten | zurückbehalten, retainen |
| owner, ownerReference | Owner, Owner Reference; "gehört" as verb | Besitzer, Eigentümer |
| field manager | Field Manager | Feldmanager |
| conflict / conflicted | Konflikt / hat einen Konflikt | konfliktbehaftet, in Konflikt stehend |
| datasource | Datenquelle | Datasource in prose |
| customer / tenant | Kunde / Tenant (only for the multi-tenancy concept) | Mieter, Mandant |
| node | LynqNode; "Node" if clear, but always LynqNode in a title, `seoTitle` or `description`. Machines: Kubernetes-Node | Knoten; "pro Node" in a search result (reads as a machine) |
| the Playground runs a SQLite table | der Playground bringt eine SQLite-Tabelle in den Browser | eine Tabelle läuft |
| hook | Hook, Lifecycle-Hook | Haken |
| delete hook | Delete-Hook | Lösch-Hook |
| policy | Policy, Policies | Richtlinie |
| dependency / dependents | Abhängigkeit / abhängige Ressourcen | Dependency, Abhängige |
| readiness / ready | Readiness / Ready (status), "bereit" only outside Kubernetes | Bereitschaft |
| degraded | Degraded | beeinträchtigt, degradiert |
| fail / failure | fehlschlagen, scheitern / Fehler | Fehlschlag, Versagen |
| recover | sich erholen, wieder Ready werden | genesen |
| skip | überspringen | skippen |
| finalizer, garbage collection | Finalizer, Garbage Collection | Müllsammlung |
| server-side apply | Server-Side Apply | serverseitiges Anwenden |
| snapshot / captured output | Snapshot / echte Ausgabe | Erfassung, Schnappschuss |
| runbook, alert, dashboard | Runbook, Alert, Dashboard | Alarm, Warnmeldung |
| an alert fires | feuert, schlägt an | wird gefeuert |
| metric / time series | Metrik / Zeitreihe | Serie |
| cluster, namespace, operator, controller | unchanged | Namensraum, Betreiber |
| operator (a person) | "du", "Team", "jemand muss eingreifen" | Bediener |
| upgrade | Upgrade, aktualisieren | upgraden in prose |
| sign up / workspace | sich registrieren / Workspace | Anmeldung (= log in) |
| throttle / limit | begrenzen, schrittweise ausrollen | throtteln, drosseln |
| cleanup | aufräumen, das Aufräumen | Bereinigung, Säuberung |
| default | Standard, standardmäßig | Default, Voreinstellung |
| deprecated | veraltet | deprecated, missbilligt |
| live object | das Objekt im Cluster | Live-Objekt |
| database is polled | fragt in Intervallen ab | pollt |
| Quick Start | Quickstart | Schnellstart |

## Before → after

| Sounds translated | Say |
|---|---|
| Neuer Kunde? Fügen Sie einfach eine Zeile hinzu. | Neuer Kunde? Eine neue Zeile genügt. |
| Lynq gibt jeder aktiven Zeile in Ihrer Datenbank ihren eigenen Kubernetes-Stack. | Jede aktive Zeile in deiner Datenbank bekommt ihren eigenen Kubernetes-Stack. |
| …, wenn die Zeile verschwindet / weggeht. | Fällt die Zeile weg, … |
| Sie können maxSkew verwenden, um Updates zu drosseln. | maxSkew begrenzt, wie viele Updates gleichzeitig laufen. |
| Ein Hook kann verwendet werden, um eine Migration auszuführen. | Ein Hook führt die Migration aus. |
| Die Löschung der Zeile führt zur Entfernung der Ressourcen. | Löschst du die Zeile, entfernt Lynq ihre Ressourcen. |
| Nach erfolgter Anwendung der Ressourcen … | Sobald die Ressourcen angewendet sind, … |
| Definiert Deployment-Ressourcen, die erstellt werden sollen. | Deployments, die Lynq anlegt |
| ConflictPolicy bestimmt, wie Konflikte gehandhabt werden. | Was bei einem Konflikt passiert |
| Die Ressource, die von einer Abhängigkeit, die fehlgeschlagen ist, abhängt, wird übersprungen. | Schlägt eine Abhängigkeit fehl, überspringt Lynq die Ressource. |
| Dies ermöglicht es, dass … / Dies erlaubt Ihnen, … | So … / Damit … |
| Stellen Sie sicher, dass cert-manager installiert ist. | Im Cluster muss cert-manager laufen. |
| Lynq ist nicht das richtige Werkzeug für alles. | Lynq passt nicht immer. |
| Klingt das vertraut? | Kommt dir das bekannt vor? |
| Beginnen Sie mit einer Tabelle. | Eine Tabelle reicht für den Anfang |
| …, sodass eine Änderung nicht zum selben Zeitpunkt auf dem Cluster landet. | So trifft die Änderung den Cluster nicht auf einen Schlag. |
| Ein Node, welcher nur nicht bereit ist, … | Ein Node, der nur noch nicht Ready ist, … |
| Aktivieren Sie beta, um zuzusehen, wie … | Aktiviere beta und sieh zu, wie … |

Also avoid: "erfolgt", "durchführen", "mittels", "seitens", "hinsichtlich", "welcher/welche" as a relative
pronoun, "in der Lage sein", "Sinn machen", "am Ende des Tages", "in 2026", "nahtlos", "mächtig" for powerful.
