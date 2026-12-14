# Lynq 데이터소스 지원 검토 — MySQL, PostgreSQL, SQLite

**PostgreSQL과 SQLite 모두 MySQL과 동일한 LynqNode 수명주기를 제공할 수 있다.** Lynq가 DB에 요구하는 작업은 매 동기화 때 테이블 또는 뷰를 한 번 조회해 활성 행 전체를 반환하는 것이다. 같은 행이 들어오면 노드 생성·수정·삭제, 다중 LynqForm, 롤아웃, 상태와 메트릭은 같은 컨트롤러가 처리한다. PostgreSQL은 기존 서버 접속 모델도 유지할 수 있다. SQLite는 운영자가 제공한 파일을 오퍼레이터 Pod에서 읽을 수 있을 때 같은 결과를 제공한다.

조사 기준은 저장소 커밋 `ea3c1623`이다. **조사 당시 운영 데이터소스는 MySQL 하나**였다. PostgreSQL은 팩터리에 미구현 분기만 있었고 SQLite는 운영 어댑터가 없었다. 브라우저 플레이그라운드에서는 이미 SQLite로 예제 데이터를 조회한다. 아래 ‘가능’은 새 어댑터 구현 후의 판정이다. [API 타입](../../api/v1/lynqhub_types.go) · [팩터리](../../internal/datasource/interface.go) · [브라우저 SQLite](../../website/lib/sim/sqlite.ts)

## 구현 결과

현재 작업 트리에서는 세 데이터소스를 같은 LynqHub API로 선택할 수 있다. PostgreSQL은 lib/pq를 통해 접속하며 기본 TLS 모드는 verify-full이다. SQLite는 manager에 마운트한 네임스페이스 디렉터리의 파일을 modernc.org/sqlite로 읽는다. 동일한 파일 이름으로 스냅샷을 교체한 경우 다음 동기화에서 다시 연다. [PostgreSQL 예제](../../examples/datasources/postgresql.yaml) · [SQLite 예제](../../examples/datasources/sqlite.yaml) · [연결 및 마운트 가이드](../../website/content/docs/guides/datasource.mdx)

세 DB의 Ginkgo 목록에서 동일한 114개 시나리오를 확인했다. Kubernetes 1.34 Kind 실클러스터에서 데이터소스 시나리오 5개가 MySQL, PostgreSQL, SQLite 각각 통과했다. SQLite는 영구 볼륨을 사용하는 최종 구성에서 controller-manager 재시작 후 노드 준비 상태 유지와 후속 롤아웃 완료까지 검증해 7개가 통과했다. DB별 114개 전체 조합은 로컬에서 실행하지 않았다. 전체 스위트는 `make test-e2e-all`로 재현할 수 있다. CI는 기존 8개 그룹과 Kubernetes 3개 버전을 세 DB에 모두 적용한다. [테스트 실행 안내](../../CONTRIBUTING.md) · [CI 구성](../../.github/workflows/test-e2e.yml)

## 기능별 비교

