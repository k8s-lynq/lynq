<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Crea recursos de Kubernetes a partir de filas de tu base de datos

Lynq es un operador de Kubernetes. Por cada fila activa crea un stack a partir de tu plantilla
y lo actualiza cuando cambia la fila o la plantilla. Si la fila se desactiva o se borra, elimina el stack.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[Inicio rápido](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [Documentación](https://lynq.sh/docs/why) · [Ejemplos](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="A la izquierda, la tabla customers; a la derecha, Kubernetes. Mientras la fila omega está activa, Lynq mantiene un LynqNode, un Deployment y un Service llamados omega-web. Al desactivarla, Lynq los elimina.">
  </picture>
</a>

## Qué cambia con Lynq

| Hoy | Con Lynq |
|---|---|
| Cada alta lanza un script. Si se queda a medias, toca añadir reintentos y una cola. | Insertas una fila. Lynq crea el stack en la siguiente sincronización y reintenta lo que falle. |
| Para cambiar la etiqueta de una imagen, recorres todos los clientes en un bucle. | Cambias una plantilla. [maxSkew](https://lynq.sh/docs/reference/lynqform) limita cuántos stacks se actualizan a la vez. |
| Un cliente se fue hace meses y sus Pods siguen en marcha. | Desactivas la fila. Lynq [elimina el stack](https://lynq.sh/docs/concepts/policies). |

Sirve igual para ramas de preview, sandboxes de desarrollo y cualquier otra cosa que tengas como fila en
una tabla.

## Ejemplo

Parte de una tabla con tus clientes:

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

Escribe una plantilla con lo que recibe cada uno:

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

Lynq crea un Deployment y un Service para `acme` y otros para `gamma`. `beta` está inactivo, así que no
recibe nada. Los archivos completos están en [`examples/customer-web/`](../../examples/customer-web).

## Cómo funciona

| Recurso | Qué hace |
|---|---|
| **LynqHub** | Lee las filas de tu base de datos, cada 30 segundos de forma predeterminada. |
| **LynqForm** | Define, con plantillas de Go, los recursos que recibe cada fila. |
| **LynqNode** | Aplica un LynqForm a una fila e indica si los recursos están Ready. Lo crea Lynq. |

También puedes elegir qué ocurre con los recursos cuando se elimina una fila
([políticas](https://lynq.sh/docs/concepts/policies)) y limitar cuántos LynqNodes se actualizan a la vez
cuando cambia la plantilla ([maxSkew](https://lynq.sh/docs/reference/lynqform)).

## Instalación

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

Después, sigue la guía de [inicio rápido](https://lynq.sh/docs/quickstart) o, si no quieres instalar nada,
[pruébalo en el navegador](https://lynq.sh/docs/try).

## ¿Es para ti?

Lynq encaja cuando ya tienes una tabla con lo que debe ejecutarse y cada fila necesita el mismo tipo de
stack con valores distintos. Antes de decidirte, ten en cuenta que:

- Lee **MySQL, PostgreSQL y SQLite** ([fuentes de datos](https://lynq.sh/docs/guides/datasource)).
- **Consulta la base de datos periódicamente**, así que un cambio en una fila se aplica en la siguiente sincronización.
- Gestiona **solo recursos de Kubernetes**. Para recursos de la nube, combínalo con [Crossplane](https://lynq.sh/docs/integrations/crossplane).
- **No pide aprobación**. Si hay que revisar cada cambio, usa un flujo basado en Git.

## Encuentra lo que necesitas

| Quiero… | Ir a |
|---|---|
| Entender la idea | [Por qué Lynq](https://lynq.sh/docs/why), [Arquitectura](https://lynq.sh/docs/concepts/how-it-works) |
| Ver qué genera una plantilla sin un clúster | [Playground](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| Copiar una configuración que funciona | [Ejemplos](https://lynq.sh/examples) |
| Escribir plantillas | [Guía de plantillas](https://lynq.sh/docs/guides/templates), [Referencia de LynqForm](https://lynq.sh/docs/reference/lynqform) |
| Usarlo con Argo CD o Flux | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| Operarlo en producción | [Monitorización](https://lynq.sh/docs/operate/monitoring), [Dashboard](https://lynq.sh/docs/operate/dashboard), [Actualización](https://lynq.sh/docs/upgrade) |
| Resolver un problema | [Solución de problemas](https://lynq.sh/docs/operate/troubleshooting), [Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| Contribuir | [Cómo contribuir](../../CONTRIBUTING.md), [Guía de desarrollo](https://lynq.sh/docs/contribute/development) |

## Estado

En uso en producción. Probado con tests E2E en Kubernetes v1.32–v1.34. Publicado bajo la licencia [Apache 2.0](../../LICENSE).
