<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### Crie recursos do Kubernetes a partir das linhas do seu banco de dados

O Lynq é um operator do Kubernetes. Ele cria uma stack a partir do seu template para cada linha ativa,
aplica as mudanças feitas nas linhas e nos templates e remove a stack quando a linha é desativada ou excluída.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[Quick Start](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [Docs](https://lynq.sh/docs/why) · [Exemplos](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="À esquerda, a tabela customers; à direita, o Kubernetes. Enquanto a linha omega está ativa, o Lynq mantém um LynqNode, um Deployment e um Service chamados omega-web. Quando a linha é desativada, o Lynq os remove.">
  </picture>
</a>

## O que muda com o Lynq

| Hoje | Com o Lynq |
|---|---|
| O cadastro dispara um script. Ele para no meio, e lá vai você criar retries e uma fila. | Insira uma linha. O Lynq cria a stack na próxima sincronização e tenta de novo o que falhar. |
| Saiu uma nova tag da imagem, e lá vem um loop por todos os clientes. | Mude um único template. O [maxSkew](https://lynq.sh/docs/reference/lynqform) limita quantas stacks são atualizadas ao mesmo tempo. |
| O cliente saiu há meses. Os Pods dele continuam rodando. | Desative a linha. O Lynq [remove a stack](https://lynq.sh/docs/concepts/policies). |

Também serve para branches de preview, sandboxes de desenvolvimento e qualquer outra coisa que tenha
uma linha no banco.

## Exemplo

Comece com uma tabela de clientes:

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

Escreva um template com o que cada cliente recebe:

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

O Lynq cria um Deployment e um Service para `acme` e o mesmo para `gamma`. `beta` está inativo, então
não recebe nada. Os arquivos completos estão em [`examples/customer-web/`](../../examples/customer-web).

## Como funciona

| Recurso | O que faz |
|---|---|
| **LynqHub** | Lê as linhas do seu banco, a cada 30 segundos por padrão. |
| **LynqForm** | Define, em templates Go, os recursos que cada linha recebe. |
| **LynqNode** | Aplica um LynqForm para uma linha e informa se os recursos estão Ready. Quem cria é o Lynq. |

Você também pode escolher o que acontece com os recursos quando uma linha é excluída
([políticas](https://lynq.sh/docs/concepts/policies)) e limitar quantos LynqNodes são atualizados ao
mesmo tempo quando o template muda ([maxSkew](https://lynq.sh/docs/reference/lynqform)).

## Instalação

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

Depois, siga o [Quick Start](https://lynq.sh/docs/quickstart) ou
[teste no navegador](https://lynq.sh/docs/try), sem instalar nada.

## O Lynq serve para você?

O Lynq é uma boa escolha quando uma tabela do banco já lista o que deve rodar e cada linha precisa do
mesmo tipo de stack, com valores diferentes. Antes de escolher, saiba que ele:

- Lê **MySQL, PostgreSQL e SQLite** ([fontes de dados](https://lynq.sh/docs/guides/datasource)).
- Faz **polling**: uma mudança na linha é aplicada na próxima sincronização.
- Gerencia **só recursos do Kubernetes**. Para recursos de nuvem, use junto com o [Crossplane](https://lynq.sh/docs/integrations/crossplane).
- **Não tem etapa de aprovação**. Se toda mudança precisa de revisão, use um fluxo baseado em Git.

## Encontre o que precisa

| Quero… | Veja |
|---|---|
| Entender a ideia | [Por que o Lynq](https://lynq.sh/docs/why), [Arquitetura](https://lynq.sh/docs/concepts/how-it-works) |
| Ver o resultado de um template sem cluster | [Playground](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| Copiar uma configuração que já funciona | [Exemplos](https://lynq.sh/examples) |
| Escrever templates | [Guia de templates](https://lynq.sh/docs/guides/templates), [Referência do LynqForm](https://lynq.sh/docs/reference/lynqform) |
| Usar com Argo CD ou Flux | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| Rodar em produção | [Monitoramento](https://lynq.sh/docs/operate/monitoring), [Dashboard](https://lynq.sh/docs/operate/dashboard), [Upgrade](https://lynq.sh/docs/upgrade) |
| Resolver um problema | [Solução de problemas](https://lynq.sh/docs/operate/troubleshooting), [Discussões](https://github.com/k8s-lynq/lynq/discussions) |
| Contribuir | [Como contribuir](../../CONTRIBUTING.md), [Guia de desenvolvimento](https://lynq.sh/docs/contribute/development) |

## Status

Usado em produção. Testes E2E no Kubernetes v1.32–v1.34. Licença [Apache 2.0](../../LICENSE).
