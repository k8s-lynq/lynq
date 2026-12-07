# 데이터소스 지원 문서 색인과 개정 기준

현재 작업 트리에서 LynqHub는 세 DB의 테이블 또는 뷰를 읽어 같은 LynqNode 동기화 절차를 실행한다. 공통 동작의 표기는 한국어 **데이터소스**, 영어 **datasource**로 통일했다. 다음 개정 대상은 연결 필드가 빠진 LynqHub 레퍼런스와 장애 때 확인할 상태·이벤트 설명이다. 이 목록은 미릴리스 구현을 기준으로 하며, 기존 릴리스 사용자에게는 해당 버전의 지원 범위를 따로 표시해야 한다.

## PR 검토 결과

아래 표는 최초 조사 시점의 개정 목록이다. PR 검토에서 LynqHub 필드와 상태 사유, 조회 실패와 빈 결과의 차이, 폐기 예정 필드의 시제, PostgreSQL·SQLite 장애 진단과 파일 접근 범위, E2E 실행 안내, 이슈 양식과 로드맵을 갱신했다. PostgreSQL이 미구현이라고 가정하던 자동 점검 규칙도 제거했다.

## 개정 기준이 되는 구현

| 독자가 확인할 질문 | 원본과 편집 기준 |
|---|---|
| 세 DB로 같은 작업을 할 수 있는가? | [팩토리](../../internal/datasource/interface.go), [SQL 어댑터](../../internal/datasource/sql.go), [조회 계획](../../internal/datasource/query/query.go), [기능 비교 보고서](datasource-parity.ko.md). 행 조회, 활성화, 추가 매핑과 이후 리소스 수명주기는 공통이다. MySQL 전용 SQL을 다른 DB에서 그대로 실행할 수 있다는 보장은 없다. SQL 예제에는 방언을 표시한다. |
| 사용자가 무엇을 설정하는가? | [LynqHub API 타입](../../api/v1/lynqhub_types.go), [사용자 가이드](../../website/content/docs/guides/datasource.mdx), [PostgreSQL 예제](../../examples/datasources/postgresql.yaml), [SQLite 예제](../../examples/datasources/sqlite.yaml). PostgreSQL 기본값은 포트 5432와 sslMode verify-full이다. SQLite는 관리자가 마운트한 /var/lib/lynq/sqlite 아래 Hub 네임스페이스 디렉터리의 파일을 읽는다. SQLite 예제에는 관리자 준비 단계까지 연결한다. |
| hostOrUrl을 지금 지워야 하는가? | [API 필드](../../api/v1/lynqhub_types.go), [컨트롤러](../../internal/controller/lynqhub_controller.go), [마이그레이션 예](../../website/content/docs/guides/datasource.mdx). 필수 매핑은 uid와 activate다. hostOrUrl은 선택적 호환 필드이며 v1.1.11부터 deprecated, v1.3.0 제거 예정이다. 새 예제에서는 extraValueMappings와 toHost를 쓴다. |
| 조회 실패 시 노드가 삭제되는가? | [Hub reconcile](../../internal/controller/lynqhub_controller.go). 오류 시 기존 노드를 유지한다. Ready=False의 reason은 DatabaseConnectionFailed이고 조회 실패 경고 이벤트는 DatabaseQueryFailed다. 정상 조회 결과 활성 행이 0개인 경우에는 기존 노드가 정리될 수 있다. |
| 같은 E2E를 어디서 실행하는가? | [Makefile](../../Makefile), [CI 매트릭스](../../.github/workflows/test-e2e.yml), [공통 스위트](../../test/e2e/e2e_suite_test.go), [DB별 픽스처 어댑터](../../test/e2e/datasource_test_adapter.go). 로컬 전체 실행은 make test-e2e-all, 단일 DB는 예를 들어 LYNQ_E2E_DATASOURCE=postgresql make test-e2e다. CI 구성과 실제 통과한 실행 결과를 구분한다. |

## 개정 순서와 완료 조건

