# Japanese style (`ja`)

## Who we sound like

A senior platform engineer explaining Lynq to a colleague at the next desk: polite, exact, brief.
References for tone: SmartHR's writing guidelines (short sentences, plain verbs), freee Developers
documentation (です・ます without stiffness), and the Japanese Kubernetes documentation for terms only:
its sentences are often translated word by word.

## Register and sentence endings

- Body text: です・ます. One idea per sentence, about 50 characters; split beyond 70.
- Instructions: 〜します for what the reader does in a procedure, 〜してください only for a request or
  warning. Never 〜すべきです or 〜しましょう in reference pages.
- No あなた, 私たち, それ, これら as translated pronouns. Drop the subject when it is the reader; name
  `Lynq` when Lynq acts. Never あなたの〇〇: use 自分の, 手元の, or nothing.
- Active and concrete. What Lynq does is 〜します; what the reader gains is 〜できます, not
  〜することができます.
- Table cells, field descriptions, UI labels: noun phrase (体言止め) with `。` when it is a description,
  none when it is a label. Full sentences in a cell stay です・ます. Image `alt`: 〜している。
- Changelog: 〜しました / 〜を修正しました / 〜するようになりました for the change; 以前は… for the old behavior.

## Headings and buttons

- Headings: a noun phrase or a verb in dictionary form (データソースを設定する, トラブルシューティング).
  No です・ます, no `。`. Steps: dictionary form. An English question heading becomes a noun phrase
  (How does it work? → 仕組み; When is Lynq a good fit? → Lynq が適しているケース).
- Landing titles follow the same rule: one plain phrase, no slogan (テンプレートの変更を段階的に反映する).
- Buttons and links: verb in dictionary form or a noun (Playground を開く →). Never こちら.

## Punctuation, spacing, numbers

- `、` `。` `（）` `「」` `：` `？` full width. No `!`. No em-dash. Use `〜` for ranges (v1.32〜v1.34).
- One half-width space between Japanese and Latin words or `code`. None next to full-width punctuation.
- No space between a number and its counter: 1行, 30秒, 10分, LynqNode 3個. Half-width digits.
  一度, 一斉, 1つ are written so. `Kubernetes 1.28 以降` keeps its spaces.
- Katakana keeps the final ー: サーバー, コントローラー, オペレーター, ユーザー, フォルダー. Exceptions, as people
  write them: ブラウザ, エディタ.
- Kana: ください, できます, ため, とき, 場合, すべて, ほか, まず, さらに, 〜ごと.
- `**` and links: CommonMark drops the bold when `**` sits between punctuation and a letter.
  `**行**は` works; `**「行」**は` and `**行。**次` do not. Put punctuation and brackets outside.
  No space is needed around a link: [ポリシー](/docs/concepts/policies)で選べます.
- Quotation: 「」 for UI labels, `code` for anything typed. A colon before a code block becomes `。`.

## Stays in English

Lynq, LynqHub, LynqForm, LynqNode, Playground, Infrastructure as Data, Server-Side Apply, Ready,
Degraded, every Kubernetes kind (Pod, Deployment, Namespace, Secret…), fields, policy values
(`Retain`, `Force`), metric, alert, event and reason names. Plurals lose their s (LynqNodes → LynqNode).
Kinds are never translated or written in katakana (ポッド, デプロイメント).

## Terms

