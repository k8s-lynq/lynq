# 웹훅 인증서 계획 — cert-manager 선택화

cert-manager를 필수 의존성에서 뺀다. 새 설치는 오퍼레이터가 웹훅 인증서를 직접 관리하고(standalone), 기존 설치는 cert-manager를 유지하다가 원할 때 옮긴다. 확인할 동작은 [테스트케이스](webhook-certificate-test-cases.ko.md)에 있다. 1.3.0에 싣는다. 1.3.0에 예고했던 `hostOrUrl` 제거는 1.4.0으로 미뤘다.

## 설치별 동작

| 상황 | 결과 |
|---|---|
| 새로 설치 | standalone |
| 기존 Helm 설치를 값 변경 없이 업그레이드 | cert-manager 유지. 기존 웹훅 설정의 `cert-manager.io/inject-ca-from` 어노테이션을 `lookup`으로 감지한다 |
| `certManager.enabled=true` | cert-manager |
| `certManager.enabled=false` | standalone |
| Argo CD, `helm template` | 감지할 수 없어 standalone. 유지하려면 `true`를 명시한다 |
| Kustomize `config/default` | standalone. 유지하려면 cert-manager 오버레이를 쓴다 |
| 이미지만 교체 | 매니페스트가 그대로이므로 cert-manager 유지 |

## 오퍼레이터 동작

`internal/webhookcert`에 두고, 리더 여부와 상관없이 모든 replica에서 실행한다. 롤링 업데이트 중에는 옛 Pod가 리더라서 리더 전용이면 새 Pod가 준비되지 못한다.

```mermaid
flowchart TD
  A[시작 직후 + 10초마다] --> B[웹훅 설정에서 Service 이름 읽기]
  B --> C{Secret이 유효한가}
  C -- 없음·손상·만료 120일 전·DNS 불일치 --> D[발급 후 Secret 저장]
  C -- 유효 --> E
  D --> E[caBundle 2곳에 CA 추가]
  E --> F{쓰던 인증서가 있나}
  F -- 없음 --> G[바로 사용]
  F -- 있음 --> H[다음 주기에 교체]
```

| 항목 | 규칙 |
|---|---|
| 발급 | `client-go`의 `util/cert`. 유효기간 1년, 만료 120일 전 갱신. CA 개인키는 저장하지 않는다 |
| 첫 실행 | 주기를 기다리지 않고 바로 실행하고 바로 쓴다 |
| 교체 | 두 웹훅 설정에 새 CA가 있음을 다음 주기에 확인한 뒤 메모리의 인증서를 바꾼다 |
| `caBundle` | 기존 인증서를 CA 표시와 상관없이 모두 남기고 새 CA를 더한다. 해석할 수 없거나 만료된 것, 중복만 뺀다. 지금 차트의 cert-manager 인증서는 CA로 표시되지 않으므로 CA만 고르면 전환이 깨진다 |
| 쓰기 | `caBundle`만 strategic merge patch로 쓰고 `resourceVersion`으로 충돌을 막는다. 값이 같으면 쓰지 않는다 |
| 읽기 | 캐시 없이 `APIReader`로 읽는다. 캐시는 `list`·`watch` 권한이 필요하다 |
| Secret 소유 | 이름은 `{fullname}-webhook-cert`. cert-manager의 `-serving-cert`와 다르게 둔다. 만들 때 관리 라벨을 붙이고, 라벨 없는 Secret은 덮어쓰지 않고 오류를 낸다 |
| readiness | `/readyz`에 웹훅 서버의 `StartedChecker`를 더한다. cert-manager 방식에도 적용되므로 CHANGELOG에 적는다 |
| 관측 | 사용 중인 인증서의 만료 시각 메트릭 `lynq_webhook_cert_expiry_timestamp_seconds`와, 90일 미만이면 울리는 알림을 하나씩 둔다 |

### 플래그