| 우선순위 | 문서와 현 상태 | 개정 완료 조건 |
|---|---|---|
| 1 · 지원 여부 | [동작 원리](../../website/content/docs/concepts/how-it-works.mdx)와 [Helm 비교](../../website/content/compare/helm.mdx), [ApplicationSet 비교](../../website/content/compare/argocd-applicationset.mdx), [포지셔닝](../../website/POSITIONING.md)의 제품 설명을 데이터소스 기준으로 수정했다. | 공개 버전에 맞춰 세 DB의 지원 시점을 통일하고 공통 연결 가이드로 연결한다. [변경 기록](../../CHANGELOG.md)의 Unreleased와 [로드맵](../../website/content/pages/roadmap.mdx)을 대조한다. |
| 1 · 설정과 장애 | [LynqHub 레퍼런스](../../website/content/docs/reference/lynqhub.mdx)의 연결 필드 표가 MySQL 위주이며 hostOrUrl 제거 시제와 QueryFailed 설명을 수정해야 한다. [상태 레퍼런스](../../website/content/docs/reference/conditions.mdx)도 함께 대조한다. | 각 DB의 필수 필드, 기본값, Secret 범위 또는 파일 준비 조건을 해당 섹션에서 확인할 수 있다. 상태 reason과 이벤트 이름이 구현과 일치한다. |
| 1 · 기여자 안내 | [어댑터 기여 가이드](../../website/content/docs/contribute/datasource-adapter.mdx)는 공유 SQL 구현을 설명하며 신규 어댑터 예제에서 기존 구현을 제외했다. [자동 점검 규칙](../../.claude/skills/lynq-docs-drift/docs-map.json)은 아직 postgres*.go 파일명으로 구현을 판단한다. | 구조도에 SQLite와 공유 구현을 표시하고 새 DB 예제를 기존 구현과 구별한다. 점검 규칙이 실제 등록·생성자를 기준으로 검사하도록 고친 뒤 기존 공개 문구도 별도로 검색한다. |
| 2 · 운영 | [장애 진단](../../website/content/docs/operate/troubleshooting.mdx), [런북](../../website/content/docs/operate/runbooks.mdx), [보안](../../website/content/docs/operate/security.mdx), [Helm 차트](../../chart/README.md). MySQL 연결·권한 예제만으로 다른 DB의 장애를 판별하기 어렵다. | PostgreSQL은 schema·대소문자·인증서·Secret을, SQLite는 마운트·파일 권한·잠금·WAL과 원자적 스냅샷 교체를 안내한다. 관리자와 Hub 작성자의 작업을 나누고 [SQLite 테스트 배치](../../test/e2e/testdata/sqlite/kustomization.yaml)와 대조한다. |
| 2 · 테스트와 제보 | [개발 가이드](../../website/content/docs/contribute/development.mdx), [기여 지침](../../CONTRIBUTING.md), [워크플로 안내](../../.github/workflows/README.md), [버그 제보](../../.github/ISSUE_TEMPLATE/bug_report.yml), [어댑터 제안](../../.github/ISSUE_TEMPLATE/datasource.yml). | 세 백엔드에서 같은 스위트를 선택하는 명령, CI 그룹과 버전이 실제 워크플로와 맞는다. SQLite 사용자가 DB 종류를 지정할 수 있고 PostgreSQL이 신규 어댑터 후보로 제시되지 않는다. |
| 2 · 제품 소개 | [홈](../../website/app/%28home%29/page.tsx), [공유 메타데이터](../../website/lib/og-metadata.ts), [OG 이미지](../../website/lib/og.tsx), [정보 구조](../../website/IA.md). 검색·공유 카드와 랜딩 화면에도 DB 설명이 노출된다. | 제품 공통 문구에는 데이터소스를 사용하고 MySQL을 사용하는 실제 데모에는 DB 이름을 남긴다. [기계 판독용 문서](../../website/app/llms.txt/route.ts)와 공유 카드에도 같은 설명이 노출되는지 확인한다. |
| 3 · 사례와 화면 | [MySQL 뷰](../../website/content/docs/guides/mysql-views.mdx), [고객 웹 예제](../../examples/customer-web/), [Killercoda](../../killercoda/), [대시보드 운영](../../website/content/docs/operate/dashboard.mdx), [데이터소스 표시](../../dashboard/ui/src/components/DatasourceInfo.tsx), [스토리](../../dashboard/ui/src/components/DatasourceInfo.stories.tsx). | 실행 가능한 MySQL 실습·당시의 블로그는 유지한다. 공통 가이드에서 DB별 뷰와 연결 예제로 이동할 수 있게 하고, 대시보드가 각 DB에서 실제 표시하는 필드를 기준으로 설명한다. |

## 편집 및 검증 절차