| 기능 | MySQL | PostgreSQL | SQLite |
|---|---|---|---|
| 운영 LynqHub 생성·연결, 조사 당시 | 지원. 기본 포트 3306 | 미지원. CRD에서 거절 | 미지원. CRD에서 거절 |
| 테이블·뷰를 주기적으로 SELECT | 지원 | 가능. database 안의 schema와 relation 지정 | 가능. Pod가 읽을 수 있는 파일의 테이블·뷰 지정 |
| uid·activate·선택적 hostOrUrl·extraValueMappings | 지원. 컬럼을 위치 순으로 읽음 | 가능. native boolean과 텍스트를 구분 | 가능. 같은 컬럼에도 행마다 저장 타입이 다를 수 있음 |
| NULL 및 템플릿 값 | SQL NULL은 빈 문자열 | 동일 규칙 가능. 숫자·시각·JSONB 등의 표기 확인 필요 | 동일 규칙 가능. INTEGER·REAL·TEXT·BLOB 구분 필요 |
| 뷰로 JOIN·필터·집계·파생 필드 제공 | 지원 | 가능. MySQL 뷰 DDL은 변환 필요 | 가능. 날짜 표현·함수·문자열 결합식 변환 필요 |
| 노드 생성·변경, 비활성화·삭제에 따른 GC | 지원 | 같은 활성 UID 집합이면 가능 | 같은 활성 UID 집합이면 가능 |
| 여러 Form, maxSkew, SSA·충돌·의존성·Retain, 상태·이벤트·메트릭 | 지원 | 공통 컨트롤러로 가능 | 공통 컨트롤러로 가능 |
| Hub 단위 연결 재사용·재설정·해제 | 지원. 설정·암호 변경 시 교체 | 가능. TLS 설정과 Secret 교체도 식별 | 가능. 파일 경로가 같아도 파일 자체를 교체하면 재열기 필요 |
| 시간 제한·실패 후 재시도 | 연결 확인 5초, 조회 10초~2분 | 동일 예산 가능. 연결·쿼리 취소 검증 필요 | 동일 예산 가능. 파일 잠금 대기도 조회 기한 안에 종료해야 함 |
| 원격 주소·DB 사용자·암호 Secret | 지원 | 가능 | **엔진 자체로 불가.** 파일 접근 권한으로 운영 |
| 서버 인증 TLS·테이블/뷰별 SELECT 권한 | 엔진 지원. 현재 Hub에 TLS 옵션 없음 | 엔진 지원. TLS 모드·CA·접속 역할 설계 필요 | **엔진 자체로 불가.** 파일을 읽는 주체는 같은 파일의 다른 테이블도 읽을 수 있음 |
| 다른 Pod·노드에 있는 애플리케이션의 변경 추적 | 서버에 접속해 폴링 | 서버에 접속해 폴링 가능 | 조건부. live WAL은 같은 호스트에서 파일과 공유 메모리에 접근해야 함. 다른 노드로는 일관된 스냅샷 배포 가능 |
| DB 서버 없는 단일 파일을 직접 열어 조회 | 일반 서버 어댑터로 불가 | 일반 서버 어댑터로 불가 | 기본 사용 방식 |
| DBMS 전용 SQL·자료형을 수정 없이 이전 | MySQL 문법 기준 | 불가. 쿼리 생성과 뷰 정의를 분리해 변환 | 불가. 타입·함수·이름 해석 차이까지 확인 |
| CSV/JSON 기반 lynq render, 대시보드, 플레이그라운드 | CLI는 오프라인. 대시보드는 MySQL 상세 표시 | CLI 렌더 재사용 가능. 대시보드 연결 정보 추가 필요. 브라우저는 PostgreSQL 방언 검증 불가 | CLI 렌더 재사용 가능. 대시보드 파일 소스 표시 필요. 브라우저 실행은 Pod 파일 권한·잠금 검증을 대신할 수 없음 |

현재 공개 API에는 풀 크기 필드가 없다. MySQL 내부 기본값은 최대 연결 3개, 유휴 2개, 수명 5분이다. 조회 기한은 syncInterval을 10초~2분 사이로 제한한다. 조회 실패 시 컨트롤러는 `DatabaseQueryFailed` 이벤트를 기록하고 상태 카운터를 0으로 갱신한 뒤 반환한다. 이때 기존 노드는 보존된다. 반대로 **성공한 조회가 활성 행 0개를 반환하면 기존 노드는 정리 대상**이다. 따라서 권한·파일 열기·컬럼 매핑·행 순회 오류를 빈 성공으로 바꾸면 안 된다. [MySQL 어댑터](../../internal/datasource/mysql.go) · [연결 풀](../../internal/datasource/pool.go) · [Hub 동기화](../../internal/controller/lynqhub_controller.go)

## DBMS 고유 기능과 Lynq에서의 가치

‘고유’의 비교 범위는 세 엔진의 기본 배포판이다. 외부 서비스나 확장을 붙이면 달성할 수 있는 결과와 해당 DBMS만 제공하는 인터페이스를 구별했다. 현재 Lynq가 아래 기능을 자동으로 사용하지는 않는다.

