# Korean (ko) style

## Who we sound like

- **Toss Payments developer docs and Toss's technical writing guide**: short sentences, the reader's
  task first, no ornament.
- **Kakao and NAVER engineering blogs**: the words backend engineers really use (Pod, 롤아웃, 드리프트).
- **kubernetes.io/ko** for established Kubernetes terms, not for its sentences: it uses 한다체 and often
  follows the English.

A senior engineer explaining Lynq to a colleague in another team: polite, plain, exact.

## Register

- **합니다체 everywhere**, site, docs, README, videos and UI alike. Reference, runbooks and CRD tables
  are half of the text, and 해요체 reads too light next to "LynqNode를 삭제합니다". The Playground and the
  Dashboard already use 합니다체. One register, no switching.
- Instructions end in **~하세요**. Not ~하십시오, ~해 주세요, ~합시다. An invitation to try is **~해 보세요**.
- A question that speaks to the reader may end in ~나요? / ~까요? ("자체 오퍼레이터로는 안 되나요?").
- Never 당신, 여러분, 귀하, 우리. Drop the subject; for "your X" write X or 내 X ("내 클러스터에서 실행하기").
- ~할 수 있습니다 only for a real option or permission. A fact is a plain verb: "LynqHub가 행을 읽습니다".
- Field, metric and frontmatter descriptions may be noun phrases: "Ready인 LynqNode 수." A CRD field
  description ends with a period, because the page appends "기본값: …" to it.

## Headings, buttons, labels

- Task pages and steps: ~하기 ("템플릿 작성하기"). Concept and reference pages: a noun ("정책", "동작 방식").
  Do not mix both among sibling headings.
- Landing titles are one plain 합니다 sentence without a period, no slogan ("템플릿 변경을 단계적으로 배포합니다").
  A short section label may be a noun ("활용 예시").
- Buttons: noun or ~하기, no period: "설치", "복사", "플레이그라운드 열기 →". Keep the arrow.
- Status text: "저장했습니다", "동기화 실패", "적용 중…".
- Bullets in one list all end the same way: all sentences with a period, or all phrases without.

## Punctuation, spacing, numbers

- No em-dash; use a period, a comma or parentheses. No semicolons. A colon only before a value or a
  code block's label; a sentence that introduces a list ends with a period.
- Korean words next to Latin ones: space between words, none before a particle: `Pod가`, `LynqNode를`,
  `kubectl로`. Choose the particle by how the word is read: `uid`는, `spec`을, `YAML`을, `CRD`를, `image`를,
  `true`이면, `Retain`을, `Force`로, LynqForm을, LynqHub를, LynqNode를, Lynq가, Helm을, MySQL을, SQLite를.
- A {placeholder} whose value is unknown takes no particle that depends on it: write "{tool} 쪽이 유리",
  "기본값: {field}", not "{tool}이(가)".
- No plural 들 after Latin kinds ("LynqNode 3개", not "LynqNode들"). Kinds are singular: "Deployment와 Service".
- Counters: 행 3개, LynqNode 500개, 10분, 30초. Ranges with ~: 10초~2분, v1.32~v1.34. "X or later": 1.28 이상.
- `A, B, C` without 및. Slash pairs in code stay as they are.
- Quotes: straight "…" for a message; code marks for anything typed. No 「」 or curly quotes.
- `**`: a closing `**` after a letter may touch the particle (`**LynqHub**가`). After a bracket, quote,
  backtick or period it must not: move that character out (`**가비지 컬렉션**(GC)은`) or end the phrase
  there. Never add a space before a particle to make it work.
- Loanwords follow the everyday spelling: 컬럼, 런북, 롤아웃, 워크플로, 메시지, 레이블, 어노테이션, 매니페스트.

## Stays in English

Code, commands, output, kinds, fields, events, conditions and their values (Ready, Degraded), Pod, Job,
Secret, Deployment and the other kinds, reconcile, finalizer, ownerReference, spec, status, CRD, RBAC,
Server-Side Apply, GitOps, watch, informer, hash, Infrastructure as Data, product names, Problem Mode.

## Terms

