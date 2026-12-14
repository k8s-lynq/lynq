# Simplified Chinese (zh) style

## Who we sound like

PingCAP's TiDB docs (short, exact, task first), the better parts of the Kubernetes zh docs (terms,
not sentences), and DeepSeek or Feishu Open Platform pages (current, plain). A colleague explaining
something at a whiteboard, not a manual and not an ad.

## Register

- Address the reader as 你, and only when the sentence needs it. Never 您, never 我们 for Lynq.
- Declarative, active, short: one idea per clause, rarely over 40 characters between commas.
- No 吧/哦/啦, no 轻松/一键/强大/赋能/一站式/助力, no 一目了然 or 开箱即用. `请` only for a real instruction, not every step.
- Subject first mention, then drop it: "Lynq 删除 LynqNode，并清理资源", not "它…它的…".
- The English present tense is a fact: use no 将/会 unless the future matters.
- Official names keep their case: Kubernetes, MySQL, GitHub, Pod, Deployment.

## Headings and buttons

- No full stop. Noun phrase or verb-object, up to about 14 characters: 工作原理, 安装, 修改策略.
- A question heading is a real question ending in ？. Never 如何…？ where a verb-object heading works.
- Buttons and links: verb + object (打开 Playground, 复制安装命令). Never 点击这里.
- Product names used as labels stay: Playground, Dashboard.

## Punctuation, spacing, numbers

- Full-width ，。：；？！（）“” in Chinese; half-width inside code, English phrases and numbers. Lists of nouns use 、.
- One space between Chinese and Latin letters, digits or `code`; none next to full-width punctuation, and none
  around a link whose text is Chinese: 见[安装页面](/docs/install)。
- Arabic numerals with units: 30 秒, 10 分钟, 3 个 LynqNode. Ranges: 10–30 秒. Percent: 50%.
- No 破折号 (——): use ，：or a new sentence. English colons after a term in a list become ：.
- `**粗体**` needs a space or punctuation outside when the inside edge is punctuation: `**“这样”** 可以`.
  Between two Chinese characters no space is needed: `采用**轮询**，`.
- English plurals are dropped: 3 个 Pod, 多个 LynqForm.

## Stays in English

Kinds, fields, values, conditions (`Ready`, `Degraded`), reasons, events, commands; Operator, Pod, Webhook,
finalizer, ownerReference, condition, release, Chart, `spec`/`status`, informer,
watch, generation, Playground, Dashboard (the product), Quick Start's page title only in English pages (zh: 快速开始).

## Terms