1. [README](../../README.md), 연결 가이드, API 레퍼런스 순서로 독자가 DB를 선택해 예제까지 도달하는지 확인한다. 동일 필드 정의는 API 레퍼런스에 모으고 운영 절차는 가이드로 연결한다.
2. 공개 문서와 실제 배포 버전의 차이를 확인한 뒤 제품 소개를 갱신한다. 과거 변경 기록·회고·특정 DB를 쓰는 실습은 시점과 용도가 분명하면 보존한다. 생성된 CRD에 수정이 필요하면 API 타입에서 시작한다.
3. 자동 점검과 수동 검색을 병행한다. 저장소 루트에서 `python3 .claude/skills/lynq-docs-drift/scripts/check_docs_drift.py`를 실행하고 `rg -ni 'mysql.only|only.mysql|postgresql.*planned|hostOrUrl|QueryFailed|postgres\.go' website .github README.md CLAUDE.md`로 남은 문맥을 검토한다. 자동 점검의 커밋 범위에는 미커밋 변경이 빠진다.
4. 개정 후 문서 링크·사이트 빌드를 확인하고, 설정 예시는 CRD와 대조한다. 실행 예시의 기대 결과는 공통 E2E 및 [PostgreSQL 픽스처](../../test/e2e/testdata/postgresql.yaml), [SQLite writer](../../test/e2e/testdata/sqlite/writer.yaml)와 맞춘다.

## 저장소 문서 색인

아래는 현재 체크아웃의 추적 파일과 새 파일에 있는 프로젝트 문서다. 공통 운영·템플릿 문서까지 누락 없이 검토할 수 있도록 웹 콘텐츠, 배포·대시보드 안내, 실습 및 프로젝트 지침을 파일 단위로 수록했다. 위 표에 없는 항목은 관련 사례나 용어를 확인할 때 열어보는 자료다. 바이너리 캡처와 외부 패키지의 작성 지침은 제외했다.

총 **99개 문서**를 디렉터리별로 묶었다.