| 플래그 | 값 |
|---|---|
| `--webhook-cert-secret` | Secret 이름. 이 플래그가 있으면 standalone |
| `--webhook-validating-config` | ValidatingWebhookConfiguration 이름 |
| `--webhook-mutating-config` | MutatingWebhookConfiguration 이름 |

Service 이름과 네임스페이스는 웹훅 설정의 `clientConfig.service`에서 읽고, Secret도 그 네임스페이스에 둔다. API 서버가 접속할 때 쓰는 값과 같다. 새 플래그가 없거나 기존 `--webhook-cert-path`가 함께 있으면 파일 인증서를 쓴다.

## 작업 순서

PR 하나에 모두 담아 1.3.0으로 함께 배포한다. `main`에 머지하면 문서 사이트와 Killercoda가 바로 바뀌므로, 머지한 직후 1.3.0을 태그한다.

### 오퍼레이터

- `internal/webhookcert`, `cmd/main.go`의 플래그, readiness, 메트릭과 알림
- 테스트케이스 A~F 중 Unit, Fake, envtest. B1~B9는 표 하나로 묶는다

### 배포

- **Helm**: `certManager.enabled`의 기본값을 `null`로 바꾸고 감지를 넣는다. `validateWebhook`의 강제 실패, `certManager.install`, `values-local.yaml`·`values-prod.yaml`의 `true`를 지운다. NOTES와 `Chart.yaml`의 안내를 고친다
- **RBAC**: 웹훅 설정 2개에 `get`·`patch`(`resourceNames`). Secret 권한은 이미 있다. G의 테스트를 함께 넣는다
- **Kustomize**: `config/default`에서 cert-manager와 `manager_webhook_patch.yaml`의 Secret 마운트를 빼고 플래그를 넣는다. 유지용 오버레이 `config/certmanager`는 Secret 마운트, `--webhook-cert-path`, `Certificate`를 더한다
- **문서 중 동작이 바뀌는 것**: `chart/CERT-MANAGER.md`의 직접 만든 인증서 항목을 지운다. 지금도 차트가 거부하는 설정이다
- **E2E**: 기본 스위트에서 cert-manager를 빼고 전환 job을 더한다

#### E2E

전환 job은 한 kind 클러스터에서 `test/e2e/webhook-migration.sh`를 실행한다. 전환하는 동안 LynqHub 쓰기를 계속 보내 x509 오류가 0회인지 본다. 롤백 구간은 합격 기준에서 뺀다. cainjector와 standalone Pod가 잠시 함께 있어 거부될 수 있다.

### 문서

설치, 업그레이드, 문제 해결, chart README, killercoda, 스크립트, 릴리스 노트 템플릿을 고친다.

## 사용자 마이그레이션

```bash
helm upgrade lynq lynq/lynq -n lynq-system --version 1.3.0 \
  -f lynq-values.yaml --set certManager.enabled=false
kubectl rollout status -n lynq-system deployment/lynq-controller-manager
# 다른 곳에서 쓰지 않을 때만, 마지막에 cert-manager 제거
```

- **중단**: 인증서 때문에 거부되는 쓰기는 없다. Pod를 교체하는 동안 짧은 연결 실패가 있을 수 있고 재시도하면 된다. 이미 배포된 리소스에는 영향이 없다.
- **cert-manager를 먼저 지웠다면**: 이전 릴리스의 `Certificate`를 해석하지 못해 업그레이드가 실패한다. cert-manager의 CRD만 다시 설치하고 위 명령을 실행한다.
- **`rbac.create=false`**: 전환 전에 웹훅 설정 권한을 직접 추가한다.
- **롤백**: 잠시 LynqHub와 LynqForm 쓰기가 거부될 수 있다.

## 범위 밖

- 사용자가 직접 만든 인증서. 필요하면 cert-manager를 쓴다.
- `webhook.port` 버그. 별도 작업이다.
