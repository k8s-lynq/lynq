<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Kubernetes-Ressourcen aus Datenbankzeilen bereitstellen

Lynq ist ein Kubernetes-Operator. Für jede aktive Zeile legt er aus deinem Template einen Stack an
und übernimmt Änderungen an Zeilen und Templates. Wird die Zeile deaktiviert oder gelöscht, entfernt er den Stack.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[Quickstart](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [Doku](https://lynq.sh/docs/why) · [Beispiele](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="Links die Tabelle customers, rechts Kubernetes. Solange die Zeile omega aktiv ist, gibt es dank Lynq einen LynqNode, ein Deployment und einen Service namens omega-web. Wird die Zeile deaktiviert, entfernt Lynq alle drei.">
  </picture>
</a>

## Was sich mit Lynq ändert

| Heute | Mit Lynq |
|---|---|
| Bei jeder Registrierung läuft ein Skript. Es bricht mittendrin ab, also baust du Retries und eine Queue dazu. | Du fügst eine Zeile ein. Beim nächsten Sync legt Lynq den Stack an und wiederholt, was fehlschlägt. |
| Für ein neues Image-Tag läuft eine Schleife über alle Kunden. | Du änderst ein Template. [maxSkew](https://lynq.sh/docs/reference/lynqform) begrenzt, wie viele Stacks sich gleichzeitig aktualisieren. |
| Ein Kunde ist seit Monaten weg. Seine Pods laufen immer noch. | Du deaktivierst die Zeile. Lynq [entfernt den Stack](https://lynq.sh/docs/concepts/policies). |

Das funktioniert genauso für Preview-Branches, Entwickler-Sandboxes und alles andere, wofür du eine
Zeile in einer Tabelle hast.

## Beispiel

Am Anfang steht eine Tabelle mit deinen Kunden:

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

Ein Template legt fest, was jeder Kunde bekommt:

```yaml
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: web
spec:
  hubId: customers            # the LynqHub that reads the table
  deployments:
    - id: app
      nameTemplate: "{{ .uid }}-web"
      spec:
        apiVersion: apps/v1
        kind: Deployment
        # … image: "{{ .image }}"
  services:
    - id: svc
      nameTemplate: "{{ .uid }}-web"
      dependIds: [app]        # applied after the Deployment
      # …
```

Für `acme` und `gamma` legt Lynq je ein Deployment und einen Service an. `beta` ist inaktiv und
bekommt nichts. Die vollständigen Dateien liegen in [`examples/customer-web/`](../../examples/customer-web).

## So funktioniert es

| Ressource | Aufgabe |
|---|---|
| **LynqHub** | Liest Zeilen aus deiner Datenbank, standardmäßig alle 30 Sekunden. |
| **LynqForm** | Beschreibt als Go-Templates, welche Ressourcen jede Zeile bekommt. |
| **LynqNode** | Wendet eine LynqForm für eine Zeile an und meldet, ob die Ressourcen Ready sind. Lynq legt ihn selbst an. |

Du bestimmst auch, was mit den Ressourcen passiert, wenn eine Zeile gelöscht wird
([Policies](https://lynq.sh/docs/concepts/policies)), und wie viele LynqNodes sich bei einer
Template-Änderung gleichzeitig aktualisieren ([maxSkew](https://lynq.sh/docs/reference/lynqform)).

## Installation

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

Weiter geht es mit dem [Quickstart](https://lynq.sh/docs/quickstart). Oder
[probier Lynq im Browser aus](https://lynq.sh/docs/try), ganz ohne Installation.

## Passt Lynq zu dir?

Lynq passt, wenn schon in einer Datenbanktabelle steht, was laufen soll, und jede Zeile die gleiche
Art von Stack mit anderen Werten braucht. Gut zu wissen:

- Lynq liest **MySQL, PostgreSQL und SQLite** ([Datenquellen](https://lynq.sh/docs/guides/datasource)).
- Lynq fragt die Datenbank **in Intervallen** ab. Eine geänderte Zeile wirkt erst mit dem nächsten Sync.
- Lynq verwaltet **nur Kubernetes-Ressourcen**. Für Cloud-Ressourcen kombinierst du es mit [Crossplane](https://lynq.sh/docs/integrations/crossplane).
- Es gibt **keinen Freigabeschritt**. Muss jede Änderung durch ein Review, nimm einen Git-basierten Workflow.

## Wo du was findest

| Du möchtest… | Hier entlang |
|---|---|
| die Idee verstehen | [Warum Lynq](https://lynq.sh/docs/why), [Architektur](https://lynq.sh/docs/concepts/how-it-works) |
| ohne Cluster sehen, was ein Template erzeugt | [Playground](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| ein lauffähiges Setup kopieren | [Beispiele](https://lynq.sh/examples) |
| Templates schreiben | [Template-Anleitung](https://lynq.sh/docs/guides/templates), [LynqForm-Referenz](https://lynq.sh/docs/reference/lynqform) |
| Lynq mit Argo CD oder Flux nutzen | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| Lynq produktiv betreiben | [Monitoring](https://lynq.sh/docs/operate/monitoring), [Dashboard](https://lynq.sh/docs/operate/dashboard), [Upgrade](https://lynq.sh/docs/upgrade) |
| ein Problem lösen | [Fehlerbehebung](https://lynq.sh/docs/operate/troubleshooting), [Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| mitwirken | [Contributing](../../CONTRIBUTING.md), [Development Guide](https://lynq.sh/docs/contribute/development) |

## Status

Im Produktiveinsatz. E2E-getestet mit Kubernetes v1.32–v1.34. Lizenziert unter [Apache 2.0](../../LICENSE).