- `.claude/skills/lynq-docs-drift` — [SKILL.md](../../.claude/skills/lynq-docs-drift/SKILL.md)
- `.github` — [copilot-instructions.md](../../.github/copilot-instructions.md), [pull_request_template.md](../../.github/pull_request_template.md)
- `.github/workflows` — [DEPLOYMENT.md](../../.github/workflows/DEPLOYMENT.md), [README.md](../../.github/workflows/README.md)
- `.` — [AGENTS.md](../../AGENTS.md), [CHANGELOG.md](../../CHANGELOG.md), [CLAUDE.md](../../CLAUDE.md), [CONTRIBUTING.md](../../CONTRIBUTING.md), [README.md](../../README.md)
- `chart` — [CERT-MANAGER.md](../../chart/CERT-MANAGER.md), [README.md](../../chart/README.md)
- `dashboard` — [README.md](../../dashboard/README.md)
- `dashboard/ui` — [README.md](../../dashboard/ui/README.md)
- `docs/research` — [datasource-parity.ko.md](datasource-parity.ko.md)
- `killercoda` — [README.md](../../killercoda/README.md)
- `killercoda/lynq-existing-resources` — [finish.md](../../killercoda/lynq-existing-resources/finish.md), [intro.md](../../killercoda/lynq-existing-resources/intro.md), [step1.md](../../killercoda/lynq-existing-resources/step1.md), [step2.md](../../killercoda/lynq-existing-resources/step2.md), [step3.md](../../killercoda/lynq-existing-resources/step3.md), [step4.md](../../killercoda/lynq-existing-resources/step4.md), [step5.md](../../killercoda/lynq-existing-resources/step5.md), [step6.md](../../killercoda/lynq-existing-resources/step6.md), [step7.md](../../killercoda/lynq-existing-resources/step7.md)
- `killercoda/lynq-quickstart` — [finish.md](../../killercoda/lynq-quickstart/finish.md), [intro.md](../../killercoda/lynq-quickstart/intro.md), [step1.md](../../killercoda/lynq-quickstart/step1.md), [step2.md](../../killercoda/lynq-quickstart/step2.md), [step3.md](../../killercoda/lynq-quickstart/step3.md), [step4.md](../../killercoda/lynq-quickstart/step4.md), [step5.md](../../killercoda/lynq-quickstart/step5.md), [step6.md](../../killercoda/lynq-quickstart/step6.md)
- `scripts` — [README_KIND.md](../../scripts/README_KIND.md)
- `website` — [AGENTS.md](../../website/AGENTS.md), [CONTENT.md](../../website/CONTENT.md), [IA.md](../../website/IA.md), [POSITIONING.md](../../website/POSITIONING.md), [README.md](../../website/README.md)
- `website/briefs` — [batch-1.md](../../website/briefs/batch-1.md)
- `website/briefs/drafts` — [rollout-lynqform-change.mdx](../../website/briefs/drafts/rollout-lynqform-change.mdx)
- `website/content/blog` — [ai-agent-era-infrastructure.mdx](../../website/content/blog/ai-agent-era-infrastructure.mdx), [business-logic-in-infrastructure.mdx](../../website/content/blog/business-logic-in-infrastructure.mdx), [debug-degraded-lynqnode.mdx](../../website/content/blog/debug-degraded-lynqnode.mdx), [introducing-lynq-dashboard.mdx](../../website/content/blog/introducing-lynq-dashboard.mdx), [managing-resource-lifecycle.mdx](../../website/content/blog/managing-resource-lifecycle.mdx), [maxskew-implementation-lessons.mdx](../../website/content/blog/maxskew-implementation-lessons.mdx), [why-i-built-lynq.mdx](../../website/content/blog/why-i-built-lynq.mdx)
- `website/content/compare` — [argocd-applicationset.mdx](../../website/content/compare/argocd-applicationset.mdx), [helm.mdx](../../website/content/compare/helm.mdx)
- `website/content/docs/concepts` — [dependencies.mdx](../../website/content/docs/concepts/dependencies.mdx), [glossary.mdx](../../website/content/docs/concepts/glossary.mdx), [how-it-works.mdx](../../website/content/docs/concepts/how-it-works.mdx), [lifecycle.mdx](../../website/content/docs/concepts/lifecycle.mdx), [policies.mdx](../../website/content/docs/concepts/policies.mdx)
- `website/content/docs/contribute` — [datasource-adapter.mdx](../../website/content/docs/contribute/datasource-adapter.mdx), [development.mdx](../../website/content/docs/contribute/development.mdx)
- `website/content/docs/guides` — [change-policies.mdx](../../website/content/docs/guides/change-policies.mdx), [datasource.mdx](../../website/content/docs/guides/datasource.mdx), [debug-templates.mdx](../../website/content/docs/guides/debug-templates.mdx), [field-ignore.mdx](../../website/content/docs/guides/field-ignore.mdx), [mysql-views.mdx](../../website/content/docs/guides/mysql-views.mdx), [policy-recipes.mdx](../../website/content/docs/guides/policy-recipes.mdx), [template-functions.mdx](../../website/content/docs/guides/template-functions.mdx), [templates.mdx](../../website/content/docs/guides/templates.mdx), [typed-values.mdx](../../website/content/docs/guides/typed-values.mdx)
- `website/content/docs` — [install.mdx](../../website/content/docs/install.mdx), [quickstart.mdx](../../website/content/docs/quickstart.mdx), [try.mdx](../../website/content/docs/try.mdx), [why.mdx](../../website/content/docs/why.mdx)
- `website/content/docs/integrations` — [argocd.mdx](../../website/content/docs/integrations/argocd.mdx), [crossplane-fullstack.mdx](../../website/content/docs/integrations/crossplane-fullstack.mdx), [crossplane.mdx](../../website/content/docs/integrations/crossplane.mdx), [external-dns.mdx](../../website/content/docs/integrations/external-dns.mdx), [flux.mdx](../../website/content/docs/integrations/flux.mdx)
- `website/content/docs/operate` — [dashboard.mdx](../../website/content/docs/operate/dashboard.mdx), [monitoring.mdx](../../website/content/docs/operate/monitoring.mdx), [performance.mdx](../../website/content/docs/operate/performance.mdx), [prometheus-queries.mdx](../../website/content/docs/operate/prometheus-queries.mdx), [runbooks.mdx](../../website/content/docs/operate/runbooks.mdx), [security.mdx](../../website/content/docs/operate/security.mdx), [sizing.mdx](../../website/content/docs/operate/sizing.mdx), [troubleshooting.mdx](../../website/content/docs/operate/troubleshooting.mdx)
- `website/content/docs/reference` — [api.mdx](../../website/content/docs/reference/api.mdx), [cli.mdx](../../website/content/docs/reference/cli.mdx), [conditions.mdx](../../website/content/docs/reference/conditions.mdx), [configuration.mdx](../../website/content/docs/reference/configuration.mdx), [lynqform.mdx](../../website/content/docs/reference/lynqform.mdx), [lynqhub.mdx](../../website/content/docs/reference/lynqhub.mdx), [lynqnode.mdx](../../website/content/docs/reference/lynqnode.mdx)
- `website/content/examples` — [blue-green.mdx](../../website/content/examples/blue-green.mdx), [custom-domains.mdx](../../website/content/examples/custom-domains.mdx), [database-per-tenant.mdx](../../website/content/examples/database-per-tenant.mdx), [developer-sandboxes.mdx](../../website/content/examples/developer-sandboxes.mdx), [feature-flags.mdx](../../website/content/examples/feature-flags.mdx), [index.mdx](../../website/content/examples/index.mdx), [multi-tier.mdx](../../website/content/examples/multi-tier.mdx), [preview-environments.mdx](../../website/content/examples/preview-environments.mdx)
- `website/content/pages` — [roadmap.mdx](../../website/content/pages/roadmap.mdx)