| DBMS | 고유하거나 차별화되는 기능 | 다른 DB에서 가능한 대안 | Lynq 적용 판단 |
|---|---|---|---|
| MySQL | binary log의 row event와 GTID를 이용한 변경 추적 | PostgreSQL에도 logical decoding과 LSN이 있다. SQLite 기본 엔진엔 원격 소비용 복제 스트림이 없다 | 변경 데이터 캡처(CDC) 자체는 MySQL 고유 기능이 아니다. binlog 소비에는 권한·보존기간·재시작 위치 관리가 필요하다. JOIN 뷰나 시간 조건의 결과 변화를 복원하려면 전체 조회도 필요하다. [MySQL binary log](https://dev.mysql.com/doc/refman/8.4/en/binary-log.html) · [PostgreSQL logical decoding](https://www.postgresql.org/docs/current/logicaldecoding-explanation.html) |
| MySQL | Event Scheduler가 DB 서버 안에서 주기적으로 SQL 실행 | PostgreSQL은 확장 또는 외부 스케줄러, SQLite는 호스트 프로세스로 실행 가능 | 고객이 비싼 집계를 미리 테이블에 저장할 때 유용하다. Lynq의 읽기 전용 역할과 syncInterval은 그대로 사용한다. [Event Scheduler](https://dev.mysql.com/doc/refman/8.4/en/events-overview.html) |
| PostgreSQL | LISTEN/NOTIFY로 커밋된 변경을 대기 중인 세션에 통지 | MySQL은 binlog 소비 등 별도 경로, SQLite update hook은 해당 연결에 국한 | 낮은 지연이 필요하면 알림을 ‘재조회’ 신호로 쓸 수 있다. 전용 세션, 초기 조회, 재연결 후 재동기화와 정기 폴링이 필요하다. 시간 경과만으로 바뀌는 뷰에는 쓰기 알림이 없다. [NOTIFY](https://www.postgresql.org/docs/current/sql-notify.html) |
| PostgreSQL | 테이블에 RLS 정책 적용, 기본 materialized view와 REFRESH 제공 | MySQL은 권한을 제한한 뷰와 집계 테이블, SQLite는 필터 뷰·집계 테이블 또는 별도 파일로 유사 결과 제공 | RLS는 Hub 역할이 볼 행을 제한한다. 역할·정책 변경으로 행이 안 보이면 다음 성공 조회에서 GC될 수 있다. Materialized view의 최신성은 사용자 측 REFRESH 주기에 달려 있다. [행 보안](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) · [Materialized views](https://www.postgresql.org/docs/current/rules-materializedviews.html) |
| SQLite | 서버 없이 파일을 직접 읽고 Online Backup API로 일관된 독립 파일 생성 | 서버형 DB도 백업·복제 가능하지만 데이터 디렉터리를 SQL 클라이언트에서 직접 열 수 없음 | 읽기 전용 데이터셋 전달에 적합하다. 운영 중인 WAL DB의 본파일만 복사하면 커밋된 변경이 누락될 수 있다. [Backup API](https://sqlite.org/backup.html) · [WAL](https://sqlite.org/wal.html) |
| SQLite | PRAGMA data_version으로 동일 연결에서 다른 연결의 커밋 감지. update hook은 연결 내부 콜백 | 서버형 DB는 알림·로그 또는 폴링 사용 | data_version은 변경 행이나 테이블을 알려주지 않는다. 풀에서 바뀐 연결끼리 비교할 수 없고, 시간 기반 뷰의 결과나 LynqForm 수정은 DB 커밋 없이도 달라진다. 이를 근거로 전체 동기화를 생략하면 안 된다. [data_version](https://sqlite.org/pragma.html#pragma_data_version) · [update hook](https://www.sqlite.org/c3ref/update_hook.html) |

## 어댑터 기여 가이드에서 채택할 부분과 수정할 부분

지정된 가이드의 기본 경로인 `QueryNodes(ctx, QueryConfig)`·`Close()` 구현 → 팩터리 등록 → API 타입 → 컨트롤러 설정·Secret 해석 → 테스트·문서화는 유효하다. 아래 항목은 가이드와 현재 운영 코드가 달라서 구현 기준을 명시해야 한다. [기여 가이드](../../website/content/docs/contribute/datasource-adapter.mdx)

| 가이드 예제 | 현재 동작과 설계에 미치는 영향 |
|---|---|
| hostOrUrl 필수, 빈 값이면 활성 행도 제외 | 실제 필수 매핑은 uid와 activate 두 개다. valueMappings.hostOrUrl과 자동 템플릿 변수 .hostOrUrl·.host는 v1.1.11에서 deprecated 처리됐고 v1.4.0에서 제거 예정이다. 제거 전에는 기존 매핑을 선택적으로 읽는다. 신규 예제는 extraValueMappings와 toHost()를 사용한다. [변경 이력](../../CHANGELOG.md#1111---2025-11-17) 예제 필터를 복사하면 URL 없는 기존 활성 행이 사라져 GC될 수 있다. |
| 최대 연결 25개, 유휴 5개, Go 1.22+ | 실제 기본값 3·2·5분과 모듈의 Go 1.24.0 지시문을 기준으로 한다. 새 드라이버의 최소 Go 버전을 확인하고 고정한다. |
| PostgreSQL 예제의 개별 SELECT 생성과 NULL 처리 | 현재 MySQL은 query.NewPlan으로 선택 필드와 추가 키 순서를 고정하고 sql.NullString으로 모든 컬럼을 읽는다. 같은 컬럼을 여러 변수에 연결하는 경우까지 기존 순서·빈 값 의미를 보존한다. |
| 문자열로 DSN 조립, PostgreSQL sslmode=disable | 구조화된 접속 설정과 Secret을 사용한다. TLS 인증이 필요한 운영 환경은 CA와 호스트 이름 검증을 지원해야 한다. DB명·암호 특수문자도 테스트한다. |
| 공통 인터페이스와 팩터리에 집중 | 실제 경로에는 webhook, 두 CRD 배포본, 풀 fingerprint, WASM의 query.ForHub, 대시보드 타입과 뷰, E2E의 MySQL 전용 분기도 있다. |

근거는 [조회 계획](../../internal/datasource/query/query.go), [활성 판정](../../internal/render/render.go), [webhook](../../internal/webhook/v1/lynqhub_webhook.go), [go.mod](../../go.mod), [PostgreSQL TLS 검증](https://www.postgresql.org/docs/current/libpq-ssl.html)에서 확인할 수 있다.

## 구현할 때 결과가 달라지는 경계

**식별자와 스키마.** 현재 Plan.SQL은 컬럼을 백틱으로 감싸고 테이블 문자열은 그대로 붙인다. PostgreSQL은 큰따옴표로 식별자를 인용하고, 인용하지 않은 이름은 소문자로 접는다. PostgreSQL에는 schema와 table을 별도 필드로 두고 각각 인용하는 편이 안전하다. MySQL의 기존 database.table 사용 여부를 점검해 호환 경로를 유지한다. 세 엔진 모두 컬럼과 테이블은 식별자로 취급하고 내부 인용 문자를 이스케이프한다. SQLite에서는 존재하지 않는 큰따옴표 컬럼이 문자열 리터럴로 처리되는 빌드가 있어 테이블 별칭으로 컬럼을 한정하거나 이 호환 모드를 끄고 검증한다. [MySQL 식별자](https://dev.mysql.com/doc/refman/8.4/en/identifiers.html) · [PostgreSQL 이름 규칙](https://www.postgresql.org/docs/current/sql-syntax-lexical.html) · [SQLite 인용 규칙](https://sqlite.org/quirks.html)

**활성 값과 자료형.** render.IsActive가 수용하는 문자열은 정확히 `1, true, TRUE, True, yes, YES, Yes`다. PostgreSQL boolean은 드라이버에서 받은 실제 타입을 확인해 참/거짓을 변환한다. 텍스트 컬럼의 임의 값까지 활성으로 확대하면 기존 MySQL과 결과가 달라진다. SQLite는 정수 0/1과 텍스트를 모두 검증한다. 세 엔진에 걸쳐 선행 0이 있는 UID는 텍스트로 제공하고 NULL·빈 UID·중복 UID를 점검한다. 현재 desired 맵은 (Form, UID)를 키로 써서 중복 행이 겹친다. SELECT에 정렬이 없어 어느 행이 남을지에 의존하면 안 된다. [활성 판정](../../internal/render/render.go) · [desired 키](../../internal/controller/lynqhub_controller.go) · [SQLite 자료형](https://sqlite.org/datatype3.html)

**템플릿에 전달하는 문자열.** 날짜·시간대, 고정소수점의 자릿수, JSON의 키 순서·공백, 바이너리는 같은 논리 값도 드라이버에 따라 바이트 표현이 다르다. 이 값이 이름이나 주석에 쓰이면 DB 이전이 Kubernetes 리소스 변경으로 이어진다. 정확한 형식이 필요한 필드는 사용자가 뷰에서 UTC 문자열·명시적 소수 자릿수·텍스트 인코딩으로 투영하고, 샘플별 렌더 결과를 비교한다. 기존 가이드의 CASE·JOIN·GROUP BY는 재사용할 수 있고 IF·NOW()·DESCRIBE와 boolean 비교는 DB별 예제가 필요하다. [기존 뷰 예제](../../website/content/docs/guides/mysql-views.mdx)

**SQLite 파일 제공 방식.** 첫 지원 범위로 운영자가 미리 마운트한 디렉터리의 지정 DB를 mode=ro로 여는 방식을 권한다. 차트에 이미 manager.volumes와 manager.volumeMounts가 있다. 네임스페이스별 Hub 작성자가 공용 manager의 임의 파일이나 다른 팀의 DB를 선택하지 못하게 허용된 볼륨·데이터셋 식별자를 네임스페이스 권한과 연결한다. 디렉터리 이탈·심볼릭 링크·사용자 URI 옵션을 차단하고, 누락 파일을 새로 만들지 않는다. DB 계정 없는 SQLite에서 SELECT 권한만 담은 뷰는 파일 자체의 접근 경계가 될 수 없다. [차트](../../chart/templates/deployment.yaml) · [SQLite URI](https://sqlite.org/uri.html) · [SQLite 권한 모델](https://sqlite.org/omitted.html)

- **갱신 중인 파일**은 같은 호스트에서 잠금·공유 메모리가 동작하는 파일시스템을 사용한다. WAL의 읽기 전용 연결은 읽을 수 있는 기존 -wal·-shm 파일 또는 이를 만들 수 있는 디렉터리 등 전제조건이 있다. 파일 하나만 subPath로 마운트하면 동반 파일을 볼 수 없다. writer가 있는 DB에 immutable=1을 사용하면 변경 감지와 잠금이 생략된다. 잠금 오류·권한 오류는 조회 실패로 처리한다. [WAL 읽기 전용 조건](https://sqlite.org/wal.html#read_only_databases) · [immutable 옵션](https://sqlite.org/uri.html)
- **배포형 스냅샷**은 완성된 독립 파일을 버전별로 제공하고 Hub가 새 버전을 열도록 한다. 같은 경로를 교체하면 기존 열린 연결이 이전 파일을 계속 읽을 수 있다. manager 재시작이나 리더 이동 시에도 동일한 버전을 열 수 있어야 한다. 라이브 파일과 스냅샷은 최신성 보장이 다르므로 운영 예제를 분리한다. [Online Backup](https://sqlite.org/backup.html) · [파일 이름 변경과 열린 연결](https://sqlite.org/howtocorrupt.html)

## 실측과 인수 조건

동일한 논리 행 `(uid='a', active=true, extra=NULL)`을 만든 뒤 각 엔진에서 뷰를 조회했다. 서버는 외부 포트 없는 임시 컨테이너, SQLite는 로컬 임시 파일을 사용했다.

| 엔진 | 직접 확인한 결과 | 해석 |
|---|---|---|
| MySQL 8.4.13 | mysql 클라이언트에 a, 1, NULL 출력 | 현재 기준 데이터 |
| PostgreSQL 17.12 | public.feed에서 큰따옴표로 지정한 컬럼 조회 성공. psql은 boolean을 t로 표시 | psql 표기와 Go 드라이버 반환형은 별도 검증 대상 |
| SQLite 3.54.1 | WAL 파일에 별도 읽기 전용 연결로 뷰 조회 성공. writer가 1→0으로 커밋한 뒤 reader에 반영. data_version 변경. 쓰기 및 누락 파일 열기 실패 | 같은 호스트에서 라이브 폴링 가능. 이 실험은 읽기 전용 볼륨·노드 이동까지 보장하지 않음 |
| SQLite 3.54.1 | 존재하지 않는 컬럼을 큰따옴표로만 지정하면 컬럼명 자체가 값으로 반환됨. 테이블 별칭으로 한정하면 오류 | 잘못된 activate 매핑이 전체 비활성으로 해석되는 회귀 사례에 포함 |

**릴리스 기준은 세 DB의 동일 입력이 동일한 노드와 리소스를 만들고, 실패한 조회가 기존 노드를 보존하는 것이다.** 위 실측은 DB 엔진 수준이다. 신규 Go 어댑터, Kubernetes E2E, 볼륨 드라이버별 잠금·성능은 구현 후 다음 순서로 검증한다.

1. **API와 드라이버.** 기존 mysql YAML의 기본값과 동작을 보존하면서 type과 일치하는 설정 블록 하나만 허용한다. PostgreSQL은 host·port(5432)·database·schema·table·username·passwordRef, SQLite는 허용된 데이터셋·table을 대상으로 한다. Secret 키 누락도 명확한 오류로 처리한다. config 및 chart의 CRD와 deepcopy를 함께 생성하고 webhook이 꺼진 설치도 검증한다. Go 드라이버 후보는 pgx/v5/stdlib과 modernc.org/sqlite다. 기존 CGO_ENABLED=0 및 출시 대상 아키텍처, 모듈의 Go 버전과 호환되는 버전을 실제 빌드해 고정한다. [Dockerfile](../../Dockerfile) · [pgx 표준 드라이버](https://pkg.go.dev/github.com/jackc/pgx/v5/stdlib) · [pure-Go SQLite](https://pkg.go.dev/modernc.org/sqlite)
2. **조회 계약.** driver 없는 query 패키지에 방언별 식별자 처리를 두고 Row 매핑·활성 판정은 공유한다. 세 DB에서 reserved word·대소문자·한정 이름·없는 컬럼, NULL, 7개 활성 문자열과 비활성 값, native boolean, URL 없는 행, 같은 컬럼의 복수 매핑, 숫자·시간·JSON을 검사한다. 출력은 UID별 NodeRow와 렌더된 리소스까지 비교한다. [공유 조회 계획](../../internal/datasource/query/query.go) · [WASM 진입점](../../cmd/playground-wasm/main.go)
3. **운영 수명주기.** 두 활성 행과 두 Form에서 노드 4개 생성 → 추가 값 변경 → 한 행 비활성화 시 2개 유지 → 마지막 행 삭제 후 0개를 세 엔진에서 확인한다. 도중에 서버 중단·권한 제거·SQLite 잠금/파일 누락을 넣어 DatabaseQueryFailed와 기존 노드 보존을 검증한다. 자격 증명 교체, 파일 버전 변경, Hub 삭제 후 핸들 해제, 다중 Hub 격리, 리더 이동과 재시도도 포함한다.
4. **지원 표면.** E2E 도우미의 MySQL 구체 타입 단언과 테스트 안의 MySQL YAML을 교체하고 세 DB에서 핵심 시나리오를 실행한다. 기존 CI는 Kubernetes 버전과 테스트 그룹을 축으로 사용한다. 대시보드 목록·상세 화면, 샘플, 뷰 가이드, 웹 플레이그라운드와 기여 가이드를 함께 맞춘다. CLI의 오프라인 렌더 입력은 재사용한다. [E2E 어댑터](../../test/e2e/datasource_test_adapter.go) · [동기화 테스트](../../test/e2e/datasource_e2e_test.go) · [CI](../../.github/workflows/test-e2e.yml) · [Hub 상세 화면](../../dashboard/ui/src/pages/HubDetail.tsx) · [CLI](../../cmd/lynq/main.go)

우선순위는 공통 조회 계약과 PostgreSQL 서버 어댑터, SQLite의 읽기 전용 파일·배포 모델 순이다. DBMS 고유 기능은 독립적으로 도입할 수 있다. 세 엔진의 기본 지원에 CDC나 알림 채널을 요구할 이유는 없다.