| English | Use | Never |
|---|---|---|
| row / active row / inactive row | 行 / 有効な行 / 無効な行 | 列, アクティブ行, レコード (unless SQL record) |
| activate / deactivate | 有効にする / 無効にする | アクティベートする |
| column / table / view | 列 / テーブル / ビュー | カラム |
| the Playground runs a SQLite table | SQLite がブラウザのタブで動きます | テーブルが動く |
| stack, resource set | リソース一式; 顧客の環境 in a story | スタック, リソースセット |
| template / blueprint | テンプレート / ひな形 | 雛型, ブループリント |
| resource / child resource | リソース / 子リソース | 資源 |
| sync | 同期 | シンク |
| reconcile | リコンサイル (する) | 調整, 和解, 調停 |
| apply / re-apply / force-reapply | 適用 / 適用し直す / 強制再適用 | アプライ |
| render | レンダリング | 描画 |
| provision | 用意する, 作成する | プロビジョニング (except a proper noun) |
| rollout / roll out | ロールアウト / 少しずつ反映する | 展開 |
| drift / correct drift | ドリフト / ドリフトを直す, 元に戻す | 漂流, 乖離 |
| orphan, orphaned resource | 孤立リソース / 孤立した | オーファン, 孤児 |
| retain | 残す (`Retain`) | 保持する, 維持する |
| own / owner / owner reference | 所有する / 所有者 / ownerReference | オーナー |
| field manager / conflict | フィールドマネージャー / 競合 | 衝突, コンフリクト |
| datasource / polling | データソース / ポーリング | データ源 |
| customer / tenant | 顧客 / テナント (SaaS examples only) | お客様 in docs |
| node (Lynq's) / Kubernetes node | always LynqNode / Kubernetes ノード | ノード alone for a LynqNode |
| hook (lifecycle hook) / apply hook / delete hook | フック / 適用時のフック / 削除時のフック | |
| policy | ポリシー | 方針 |
| dependency / dependent | 依存関係 (relation), 依存先 (what it waits for) / 依存するリソース | 依存性, 依存物 |
| readiness / ready / not ready | Ready の判定 / Ready になる / Ready でない | 準備性, レディ, 準備完了 |
| degraded | Degraded | 劣化, 機能低下 |
| condition / reason | コンディション / 理由 | 条件 (that is a requirement) |
| slot (maxSkew) | 枠, 更新枠 | スロット |
| finalizer / garbage collection | ファイナライザー / ガベージコレクション | ガーベジ |
| snapshot / capture (real output) | スナップショット / 実際の出力, 実際の画面 | キャプチャ |
| runbook / alert / metric / dashboard | ランブック / アラート / メトリクス / ダッシュボード | 手順書, 警告, 指標 |
| fire (an alert) / time series | 発報する / 時系列 | 発火 |
| cluster / namespace | クラスター / Namespace | クラスタ, 名前空間 |
| operator / controller | オペレーター / コントローラー | 演算子, オペレータ |
| install / upgrade / deprecated | インストール / アップグレード / 非推奨 | |
| sign up / leave, churn | 登録する / 解約する | サインアップ |
| workspace / sandbox | ワークスペース / サンドボックス | |
| throttle, limit, pace | 制限する, 少しずつ反映する | スロットリング |
| cleanup | 片付ける (Lynq's resources), 削除する (one object) | クリーンアップ, 清掃 |
| default / value | デフォルト / 値 | 規定値, 既定値 |
| troubleshoot / fix | 問題を解決する / 直す | 修復, トラブルシュートする |
| approval step / review | 承認の手順 / レビュー | 承認ステップ |
| Quick Start / examples / reference | クイックスタート / サンプル / リファレンス | 例題 |

## Before → after

| Translationese | Write |
|---|---|
| Lynq はあなたのデータベース内のすべてのアクティブな行に独自の Kubernetes スタックを与えます。 | データベースの有効な行ごとに、専用の Kubernetes リソース一式を用意します。 |
| あなたはコントローラーを書く必要がありません。 | コントローラーを書く必要はありません。 |
| それは途中で停止するため、あなたは再試行を追加します。 | 途中で止まるので、再試行を足すことになります。 |
| 行を変更すると、それらは追従します。 | 行を変えれば、リソースも変わります。 |
| maxSkew は、一度に更新される LynqNode の数を制限することができます。 | maxSkew で、同時に更新する LynqNode の数を制限できます。 |
| リソースは LynqNode コントローラーによって適用されます。 | LynqNode コントローラーがリソースを適用します。 |
| テンプレート変更時におけるすべてのスタックの同時更新を防止します。 | テンプレートを変えても、一斉には更新されません。 |
| 到達不可能なデータベースは同期の失敗として表面化します。 | データベースに接続できないと、同期が失敗します。 |
| 存在しない変数への参照は、レンダリングの失敗を引き起こします。 | 存在しない変数を参照すると、レンダリングが失敗します。 |
| それが Ready になるまで、依存リソースの適用は行われません。 | Ready になるまで、依存するリソースは適用しません。 |
| Lynq はすべてに対する正しいツールではありません。 | Lynq が向かない場面もあります。 |
| 変更のステップごとの承認はありません。 | 承認の手順はありません。 |
| 各行は、インストール、アップグレード、削除するためのリリースです。 | 行ごとにリリースをインストール、更新、削除することになります。 |
| 競合を有する LynqNode が赤でハイライトされます。 | 競合している LynqNode が赤く表示されます。 |
| なぜスクリプトではないのですか？ | スクリプトとの違い |
| これは注意を必要とするものをマークします。 | 対応が必要なものがわかります。 |

## Check before handing in

Search for: あなた, することができ, によって, において, に対する, における, を行う, それは, これは, 以下の,
必要があります (often してください). Each hit must be there for a reason.
