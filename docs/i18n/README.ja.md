<!-- source: 5666fefb4093 -->
<div align="center">

<img src="../../website/public/logo.png" alt="Lynq" width="160">

# Lynq

### データベースの行から Kubernetes リソースを作成する

Lynq は Kubernetes オペレーターです。有効な行ごとにテンプレートからリソース一式を作成し、行やテンプレートが変わると変更を反映します。行が無効になるか削除されると、リソース一式も削除します。

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/lynq)](https://artifacthub.io/packages/search?repo=lynq)
[![Build Status](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml/badge.svg)](https://github.com/k8s-lynq/lynq/actions/workflows/build-push.yml)
[![Go Version](https://img.shields.io/github/go-mod/go-version/k8s-lynq/lynq)](../../go.mod)

[クイックスタート](https://lynq.sh/docs/quickstart) · [Playground](https://lynq.sh/playground) · [ドキュメント](https://lynq.sh/docs/why) · [サンプル](https://lynq.sh/examples)

[English](../../README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · [简体中文](README.zh.md) · [Español](README.es.md) · [Deutsch](README.de.md) · [Français](README.fr.md) · [Português](README.pt.md)

</div>

<a href="https://lynq.sh/playground">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme:dark)" srcset="../images/readme-still-dark.webp">
    <source media="(prefers-reduced-motion: reduce)" srcset="../images/readme-still-light.webp">
    <source media="(prefers-color-scheme: dark)" srcset="../images/readme-loop-dark.webp">
    <img src="../images/readme-loop-light.webp" width="100%" alt="左に customers テーブル、右に Kubernetes。omega の行が有効な間、Lynq は omega-web という名前の LynqNode、Deployment、Service を維持している。行を無効にすると、3つとも削除する。">
  </picture>
</a>

## Lynq で変わること

| これまで | Lynq なら |
|---|---|
| 顧客が登録するたびにスクリプトを実行。途中で止まるので、再試行とキューを足していく。 | 行を1つ追加するだけ。次の同期で環境を作り、失敗した処理は再試行します。 |
| イメージのタグを1つ変えるにも、全顧客分のループを回す。 | テンプレートを1か所変えるだけ。同時に更新する数は [maxSkew](https://lynq.sh/docs/reference/lynqform) で制限できます。 |
| 何か月も前に解約した顧客の Pod が、まだ動いている。 | 行を無効にするだけ。その顧客の[リソースをまとめて片付けます](https://lynq.sh/docs/concepts/policies)。 |

プレビュー環境や開発者用サンドボックスなど、テーブルの1行で表せるものなら何にでも使えます。

## 使用例

まず、顧客の一覧が入ったテーブルを用意します。

| id | active | image | plan |
|---|---|---|---|
| acme | true | nginx:1.27 | pro |
| beta | false | nginx:1.27 | basic |
| gamma | true | nginx:1.27 | basic |

次に、顧客ごとに作るものをテンプレートに書きます。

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

Lynq は `acme` と `gamma` のそれぞれに、Deployment と Service を作ります。`beta` は無効なので、何も作りません。すべてのファイルは [`examples/customer-web/`](../../examples/customer-web) にあります。

## 仕組み

| リソース | 役割 |
|---|---|
| **LynqHub** | データベースから行を読み取ります（デフォルトは30秒ごと）。 |
| **LynqForm** | 行ごとに作るリソースを、Go テンプレートで定義します。 |
| **LynqNode** | 1つの行に1つの LynqForm を適用し、リソースが Ready かどうかを示します。Lynq が自動で作成します。 |

行を削除したときにリソースをどうするかは、[ポリシー](https://lynq.sh/docs/concepts/policies)で選べます。テンプレートの変更時に同時に更新する LynqNode の数は、[maxSkew](https://lynq.sh/docs/reference/lynqform) で制限できます。

## インストール

```bash
helm repo add lynq https://k8s-lynq.github.io/lynq
helm install lynq lynq/lynq --namespace lynq-system --create-namespace
```

続いて、[クイックスタート](https://lynq.sh/docs/quickstart)に進んでください。インストールせずに、[ブラウザで試す](https://lynq.sh/docs/try)こともできます。

## Lynq が適しているケース

動かしたいものの一覧がすでにデータベースのテーブルにあり、行ごとに値だけが異なる同じ構成を用意したい場合に適しています。導入前に、次の点を確認してください。

- **MySQL、PostgreSQL、SQLite** に対応しています（[データソース](https://lynq.sh/docs/guides/datasource)）。
- **ポーリング**で行を読み取るため、変更は次の同期で反映されます。
- 管理するのは **Kubernetes リソースだけ**です。クラウドのリソースには [Crossplane](https://lynq.sh/docs/integrations/crossplane) を組み合わせてください。
- **承認の手順はありません**。変更のたびにレビューが必要なら、Git ベースのワークフローが適しています。

## 目的から探す

| やりたいこと | 参照先 |
|---|---|
| 考え方を知る | [Lynq を使う理由](https://lynq.sh/docs/why)、[アーキテクチャ](https://lynq.sh/docs/concepts/how-it-works) |
| クラスターなしでテンプレートの出力を見る | [Playground](https://lynq.sh/playground)、[`lynq render`](https://lynq.sh/docs/reference/cli) |
| 動く設定例をコピーする | [サンプル](https://lynq.sh/examples) |
| テンプレートを書く | [テンプレートガイド](https://lynq.sh/docs/guides/templates)、[LynqForm リファレンス](https://lynq.sh/docs/reference/lynqform) |
| Argo CD や Flux と使う | [Argo CD](https://lynq.sh/docs/integrations/argocd)、[Flux](https://lynq.sh/docs/integrations/flux) |
| 本番環境で運用する | [監視](https://lynq.sh/docs/operate/monitoring)、[ダッシュボード](https://lynq.sh/docs/operate/dashboard)、[アップグレード](https://lynq.sh/docs/upgrade) |
| 問題を解決する | [トラブルシューティング](https://lynq.sh/docs/operate/troubleshooting)、[ディスカッション](https://github.com/k8s-lynq/lynq/discussions) |
| 開発に参加する | [コントリビューションガイド](../../CONTRIBUTING.md)、[開発ガイド](https://lynq.sh/docs/contribute/development) |

## ステータス

本番環境で使用されています。Kubernetes v1.32〜v1.34 で E2E テストを実施しています。ライセンスは [Apache 2.0](../../LICENSE) です。