| English | Use | Never |
|---|---|---|
| row | 行；一行数据 on first mention or in marketing | 记录 (mixed), 条目 |
| active row / inactive row | 启用的行 / 未启用的行 | 活跃行、激活的行、活动行 |
| activate / deactivate | 启用 / 停用 | 激活、禁用、去激活 |
| the row goes away | 停用或删除这一行 | 行消失、行离开 |
| stack | 一套（Kubernetes）资源；整套资源；customer-facing: 环境 | 堆栈、栈、技术栈 |
| template | 模板 | 样板 |
| blueprint | 资源模板 | 蓝图 |
| resource / child resource | 资源 / 子资源 | 子对象 |
| provision | 部署；创建（one object） | 供应、预配、置备 |
| sync | 同步 | |
| poll | 轮询 | 拉取 |
| reconcile | 调谐 | 协调、对账、和解 |
| apply (verb) / re-apply / force-reapply | 应用 / 重新应用 / 强制重新应用 | 施加、套用 |
| an app | 应用程序 where 应用 could be read as apply | |
| rollout (LynqForm, Deployment) | 滚动更新 | 推出、上线、铺开 |
| rolling out / recovering | 正在更新 / 正在恢复 | 正在推出 |
| restart rollout | 滚动重启 | |
| revision | 修订版本 | 版本 alone |
| drift | 漂移；配置漂移 on first mention | 偏移、飘移 |
| orphan | 孤儿资源 | 孤立、遗孤 |
| retain | 保留 | 留存 |
| re-adopt / take over | 重新接管 / 接管 | 收养 |
| owner (Kubernetes) | 属主；ownerReference stays | 拥有者、所有者 |
| owner (a person) | 负责人 | 属主 |
| field manager | 字段管理器 | 字段经理 |
| conflict | 冲突 | |
| datasource | 数据源 | 数据来源 |
| customer / tenant | 客户 / 租户 (only where the English says tenant) | 顾客、用户 |
| node (Lynq) | LynqNode, always | 节点 |
| node (Kubernetes) | 节点 | |
| hub / form (Lynq) | LynqHub / LynqForm | 中心、集线器、表单 |
| hook / lifecycle hook | 钩子 / 生命周期钩子 | 挂钩、勾子 |
| policy | 策略 | 政策 |
| dependency / dependents | 依赖 / 依赖它的资源 | 从属、依赖项 in prose |
| readiness / ready | 就绪状态 / 就绪（condition: `Ready`） | 准备好、已准备就绪 |
| degraded | Degraded | 降级、退化 |
| needs an operator (a person) | 需要人工处理 | 需要操作员 |
| operator (software) | Operator | 操作器、运营商 |
| controller | 控制器 | |
| finalizer | finalizer | 终结器 |
| garbage collection | 垃圾回收 | 垃圾收集 |
| Server-Side Apply | Server-Side Apply（SSA） | 服务器端申请 |
| condition / reason | condition / 原因 | 条件 for condition |
| capture (real output) | 真实输出、真实截图 | 捕获 |
| snapshot | 快照 | |
| runbook | 告警处理手册；处理手册 | 运行手册、操作本 |
| alert / fires | 告警 / 触发 | 警报、开火 |
| metric / series | 指标 / 时间序列 | 度量 |
| dashboard (Grafana) / Lynq Dashboard | 仪表盘 / Dashboard | 仪表板、控制面板 |
| cluster / namespace | 集群 / 命名空间 | 名称空间、名字空间 |
| upgrade | 升级 | 更新 |
| sign up | 注册 | 签约 |
| workspace | 工作区 | 工作空间 |
| throttle, limit, pace | 限制同时更新的数量；控制更新节奏 | 节流 |
| slot (maxSkew) | 名额 | 插槽、槽位 |
| cleanup | 清理 | 清除、清洁 |
| manifest | 清单 | |
| Infrastructure as Data | 基础设施即数据 | 数据基础架构 |
| fit / not a fit | 适合 / 不适合 | 契合 |
| autopilot (Lynq's direction) | 自动驾驶 | 自动导航、自驾 |

## Before → after

| Translated | Native |
|---|---|
| 当一个行被停用时，资源将会被移除。 | 停用这一行，资源随之清理。 |
| Lynq 为你的数据库中的每一个活跃的行提供它自己的 Kubernetes 堆栈。 | 数据库里每启用一行，Lynq 就部署一套独立的 Kubernetes 资源。 |
| 通过使用 maxSkew 来对更新进行限制 | 用 maxSkew 限制同时更新的数量 |
| 新客户？只需添加一行。 | 新客户上线，只需加一行数据 |
| 更改一行。集群跟随。 | 改一行数据，集群随之更新 |
| 该资源失败了，因为它的模板没有能够被渲染。 | 模板渲染出错，资源因此失败。 |
| 在行被删除之前，Lynq 不会对资源进行清理。 | 行删除后，Lynq 才清理资源。 |
| ConfigMaps 定义了要创建的 ConfigMap 资源 | 要创建的 ConfigMap |
| TimeoutSeconds 是等待资源变为就绪的最大时间 | 最多等待多少秒让资源就绪 |
| 什么都不需要做。它自己会变成 Ready。 | 通常不用处理，它会自行就绪。 |
| 一个不就绪的节点不是被降级的。 | LynqNode 未就绪不算 Degraded。 |
| 使用另一个来还原它。 | 再来一条 SQL 就能切回去。 |
| 如果每个更改都需要一个审查，使用一个基于 Git 的工作流。 | 如果每次改动都要审核，请使用基于 Git 的工作流。 |
| 决定谁拥有这个对象。 | 先确定这个对象归谁管。 |

Traps: 被 (use the active verb or drop the agent), 进行/实现/做出 + noun (use the verb), 通过…来, 一个 before
every noun, 的 three times in a clause, 当…时 and 如果…的话 in every sentence (use ，后 / 时 / 就), 它/它们/其 for
things, 以及 lists, 允许你 (可以), 确保 (说明结果), 仅仅只是, 不再…而是….
"Before, X. Now, Y." is 此前…，现在…. "X no longer does Y" is 不再 Y. "so (that)" is 因此 once per paragraph at most.