| English | Use | Never |
|---|---|---|
| row / active row | 행 / 활성 행 | 로우, 열(that is a column), 활성화된 행 |
| column | 컬럼 | 열 |
| stack | 스택 | 묶음 |
| set of resources | 리소스, 리소스를 한 벌씩 | 리소스 집합, 리소스 세트 |
| template | 템플릿 | 양식 |
| resource / child resource | 리소스 / 하위 리소스 | 자원, 자식 리소스 |
| sync | 동기화 | 싱크 |
| reconcile | reconcile (동사: reconcile하다) | 조정, 재조정, 화해 |
| apply / re-apply / force-reapply | 적용 / 재적용 / 강제 재적용 | 어플라이 |
| roll out a change | 변경을 반영하다, (명사) 롤아웃 | 출시하다 |
| drift / correct drift | 드리프트 / 교정하다, 되돌리다 | 표류, 수정하다 |
| orphan | 고아 리소스, 고아로 표시 | 고립된 리소스 |
| retain | 남겨 두다 | 보유하다, 보존하다 |
| clean up, cleanup | 정리하다, 정리 | 클린업 |
| owner / takes ownership | 소유자 / 필드를 넘겨받다 | 오너 |
| field manager | 필드 매니저 | 필드 관리자 |
| conflict | 충돌 | 컨플릭트 |
| datasource | 데이터소스 | 데이터 원본 |
| the Playground runs a SQLite table | SQLite 데이터베이스가 브라우저 탭 안에서 돌아갑니다 | 테이블을 실행합니다 |
| tenant / customer | 테넌트 / 고객 | 임차인, 세입자 |
| LynqNode | LynqNode (always in full) | 노드 |
| Kubernetes node | 노드 | 노드 for a LynqNode |
| hub, form (short) | 허브 / LynqForm | 폼 |
| (lifecycle) hook | (라이프사이클) 훅 | 후크, 수명 주기 |
| policy | 정책 | 폴리시 |
| dependency (the relation / the resource) | 의존성 / 의존 리소스 | 종속성 |
| dependent | 의존하는 리소스 | 종속 리소스 |
| dependency on another tool (cert-manager) | 필요한 외부 도구 | 의존성 (that is `dependIds`) |
| readiness | 준비 상태 | 준비성 |
| Ready / Degraded (a condition) | Ready / Degraded | 성능 저하, 저하됨 |
| garbage collection | 가비지 컬렉션 | 쓰레기 수집 |
| snapshot / capture | 스냅샷 / 캡처 | 캡쳐 |
| runbook / alert / metric | 런북 / 알림 / 메트릭 | 경고(that is a warning), 지표 |
| reason (of a condition) | 사유 | 이유 |
| dashboard, cluster, namespace | 대시보드, 클러스터, 네임스페이스 | 이름공간 |
| operator / controller | 오퍼레이터 / 컨트롤러 | 운영자(that is a person), 제어기 |
| your own operator | 자체 오퍼레이터 | 당신의 오퍼레이터 |
| upgrade / sign up | 업그레이드 / 가입 | 사인업 |
| workspace | 작업 공간 | 워크스페이스 |
| throttle, pace, limit | 동시에 업데이트하는 수를 제한하다 | 스로틀링 |
| slot | 슬롯 | 자리 |
| timeout | 제한 시간 | 시간 초과(as a noun for the setting) |
| render | 렌더링하다 | 렌더하다 |
| provision | 만들다, 프로비저닝하다 | 제공하다 |
| deprecated / breaking | 지원 중단 예정 / 호환되지 않는 변경 | 더 이상 사용되지 않음, 브레이킹 |
| Quick Start / Playground | 빠른 시작 / 플레이그라운드 | 퀵스타트 |

## Before → after

| Trap | Before | After |
|---|---|---|
| ~를 통해 | 데이터베이스 컬럼을 통해 도메인을 설정합니다 | 도메인을 데이터베이스 컬럼에 저장합니다 |
| ~에 의해 passive | 리소스는 Lynq에 의해 생성됩니다 | Lynq가 리소스를 만듭니다 |
| ~할 수 있습니다 | maxSkew를 사용하여 제한할 수 있습니다 | maxSkew로 제한합니다 |
| ~하는 것이 가능합니다 | 되돌리는 것이 가능합니다 | 되돌릴 수 있습니다 |
| pronoun | 행을 읽고 그것을 적용합니다 | 행을 읽어 적용합니다 |
| 당신의 | 당신의 클러스터에서 실행하세요 | 내 클러스터에서 실행하기 |
| ~에 대한 | 템플릿에 대한 변경 | 템플릿 변경 |
| noun chain | 행 변경 시 리소스 업데이트 수행 | 행이 바뀌면 리소스를 업데이트합니다 |
| ~시, ~의 경우 | 삭제 시, 실패의 경우 | 삭제하면, 실패하면 |
| ~하기 위해 | 동기화를 수행하기 위해 쿼리합니다 | 쿼리해서 동기화합니다 |
| 가지다 | 각 행은 자신의 스택을 가집니다 | 행마다 전용 스택을 만듭니다 |
| until | 훅이 성공하기 전까지는 적용되지 않습니다 | 훅이 성공해야 적용합니다 |
| literal idiom | 클러스터가 따라옵니다 (The cluster follows) | 클러스터도 바뀝니다 |
| literal idiom | 변경이 클러스터에 착륙합니다 (land on) | 변경이 클러스터에 몰립니다 |
| stacked modifiers | 실패한, 충돌한 그리고 저하된 노드들 | 실패했거나 충돌했거나 Degraded인 LynqNode |
| 되어지다 | 건너뛰어지게 됩니다 | 건너뜁니다 |
| parenthesis pile | 행(변경된)이 (다음 동기화에서) 적용됩니다 | 바뀐 행은 다음 동기화 때 반영됩니다 |
| "once / only once" | 일단 Ready가 되면, 슬롯이 해제됩니다 | Ready가 되면 슬롯이 풀립니다 |
