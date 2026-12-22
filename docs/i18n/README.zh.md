<!-- source: 375ed95cba34 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### 客户刚注册，谁来给他们搭好运行环境？

交给 Lynq。数据库里每启用一行，它就部署一套独立的 Kubernetes 资源；<br>
停用或删除这一行，资源随之清理。

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[快速开始](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [文档](https://lynq.sh/docs/why) · [示例](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="838" alt="左侧是 customers 表，右侧是 Kubernetes。omega 这一行启用时，Lynq 会维护名为 omega-web 的 LynqNode、Deployment 和 Service；停用后，Lynq 会将它们删除。">
  </picture>
</a>

## 这些场景，你遇到过吗？

| 现在 | 用 Lynq |
|---|---|
| 客户注册时跑一个脚本，跑到一半断了，只好再加重试和队列。 | 插入一行。下一次同步时，Lynq 部署整套资源，失败的部分自动重试。 |
| 换一个镜像标签，得挨个客户循环更新一遍。 | 改一个模板。[maxSkew](https://lynq.sh/docs/reference/lynqform) 控制同时更新多少套。 |
| 客户几个月前就退订了，Pod 还在跑。 | 停用那一行，Lynq 就会[清理整套资源](https://lynq.sh/docs/concepts/policies)。 |

Lynq 是一个 Kubernetes Operator。除了客户环境，预览分支、开发者沙箱等，只要每个都对应数据库里的一行，都可以这样管理。

## 示例

先准备一张客户表：

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

再写一个模板，定义每个客户的资源：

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

Lynq 会为 `acme` 和 `gamma` 各创建一个 Deployment 和一个 Service。`beta` 未启用，所以什么都不会创建。完整文件见 [`examples/customer-web/`](../../examples/customer-web)。

## 工作原理

| 资源 | 作用 |
|---|---|
| **LynqHub** | 从数据库读取行，默认每 30 秒一次。 |
| **LynqForm** | 用 Go 模板定义每一行对应的资源。 |
| **LynqNode** | 为一行数据应用一个 LynqForm，并报告资源是否 Ready。由 Lynq 自动创建。 |

你还可以决定行删除后如何处理资源（[策略](https://lynq.sh/docs/concepts/policies)），以及模板改动时最多同时更新多少个 LynqNode（[maxSkew](https://lynq.sh/docs/reference/lynqform)）。

## 安装

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

接着按[快速开始](https://lynq.sh/docs/quickstart)操作，或者什么都不装，[直接在浏览器里试用](https://lynq.sh/docs/try)。

## 适合你吗？

如果数据库里已经有一张表，列出了该运行什么，而且每一行需要的资源都一样，只是参数不同，那么 Lynq 很合适。选用之前，请先了解：

- 支持 **MySQL、PostgreSQL 和 SQLite**（[数据源](https://lynq.sh/docs/guides/datasource)）。
- 采用**轮询**，行的改动在下一次同步时生效。
- **只管理 Kubernetes 资源**。云资源可以搭配 [Crossplane](https://lynq.sh/docs/integrations/crossplane) 管理。
- **没有审批环节**。如果每次改动都要审核，请使用基于 Git 的工作流。

## 文档导航

| 我想…… | 看这里 |
|---|---|
| 了解基本思路 | [为什么用 Lynq](https://lynq.sh/docs/why)、[架构](https://lynq.sh/docs/concepts/how-it-works) |
| 没有集群，先看模板的渲染结果 | [Playground](https://lynq.sh/playground)、[`lynq render`](https://lynq.sh/docs/reference/cli) |
| 找一个现成的配置 | [示例](https://lynq.sh/examples) |
| 编写模板 | [模板指南](https://lynq.sh/docs/guides/templates)、[LynqForm 参考](https://lynq.sh/docs/reference/lynqform) |
| 搭配 Argo CD 或 Flux 使用 | [Argo CD](https://lynq.sh/docs/integrations/argocd)、[Flux](https://lynq.sh/docs/integrations/flux) |
| 在生产环境运行 | [监控](https://lynq.sh/docs/operate/monitoring)、[Dashboard](https://lynq.sh/docs/operate/dashboard)、[升级](https://lynq.sh/docs/upgrade) |
| 解决问题 | [故障排查](https://lynq.sh/docs/operate/troubleshooting)、[Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| 参与贡献 | [贡献指南](../../CONTRIBUTING.md)、[开发指南](https://lynq.sh/docs/contribute/development) |

## 项目状态

已用于生产环境，E2E 测试覆盖 Kubernetes v1.32–v1.34。采用 [Apache 2.0](../../LICENSE) 许可证。
