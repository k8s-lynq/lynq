# 웹훅 인증서 테스트케이스 — cert-manager 선택화

cert-manager 없이 오퍼레이터가 웹훅 인증서를 발급·갱신하고 `caBundle`을 주입할 때 지켜야 할 동작이다. 설계는 [계획](webhook-certificate-plan.ko.md)에 있다. cert-manager, External Secrets, Cilium 등 10개 프로젝트의 테스트와 장애 이슈에서 모았고, 출처가 **Lynq**인 항목은 이 저장소의 코드와 전환 방식에서 끌어냈다.

- **등급**: **필수**는 1.3.0 출시 전에 통과해야 한다. **권장**은 같은 PR에서 넣되 출시를 막지 않는다. **수동**은 CI 밖에서 한 번 확인한다.
- **수준**: Unit, Fake(fake client), envtest, 렌더(`helm template`·`kustomize build`), E2E(kind, CI에서만).
- 외부 프로젝트의 테스트는 동작만 참고한다. 코드는 옮기지 않는다.

## A. 발급

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| A1 | Secret이 없음 → 인증서를 발급하고 Secret을 만든다 | 필수 | Fake | [knative], [cnpg] |
| A2 | 유효한 Secret이 있음 → 그대로 쓰고 API 쓰기는 0회 | 필수 | Fake | [knative], [cnpg] |
| A3 | `caBundle`만 신뢰하는 클라이언트가 `<service>.<namespace>.svc`로 접속 → TLS 성공 | 필수 | Unit | [ingress-certs], [eck-webhook], [k8s-client] |
| A4 | 다른 이름으로 접속 → TLS 거부 | 필수 | Unit | [cnpg-certs] |
| A5 | `caBundle`에 개인키나 이전 서버 인증서가 섞이지 않고 CA만 추가한다. `client-go`는 서버 인증서와 CA를 한 PEM으로 이어서 돌려준다 | 권장 | Unit | [cnpg#9817] |
| A6 | 서버 인증서는 CA가 아니고 용도가 ServerAuth다 | 권장 | Unit | [opa] |
| A7 | Secret에 CA 개인키가 없고, 로그와 이벤트에 개인키가 나오지 않는다 | 필수 | Unit | Lynq |
| A8 | 릴리스 이름·네임스페이스·`fullnameOverride`를 바꿈 → 웹훅 설정이 가리키는 Service에서 DNS 이름을 읽으므로 그에 맞다 | 필수 | Unit | [kyverno-dns] |

## B. 손상된 Secret 복구

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| B1 | 데이터가 nil이거나, 인증서·키·CA 중 하나가 없거나 비어 있음 → 재발급 | 필수 | Unit | [knative], [cm-authority], [opa] |
| B2 | PEM을 해석할 수 없음 → 재발급, panic 없음 | 필수 | Unit | [cm-authority], [eck-ca] |
| B3 | 인증서와 개인키가 서로 맞지 않음 → 재발급 | 필수 | Unit | [eck-ca] |
| B4 | 서버 인증서를 서명한 CA가 저장된 CA와 다름 → 재발급 | 필수 | Unit | [cnpg], [opa] |
| B5 | CA 자리의 인증서가 CA가 아님 → 재발급 | 권장 | Unit | [cm-authority] |
| B6 | 만료됨 → 재발급 | 필수 | Unit | [cm-authority], [opa] |
| B7 | 유효 시작 시각이 미래임 → 재발급 | 권장 | Unit | [eck-ca] |
| B8 | DNS 이름이 현재 Service와 다름 → 재발급 | 필수 | Unit | [cnpg-certs] |
| B9 | PEM 끝에 빈 줄이 있음 → 유효하다고 본다 | 권장 | Unit | [cnpg-certs] |
| B10 | 실행 중 Secret을 삭제함 → 다시 만들고, 그동안 웹훅은 계속 응답한다 | 필수 | envtest | [cm-integration] |
| B11 | 실행 중 Secret을 망가뜨림 → 마지막 정상 인증서로 응답하면서 복구한다 | 필수 | Fake | [cm-authority] |
| B12 | 같은 이름의 Secret에 Lynq의 관리 라벨이 없음 → 내용이 깨졌어도 덮어쓰지 않고 오류를 낸다 | 필수 | Fake | [kyverno-renewer] |

## C. 갱신

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| C1 | 갱신 시점 1분 전 → 그대로, 1분 후 → 갱신 | 필수 | Unit | [cm-authority] |
| C2 | 노드 절전 등으로 갱신 시각을 지나침 → 깨어난 뒤 바로 갱신 | 권장 | Unit | [cm-dynamic] |
| C3 | 방금 발급한 인증서는 갱신 대상이 아니다. 유효기간이 갱신 구간보다 짧으면 무한 재발급에 빠진다 | 필수 | Unit | [opa#596] |
| C4 | 새 CA가 `caBundle`에 들어간 것을 확인하기 전에는 새 인증서를 쓰지 않는다 | 필수 | Fake | [kyverno-renewer], [opa#13] |
| C5 | 웹훅 설정 2개 중 하나만 갱신됨 → 아직 새 인증서를 쓰지 않는다 | 필수 | Fake | Lynq |
| C6 | 갱신 직후 옛 인증서와 새 인증서가 모두 `caBundle`로 검증된다 | 필수 | Unit | [opa#613] |
| C7 | 새 CA를 게시하지 못한 채 옛 인증서가 만료됨 → 오류를 남기고 계속 재시도한다 | 권장 | Fake | [kyverno-renewer] |
| C8 | 갱신 중 API 오류가 반복됨 → 옛 인증서로 응답하다가 성공하면 교체한다 | 필수 | Fake | [cm-dynamic] |
| C9 | 변화 없이 여러 주기가 지남 → 인증서도 API 객체도 바뀌지 않는다 | 필수 | Fake | [cm-dynamic] |
| C10 | 10회 연속 갱신 → `caBundle`이 계속 커지지 않는다 | 필수 | Fake | [cm-dynamic], Lynq |
| C11 | Secret을 쓴 직후나 `caBundle`을 쓴 직후 프로세스가 죽음 → 재시작하면 정상 상태가 된다 | 필수 | Fake | Lynq |

## D. caBundle 주입

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| D1 | 빈 `caBundle` → Validating·Mutating의 웹훅 4개 모두 채운다 | 필수 | envtest | [ingress] |
| D2 | 기존 인증서가 있음 → 유지하고 추가하며, 중복과 만료된 것만 뺀다 | 필수 | Unit | [cm-bundle] |
| D3 | 기존 값이 깨진 PEM임 → 버리고 복구한다. API 서버는 이 값을 저장할 때 검사하지 않고 호출할 때 실패한다 | 필수 | Unit | [k8s-client] |
| D4 | 값이 이미 맞음 → `resourceVersion`이 그대로다 | 필수 | envtest | [eso] |
| D5 | `rules`, `failurePolicy`, 라벨, 어노테이션은 바뀌지 않는다 | 필수 | envtest | [eck-webhook] |
| D6 | 오퍼레이터는 `caBundle` 필드만 소유하고, 이후 Helm의 server-side apply가 충돌하지 않는다. 처음 검토할 때 envtest(1.33)에서 확인했다 | 필수 | envtest | [eck#9631], [opa#118] |
| D7 | 쓰기 충돌 → 다시 읽고 재시도하며, 다른 replica가 넣은 CA를 잃지 않는다 | 필수 | Fake | [istio], [keda#5542] |
| D8 | 웹훅 설정이 없음 → 만들지 않고 오류를 내며, 생기면 자동으로 주입한다 | 필수 | Fake | [istio], [ingress] |
| D9 | 누군가 `caBundle`을 비우거나 덮어씀 → 다음 주기에 복구한다 | 필수 | envtest | [opa] |
| D10 | 다른 제품의 웹훅 설정은 건드리지 않는다 | 필수 | envtest | [eso], [istio] |
| D11 | 이름이 같고 키가 다른 CA 2개가 함께 있음 → 양쪽 인증서를 모두 검증한다. `client-go`의 CA 이름은 초 단위라 겹칠 수 있다 | 권장 | Unit | Lynq |
| D12 | 기존 인증서가 CA로 표시되지 않은 자체 서명 인증서임(지금 차트가 만드는 것) → 버리지 않고 유지한다 | 필수 | Unit | Lynq |

## E. 응답과 readiness

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| E1 | 인증서가 아직 없음 → TLS 오류를 내고 `/readyz`는 실패, 프로세스는 유지 | 필수 | Unit | [cm-dynamic] |
| E2 | 인증서를 읽고 CA 주입을 확인함 → `/readyz` 성공 | 필수 | envtest | [eso#6679] |
| E3 | 준비된 뒤 API 서버가 잠시 끊김 → `/readyz`는 계속 성공 | 필수 | Fake | Lynq |
| E4 | 교체 중 동시 접속 → 경합이 없고(`-race`) 새 연결은 새 인증서를 받는다 | 필수 | Unit | [cilium-server], Lynq |
| E5 | 매니저를 종료함 → goroutine이 남지 않는다 | 권장 | Unit | [cilium-watcher] |
| E6 | 새 플래그가 없거나 `--webhook-cert-path`가 함께 있음 → 파일 인증서를 쓰고 Secret과 `caBundle`을 건드리지 않는다 | 필수 | Unit | Lynq |
| E7 | 새 방식에서도 HTTP/2 비활성화가 유지된다 | 권장 | Unit | [eso-tls] |
| E8 | 프로세스가 시작되고 유효한 Secret이 있음 → 주기를 기다리지 않고 바로 응답한다 | 필수 | Fake | Lynq |
| E9 | 인증서를 교체함 → 만료 시각 메트릭이 새 값으로 바뀐다 | 권장 | Unit | Lynq |

E4와 C6은 **매번 새로 연결해서** 확인한다. API 서버는 웹훅 연결을 재사용하므로, 이미 열린 연결로 시험하면 깨진 인증서도 통과할 수 있다.

## F. 여러 replica와 리더 선출

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| F1 | 매니저 2개, 리더 선출 켬 → 리더가 아닌 쪽도 인증서 루프를 실행한다 | 필수 | envtest | [cm-integration] |
| F2 | 2개가 동시에 처음 발급 → 같은 Secret으로 모이고 양쪽 모두 신뢰받는다 | 필수 | envtest | [opa#44] |
| F3 | 2개가 동시에 갱신 → F2와 같다 | 필수 | Fake | [opa#44] |
| F4 | 교체 시점이 서로 다름 → 그동안 어느 쪽으로 가도 성공한다 | 필수 | Fake | [opa#50], [opa#613] |
| F5 | 옛 버전 Pod가 리더인 롤링 업데이트 → 새 Pod가 스스로 CA를 주입하고 Ready가 된다 | 필수 | E2E | Lynq |

## G. 권한

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| G1 | 지정한 웹훅 설정 2개에 `get`·`patch`만 있음 → 정상 동작. 캐시 클라이언트로 읽으면 `list`·`watch`가 필요해 실패한다 | 필수 | envtest | [kueue#12836], Lynq |
| G2 | 그 권한으로 다른 웹훅 설정을 수정함 → 403 | 필수 | envtest | [kueue#12836] |
| G3 | 권한이 없음(`rbac.create=false`) → 필요한 권한을 알리는 오류를 내고 `/readyz`는 실패 | 필수 | envtest | Lynq |
| G4 | `restricted` Pod Security에서 실행되고 파일을 쓰지 않는다 | 권장 | E2E | Lynq |

## H. Helm과 Kustomize 렌더링

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| H1 | 값 없음 → cert-manager 객체·어노테이션·인증서 볼륨이 없고 새 플래그가 있다 | 필수 | 렌더 | Lynq |
| H2 | `certManager.enabled=true` → 웹훅 관련 출력이 1.2.1과 같다 | 필수 | 렌더 | Lynq |
| H3 | `false` → H1과 같다. `--set-string`으로 준 `"false"`도 같다 | 필수 | 렌더 | Lynq |
| H4 | 값 없음 + 기존 설치에 cert-manager 어노테이션이 있음 → cert-manager 유지 | 필수 | E2E | Lynq |
| H5 | 전환을 마친 뒤 값 없이 다시 업그레이드 → standalone 유지 | 필수 | E2E | Lynq |
| H6 | cert-manager CRD가 없는 클러스터 → `lookup` 때문에 실패하지 않는다 | 필수 | E2E | Lynq |
| H7 | 1.2.1에서 `--reuse-values`로 업그레이드 → 렌더 오류 없이 cert-manager 유지 | 필수 | E2E | Lynq |
| H8 | `helm upgrade`를 반복함 → 인증서가 바뀌지 않는다 | 필수 | E2E | [cilium-helm] |
| H9 | 이름을 바꿔 설치함 → 플래그, RBAC `resourceNames`, 웹훅 설정 이름이 모두 일치 | 필수 | 렌더 | [cnpg#10405] |
| H10 | `kustomize build config/default` → cert-manager 객체와 **Secret 볼륨·마운트**가 없음. 유지용 오버레이 → 둘 다 있음 | 필수 | 렌더 | Lynq |
| H11 | `webhook.port`를 9443이 아닌 값으로 설정 → 웹훅이 동작한다. 기존 버그이며 별도 작업에서 다룬다 | 권장 | 렌더 | [eso#1306] |

## I. 설치와 전환

Pod를 교체하는 동안의 짧은 연결 실패(`connection refused` 등)는 허용한다. 종료 직후의 Pod로 요청이 갈 수 있고(`test/e2e/e2e_suite_test.go`), 이미 배포된 1.2.1의 종료 동작은 바꿀 수 없다. 합격 기준은 인증서(x509) 오류 0회다.

Helm을 쓰는 E2E(H4~H8, I2~I6, I11, I14)는 한 클러스터에서 이어지는 스크립트 하나로 실행한다. 순서는 [계획](webhook-certificate-plan.ko.md#e2e)에 있다.

| ID | 조건 → 기대 결과 | 등급 | 수준 | 출처 |
|---|---|---|---|---|
| I1 | cert-manager 없이 새로 설치 → 올바른 LynqHub는 저장, 잘못된 것은 거부, 기본값 적용 | 필수 | E2E | Lynq |
| I2 | 1.2.1 + cert-manager에서 값 없이 업그레이드 → 같은 인증서를 유지하고 인증서(x509) 오류가 없다 | 필수 | E2E | Lynq |
| I3 | replica 2개로 `enabled=false` 전환 → 전환 내내 보낸 LynqHub 쓰기에 인증서(x509) 오류가 한 번도 없다 | 필수 | E2E | Lynq |
| I4 | I3 뒤 cert-manager를 삭제하고 오퍼레이터를 재시작 → 정상 | 필수 | E2E | Lynq |
| I5 | I3 뒤 `helm rollback` → cert-manager로 복구되고, 쓰기가 막힌 시간을 기록한다 | 필수 | E2E | [cnpg#3088] |
| I6 | 전환·롤백 중 LynqNode와 배포된 리소스가 바뀌거나 삭제되지 않는다 | 필수 | E2E | Lynq |
| I7 | 어노테이션이 남은 상태에서 cainjector가 `caBundle`을 덮어씀 → 어노테이션이 사라지면 복구 | 필수 | envtest | Lynq |
| I10 | 매니페스트는 1.2.1 그대로 두고 이미지만 교체 → cert-manager 방식으로 정상 동작 | 필수 | E2E | Lynq |
| I11 | standalone끼리 업그레이드 → `caBundle`이 유지되고 인증서(x509) 오류가 없다 | 필수 | E2E | Lynq |
| I14 | cert-manager를 먼저 지운 뒤 업그레이드하면 실패한다 → cert-manager의 CRD만 다시 설치하고 `enabled=false`로 업그레이드하면 성공 | 필수 | E2E | Lynq |
| I15 | Argo CD로 배포 → OutOfSync가 반복되지 않고 웹훅이 동작한다 | 권장 | 수동 | [eck#8001], [cnpg#3756] |
| I16 | Helm 4로 1.2.1에서 전환 → 소유권 충돌 없이 성공 | 권장 | 수동 | [eck#9631] |
| I17 | 지원하는 Kubernetes 버전에서 I1 통과 | 필수 | E2E | Lynq |

## 제외한 것

| 동작 | 이유 |
|---|---|
| ACME, 외부 CA 발급, CSR | standalone은 자체 서명만 한다. 필요하면 cert-manager를 쓴다 |
| CRD conversion, APIService의 `caBundle` | Lynq에는 둘 다 없다 |
| 키 알고리즘 변경(ECDSA 등) | 설정으로 제공하지 않는다 |
| 클라이언트 인증서(mTLS) | API 서버 쪽 설정이 필요하고 지금도 쓰지 않는다 |
| Secret 볼륨 전파 지연 | API로 직접 읽으므로 해당하지 않는다 |
| Secret까지 지우는 cert-manager 설정, 사용자 지정 issuer, 제거 후 재설치, `kubectl apply -k` 전환 | 위험이 낮아 E2E를 만들지 않는다. 옛 인증서를 유지하는 규칙은 D2와 D12가 확인한다 |
| 파일 인증서 교체 | controller-runtime의 certwatcher가 이미 시험한다 |

## 출처

커밋은 조사 시점(2026-12-11)의 기본 브랜치다.

[cm-authority]: https://github.com/cert-manager/cert-manager/blob/e0a74e91047d764f52a5f58309df4c9b2914283c/pkg/server/tls/authority/authority_test.go
[cm-dynamic]: https://github.com/cert-manager/cert-manager/blob/e0a74e91047d764f52a5f58309df4c9b2914283c/pkg/server/tls/dynamic_source_test.go
[cm-integration]: https://github.com/cert-manager/cert-manager/blob/e0a74e91047d764f52a5f58309df4c9b2914283c/test/integration/webhook/dynamic_source_test.go
[cm-bundle]: https://github.com/cert-manager/cert-manager/blob/e0a74e91047d764f52a5f58309df4c9b2914283c/internal/cainjector/bundle/bundle_test.go
[eso]: https://github.com/external-secrets/external-secrets/blob/70e1d9d72aa1fe6a12493124b603077b6dc0021f/pkg/controllers/webhookconfig/webhookconfig_test.go
[eso-tls]: https://github.com/external-secrets/external-secrets/blob/70e1d9d72aa1fe6a12493124b603077b6dc0021f/cmd/controller/tls_test.go
[cilium-watcher]: https://github.com/cilium/cilium/blob/2108d148460ab31dee88336b6478c3d6fb696081/pkg/crypto/certloader/watcher_test.go
[cilium-server]: https://github.com/cilium/cilium/blob/2108d148460ab31dee88336b6478c3d6fb696081/pkg/crypto/certloader/server_test.go
[cilium-helm]: https://github.com/cilium/cilium/blob/2108d148460ab31dee88336b6478c3d6fb696081/Documentation/observability/hubble/configuration/tls.rst
[opa]: https://github.com/open-policy-agent/cert-controller/blob/81f2cf168bc47b8a0d2f5b449ce61899d5c30367/pkg/rotator/rotator_test.go
[knative]: https://github.com/knative/pkg/blob/b55b570322fe72b594889b25cacb7991f64ce4c6/webhook/certificates/certificates_test.go
[kyverno-renewer]: https://github.com/kyverno/kyverno/blob/bb9966148293b06b7fb4d0a612ef52577c9305c0/pkg/tls/renewer_test.go
[kyverno-dns]: https://github.com/kyverno/kyverno/blob/bb9966148293b06b7fb4d0a612ef52577c9305c0/pkg/config/tls_test.go
[eck-webhook]: https://github.com/elastic/cloud-on-k8s/blob/c5224d63e11970b68b11b20aa61a8e914aaa75aa/pkg/controller/webhook/reconcile_test.go
[eck-ca]: https://github.com/elastic/cloud-on-k8s/blob/c5224d63e11970b68b11b20aa61a8e914aaa75aa/pkg/controller/common/certificates/ca_reconcile_test.go
[cnpg]: https://github.com/cloudnative-pg/cloudnative-pg/blob/8c5bcf5df701e5fe48bfab1eab0b820fa9b493c3/pkg/certs/k8s_test.go
[cnpg-certs]: https://github.com/cloudnative-pg/cloudnative-pg/blob/8c5bcf5df701e5fe48bfab1eab0b820fa9b493c3/pkg/certs/certs_test.go
[istio]: https://github.com/istio/istio/blob/30f7c2c160c02bbfbdb954c7acc84de260776574/pkg/webhooks/webhookpatch_test.go
[ingress]: https://github.com/kubernetes/ingress-nginx/blob/dbb11b92ddb77bee9c35e462479129354c84f939/images/kube-webhook-certgen/rootfs/pkg/k8s/k8s_test.go
[ingress-certs]: https://github.com/kubernetes/ingress-nginx/blob/dbb11b92ddb77bee9c35e462479129354c84f939/images/kube-webhook-certgen/rootfs/pkg/certs/certs_test.go
[k8s-client]: https://github.com/kubernetes/kubernetes/blob/b63bb470f728d1215ebf2aa9c11c91ca3cdcd210/staging/src/k8s.io/apiserver/pkg/util/webhook/client.go
[opa#13]: https://github.com/open-policy-agent/cert-controller/issues/13
[opa#44]: https://github.com/open-policy-agent/cert-controller/issues/44
[opa#50]: https://github.com/open-policy-agent/cert-controller/issues/50
[opa#118]: https://github.com/open-policy-agent/cert-controller/issues/118
[opa#596]: https://github.com/open-policy-agent/cert-controller/issues/596
[opa#613]: https://github.com/open-policy-agent/cert-controller/issues/613
[cnpg#3088]: https://github.com/cloudnative-pg/cloudnative-pg/issues/3088
[cnpg#3756]: https://github.com/cloudnative-pg/cloudnative-pg/issues/3756
[cnpg#9817]: https://github.com/cloudnative-pg/cloudnative-pg/issues/9817
[cnpg#10405]: https://github.com/cloudnative-pg/cloudnative-pg/issues/10405
[eck#8001]: https://github.com/elastic/cloud-on-k8s/issues/8001
[eck#9631]: https://github.com/elastic/cloud-on-k8s/issues/9631
[eso#1306]: https://github.com/external-secrets/external-secrets/issues/1306
[eso#6679]: https://github.com/external-secrets/external-secrets/issues/6679
[kueue#12836]: https://github.com/kubernetes-sigs/kueue/issues/12836
[keda#5542]: https://github.com/kedacore/keda/issues/5542
