<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### 데이터베이스 행으로 Kubernetes 리소스를 프로비저닝합니다.

Lynq는 Kubernetes 오퍼레이터입니다. 활성 행마다 템플릿으로 스택을 만들고, 행이나 템플릿이 바뀌면 반영하며,
행이 비활성화되거나 삭제되면 스택을 제거합니다.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[빠른 시작](https://lynq.sh/docs/quickstart) · [플레이그라운드](https://lynq.sh/playground) · [문서](https://lynq.sh/docs/why) · [예제](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="왼쪽에는 customers 테이블, 오른쪽에는 Kubernetes가 있습니다. omega 행이 활성인 동안 Lynq는 omega-web이라는 이름의 LynqNode, Deployment, Service를 유지합니다. 행을 끄면 모두 제거합니다.">
  </picture>
</a>

## Lynq로 달라지는 점

| 지금은 | Lynq를 쓰면 |
|---|---|
| 고객이 가입하면 스크립트가 실행됩니다. 중간에 멈추는 일이 생겨 재시도와 큐를 붙입니다. | 행을 추가하세요. 다음 동기화 때 Lynq가 스택을 만들고, 실패한 작업은 다시 시도합니다. |
| 이미지 태그 하나를 바꾸려고 모든 고객을 하나씩 업데이트합니다. | 템플릿 하나만 바꾸세요. 동시에 업데이트할 스택 수는 [maxSkew](https://lynq.sh/docs/reference/lynqform)로 제한합니다. |
| 몇 달 전에 떠난 고객의 Pod가 아직 돌고 있습니다. | 행을 비활성화하세요. Lynq가 [스택을 제거합니다](https://lynq.sh/docs/concepts/policies). |

고객뿐 아니라 프리뷰 브랜치, 개발자 샌드박스 등 행 하나로 관리하는 것이라면 무엇이든 같은 방식으로
운영할 수 있습니다.

## 예제

고객 목록을 담은 테이블에서 시작합니다.

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

고객마다 무엇을 만들지 템플릿 하나에 적습니다.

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

Lynq는 `acme`와 `gamma`에 Deployment와 Service를 하나씩 만듭니다. `beta`는 비활성이라 아무것도
만들지 않습니다. 전체 파일은 [`examples/customer-web/`](../../examples/customer-web)에 있습니다.

## 동작 방식

| 리소스 | 하는 일 |
|---|---|
| **LynqHub** | 데이터베이스에서 행을 읽습니다. 기본 주기는 30초입니다. |
| **LynqForm** | 행마다 만들 리소스를 Go 템플릿으로 정의합니다. |
| **LynqNode** | 행 하나에 LynqForm 하나를 적용하고, 리소스가 Ready인지 보고합니다. Lynq가 자동으로 만듭니다. |

행이 삭제될 때 리소스를 어떻게 처리할지([정책](https://lynq.sh/docs/concepts/policies)), 템플릿이
바뀔 때 LynqNode를 동시에 몇 개까지 업데이트할지([maxSkew](https://lynq.sh/docs/reference/lynqform))도
정할 수 있습니다.

## 설치

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

이어서 [빠른 시작](https://lynq.sh/docs/quickstart)을 따라 하거나, 설치 없이
[브라우저에서 먼저 써 보세요](https://lynq.sh/docs/try).

## 잘 맞을까요?

무엇을 실행해야 하는지가 이미 데이터베이스 테이블에 있고, 행마다 값만 다른 같은 구성의 스택이
필요하다면 Lynq가 잘 맞습니다. 도입하기 전에 다음을 확인하세요.

- **MySQL, PostgreSQL, SQLite**에서 행을 읽습니다([데이터소스](https://lynq.sh/docs/guides/datasource)).
- **폴링** 방식이므로, 행을 바꾸면 다음 동기화 때 반영됩니다.
- **Kubernetes 리소스만** 관리합니다. 클라우드 리소스가 필요하면 [Crossplane](https://lynq.sh/docs/integrations/crossplane)과 함께 사용하세요.
- **승인 단계가 없습니다.** 변경할 때마다 리뷰가 필요하다면 Git 기반 워크플로가 더 적합합니다.

## 필요한 문서 찾기

| 하고 싶은 일 | 문서 |
|---|---|
| Lynq 이해하기 | [Lynq를 쓰는 이유](https://lynq.sh/docs/why), [아키텍처](https://lynq.sh/docs/concepts/how-it-works) |
| 클러스터 없이 템플릿 결과 보기 | [플레이그라운드](https://lynq.sh/playground), [`lynq render`](https://lynq.sh/docs/reference/cli) |
| 동작하는 구성을 가져다 쓰기 | [예제](https://lynq.sh/examples) |
| 템플릿 작성하기 | [템플릿 가이드](https://lynq.sh/docs/guides/templates), [LynqForm 레퍼런스](https://lynq.sh/docs/reference/lynqform) |
| Argo CD나 Flux와 함께 쓰기 | [Argo CD](https://lynq.sh/docs/integrations/argocd), [Flux](https://lynq.sh/docs/integrations/flux) |
| 프로덕션에서 운영하기 | [모니터링](https://lynq.sh/docs/operate/monitoring), [대시보드](https://lynq.sh/docs/operate/dashboard), [업그레이드](https://lynq.sh/docs/upgrade) |
| 문제 해결하기 | [문제 해결](https://lynq.sh/docs/operate/troubleshooting), [GitHub Discussions](https://github.com/k8s-lynq/lynq/discussions) |
| 기여하기 | [기여 가이드](../../CONTRIBUTING.md), [개발 가이드](https://lynq.sh/docs/contribute/development) |

## 상태

프로덕션에서 사용 중이며, Kubernetes v1.32~v1.34에서 E2E 테스트를 실행합니다. 라이선스는 [Apache 2.0](../../LICENSE)입니다.
