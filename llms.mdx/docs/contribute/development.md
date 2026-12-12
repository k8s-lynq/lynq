# Development Guide (/docs/contribute/development)

Build and test Lynq on your machine with `make`, against a local cluster. The E2E suite runs on a Kind cluster that it creates.

<Callout type="info" title="First time here?">
Start with the [Quick Start guide](/docs/quickstart) to see Lynq run before you change it.
</Callout>

## Setup [#setup]

### Prerequisites [#prerequisites]

| Tool | Version / Notes |
| --- | --- |
| Go | 1.24+ |
| kubectl | Matches target cluster |
| kind or minikube | Local cluster for testing |
| Docker | Required for image builds |
| make | Used for build/test helpers |

### Clone Repository [#clone-repository]

```bash
git clone https://github.com/k8s-lynq/lynq.git
cd lynq
```

### Install Dependencies [#install-dependencies]

```bash
go mod download
```

## Local Development [#local-development]

### Running Locally [#running-locally]

```bash
# Install CRDs
make install

# Run controller locally (uses ~/.kube/config)
make run

# Run with debug logging (make run takes no flags; this skips its generate steps)
go run ./cmd/main.go --zap-log-level=debug
```

<Callout type="warn" title="Local Run Limitations">
`make run` runs the operator outside the cluster, so the webhooks do not run (there are no TLS certificates):

- **No webhook validation**: an invalid LynqForm is accepted and fails only at reconciliation. CRD schema validation still applies.
- **No webhook defaulting**: defaults set in the CRD schema (`+kubebuilder:default` in `api/v1/common_types.go`) still apply. Defaults set only by the defaulting webhook do not.

To test with webhooks, deploy to the cluster with cert-manager:
```bash
# See Local Development with Minikube guide
./scripts/deploy-to-minikube.sh  # Includes cert-manager and webhooks
```

Use `make run` to iterate on controller logic and reconciliation, and to debug without webhooks.

Deploy to the cluster to test the webhooks, and for a final test before you commit.
</Callout>

### Testing Against Local Cluster [#testing-against-local-cluster]

```bash
# Create kind cluster
kind create cluster --name lynq-dev

# Install CRDs
make install

# Run operator
make run
```

## Building [#building]

### Build Binary [#build-binary]

```bash
# Build for current platform
make build

# Binary output: bin/manager
./bin/manager --help
```

### Build Container Image [#build-container-image]

```bash
# Build image
make docker-build IMG=myregistry/lynq:dev

# Push image
make docker-push IMG=myregistry/lynq:dev

# Build multi-platform
docker buildx build --platform linux/amd64,linux/arm64 \
  -t myregistry/lynq:dev \
  --push .
```

## Testing [#testing]

### Unit Tests [#unit-tests]

```bash
# Run all unit tests
make test

# Run with coverage (generate cover.out, then view)
go test ./... -coverprofile=cover.out
go tool cover -html=cover.out
```

### Integration / E2E Tests [#integration--e2e-tests]

```bash
# Run the same suite on every supported datasource
make test-e2e-all

# Select one datasource
LYNQ_E2E_DATASOURCE=postgresql make test-e2e

# Run a single focused test (3-5 minutes)
make test-e2e-focus FOCUS="<test description substring>"
```

<Callout type="warn" title="Cluster required">
Integration and E2E suites create and mutate Kubernetes resources. Run them against disposable clusters.
</Callout>

### E2E Tests [#e2e-tests]

End-to-end tests run complete scenarios against a real Kubernetes cluster (Kind).

<Callout type="info" title="Test Strategy">
Lynq has three kinds of tests:

| Test Type | Environment | Speed | Use Case |
|-----------|-------------|-------|----------|
| **Unit** | fake client | Seconds | Logic, TDD |
| **Integration** | envtest | Seconds to minutes | Controller behavior |
| **E2E** | Kind cluster | Minutes | Real scenarios, policies |

Write an E2E test for behavior that needs a real cluster: ownerReferences and labels, policies (`creationPolicy`, `deletionPolicy`), workflows with several resources, and CI validation before a release.
</Callout>

#### Prerequisites [#prerequisites-1]

```bash
# Install Kind (required for E2E tests)
# macOS
brew install kind

# Linux
curl -Lo ./kind https://kind.sigs.k8s.io/dl/v0.25.0/kind-linux-amd64
chmod +x ./kind
sudo mv ./kind /usr/local/bin/kind

# Verify installation
kind version
```

#### Quick Start [#quick-start]

```bash
# Run all E2E tests (creates cluster, runs tests, cleans up)
make test-e2e

# This will:
# 1. Create Kind cluster "lynq-test-e2e"
# 2. Build and load operator image
# 3. Install CRDs and deploy operator
# 4. Run all E2E tests (including policy tests)
# 5. Delete cluster
```

#### Running Specific Tests [#running-specific-tests]

```bash
# Setup cluster once
make setup-test-e2e

# Run specific test suites
go test ./test/e2e/ -v -ginkgo.focus="Policy Behaviors"    # Policy tests only
go test ./test/e2e/ -v -ginkgo.focus="CreationPolicy"      # Creation policy only
go test ./test/e2e/ -v -ginkgo.focus="DeletionPolicy"      # Deletion policy only

# Cleanup when done
make cleanup-test-e2e
```

#### Development Workflow (Fast Iteration) [#development-workflow-fast-iteration]

Reuse the cluster between runs to skip cluster setup:

```bash
# 1. Create cluster once
make setup-test-e2e

# 2. Make code changes, then:
make docker-build IMG=example.com/lynq:v0.0.1
kind load docker-image example.com/lynq:v0.0.1 --name lynq-test-e2e
kubectl rollout restart deployment lynq-controller-manager -n lynq-system

# 3. Run tests
go test ./test/e2e/ -v -ginkgo.focus="Policy"

# 4. Repeat steps 2-3 as needed

# 5. Cleanup when done
make cleanup-test-e2e
```

#### Writing BDD E2E Tests [#writing-bdd-e2e-tests]

Policy E2E tests use Ginkgo with the Given-When-Then pattern:

```go
// test/e2e/policy_e2e_test.go
var _ = Describe("Policy Behaviors", func() {
    Context("CreationPolicy", func() {
        It("should create resource only once with Once policy", func() {
            // Given: A LynqNode with CreationPolicy=Once
            By("creating LynqNode with Once policy")
            createLynqNode(nodeYAML)

            // When: ConfigMap is created
            By("verifying ConfigMap has created-once annotation")
            Eventually(func() string {
                return getAnnotation(cmName, "lynq.sh/created-once")
            }, timeout).Should(Equal("true"))

            // And: Update spec to change data
            By("updating LynqNode spec")
            updateLynqNode(updatedYAML)

            // Then: ConfigMap should NOT be updated
            By("verifying ConfigMap data remains unchanged")
            Consistently(func() string {
                return getConfigMapData(cmName, "key")
            }, "30s", "5s").Should(Equal("initial-value"))
        })
    })
})
```

- `By()` marks each step (Given, When, Then).
- `Eventually()` waits for asynchronous results (a resource created or updated).
- `Consistently()` checks that a state does not change.
- `BeforeEach` and `AfterEach` set up and clean up.

#### Troubleshooting E2E Tests [#troubleshooting-e2e-tests]

```bash
# Test timeout - check pod status
kubectl get pods -n lynq-system
kubectl logs -n lynq-system deployment/lynq-controller-manager

# Cluster stuck - force cleanup
kind delete cluster --name lynq-test-e2e

# Image not loaded - verify
docker exec -it lynq-test-e2e-control-plane crictl images | grep lynq

# Namespace stuck - remove finalizers
kubectl patch ns policy-test -p '{"metadata":{"finalizers":[]}}' --type=merge
```

#### CI/CD Integration [#cicd-integration]

On pushes to main, on tags and on manual runs, GitHub Actions runs the same suite across three datasource fixtures and Kubernetes versions 1.32, 1.33 and 1.34, each combination split into eight test groups. A push to any other branch runs every group on MySQL but only the core group on PostgreSQL and SQLite. See the [E2E workflow](https://github.com/k8s-lynq/lynq/blob/main/.github/workflows/test-e2e.yml).

## Code Quality [#code-quality]

### Linting [#linting]

```bash
# Run linter
make lint

# Auto-fix issues
golangci-lint run --fix
```

### Formatting [#formatting]

```bash
# Format code
go fmt ./...

# Or use goimports
goimports -w .
```

### Generate Code [#generate-code]

```bash
# Generate CRD manifests, RBAC, webhook configurations
make manifests

# Generate DeepCopy methods
make generate
```

## Project Structure [#project-structure]

```
lynq/
├── api/v1/                    # CRD types only; no webhooks, no client imports
│   ├── lynqnode_types.go
│   ├── lynqhub_types.go
│   ├── lynqform_types.go
│   ├── hook_types.go
│   └── common_types.go
├── internal/controller/       # Controllers
│   ├── lynqnode_controller.go
│   ├── lynqnode_hooks.go      # Lifecycle hooks
│   ├── lynqhub_controller.go
│   └── lynqform_controller.go
├── internal/webhook/v1/       # Defaulting/validating webhooks for LynqHub and LynqForm
├── internal/render/           # LynqForm + row → objects; shared by controllers, lynq render, Playground
├── internal/template/         # Template engine (text/template + sprig + Lynq functions)
├── internal/graph/            # Dependency graph (dependIds, topological sort)
├── internal/apply/            # SSA apply engine
├── internal/datasource/       # External datasource integrations
│   └── query/                 # The hub's SELECT and row mapping; shared with the Playground
├── internal/readiness/        # Readiness checks
├── internal/status/           # Batched LynqNode status writes
├── internal/fieldfilter/      # JSONPath field filtering for field-level ignore
├── internal/metrics/          # Prometheus metrics
├── config/                    # Kustomize configs
│   ├── crd/                   # CRD manifests
│   ├── rbac/                  # RBAC configs
│   ├── manager/               # Deployment configs
│   └── samples/               # Example CRs
├── test/                      # Tests
│   ├── e2e/                   # E2E tests
│   └── utils/                 # Test utilities
├── docs/                      # Documentation
└── cmd/
    ├── main.go                # Operator entry point
    ├── lynq/                  # lynq render CLI
    └── playground-wasm/       # internal/render compiled to WebAssembly
```

## Adding Features [#adding-features]

### New CRD Field [#new-crd-field]

1. Update API types:
```go
// api/v1/lynqnode_types.go
type LynqNodeSpec struct {
    NewField string `json:"newField,omitempty"`
}
```

2. Generate code:
```bash
make generate
make manifests
```

3. Update controller logic

4. Add tests

5. Update documentation

### New Controller [#new-controller]

1. Create controller file:
```go
// internal/controller/myresource_controller.go
package controller

type MyResourceReconciler struct {
    client.Client
    Scheme *runtime.Scheme
}

func (r *MyResourceReconciler) Reconcile(ctx context.Context, req ctrl.Request) (ctrl.Result, error) {
    // Implementation
}
```

2. Register controller:
```go
// cmd/main.go
if err = (&controller.MyResourceReconciler{
    Client: mgr.GetClient(),
    Scheme: mgr.GetScheme(),
}).SetupWithManager(mgr); err != nil {
    // Handle error
}
```

3. Add tests

## Adding a New Datasource [#adding-a-new-datasource]

Each datasource is an adapter. To add one, implement the `Datasource` interface in `internal/datasource/`, register it in the factory, and add its API types in `api/v1/lynqhub_types.go`. The SQL adapters share `internal/datasource/sql.go`.

For the full step-by-step guide, see [Contributing a New Datasource](/docs/contribute/datasource-adapter).

## Contributing [#contributing]

<Callout type="info" title="Contribution checklist">
Always include tests, update docs, and run `make lint` before opening a pull request.
</Callout>

### Workflow [#workflow]

1. Fork repository
2. Create feature branch
3. Make changes
4. Add tests
5. Run linter: `make lint`
6. Run tests: `make test`
7. Commit with conventional commits
8. Open Pull Request

### Conventional Commits [#conventional-commits]

```
feat: add new feature
fix: fix bug
docs: update documentation
test: add tests
refactor: refactor code
chore: maintenance tasks
```

### Pull Request Template [#pull-request-template]

```markdown
## Description
Brief description of changes

## Type of Change
- [ ] Bug fix
- [ ] New feature
- [ ] Breaking change
- [ ] Documentation update

## Testing
- [ ] Unit tests added/updated
- [ ] Integration tests added/updated
- [ ] Manual testing performed

## Checklist
- [ ] Code follows style guidelines
- [ ] Self-review completed
- [ ] Documentation updated
- [ ] Tests passing
```

## Release Process [#release-process]

<Callout type="info" title="Release automation">
Tags trigger the release pipeline. Confirm CI is green before pushing a new tag.
</Callout>

### Version Bump [#version-bump]

1. Update version in:
   - `README.md`
   - `config/manager/kustomization.yaml`

2. Generate changelog

3. Create git tag:
```bash
git tag -a v1.1.0 -m "Release v1.1.0"
git push origin v1.1.0
```

4. GitHub Actions builds and publishes release

## Useful Commands [#useful-commands]

```bash
# Install CRDs
make install

# Uninstall CRDs
make uninstall

# Deploy operator
make deploy IMG=<image>

# Undeploy operator
make undeploy

# Run locally
make run

# Build binary
make build

# Build container
make docker-build IMG=<image>

# Run tests
make test

# Run linter
make lint

# Generate code
make generate manifests
```

## See Also [#see-also]

- [Contributing Guide](https://github.com/k8s-lynq/lynq/blob/main/CONTRIBUTING.md)
- [API Reference](/docs/reference/api)
- [Architecture](/docs/concepts/how-it-works)

## Local Development with Minikube [#local-development-with-minikube]

This section builds Lynq from source and runs it on a Minikube cluster with webhooks enabled, with a local MySQL datasource for end-to-end tests.

<Callout type="info" title="Just trying it out?">
Follow the [Quick Start guide](/docs/quickstart) instead. It uses pre-built images and takes about 5 minutes.
</Callout>

### Overview [#overview]

Use this workflow to change Lynq's code, test the change on Minikube before you commit, and debug the operator with breakpoints.

Set up the Minikube environment with the [Quick Start guide](/docs/quickstart) first.

### Prerequisites [#prerequisites-2]

<Callout type="info" title="Prerequisites">
Complete the [Quick Start guide](/docs/quickstart) first. You then have:

- a Minikube cluster running (`lynq` profile);
- cert-manager, installed by the setup script;
- Lynq deployed with webhooks enabled;
- a MySQL test database (optional, for full testing).
</Callout>

<Callout type="warn" title="cert-manager Required">
cert-manager is required for every installation. The setup scripts install it. If you set up by hand, install cert-manager before you deploy the operator.
</Callout>

You also need:

- Go 1.24 or later
- make
- golangci-lint (optional, for linting)
- Delve (optional, for debugging)

### Development Workflow [#development-workflow]

#### Typical Development Cycle [#typical-development-cycle]

```bash
# 1. Make code changes
vim internal/controller/lynqnode_controller.go

# 2. Run unit tests
make test

# 3. Run linter
make lint

# 4. Build and deploy to Minikube
./scripts/deploy-to-minikube.sh

# 5. View operator logs
kubectl logs -n lynq-system -l control-plane=controller-manager -f

# 6. Test changes
kubectl apply -f config/samples/

# 7. Verify results
kubectl get lynqnodes
kubectl get all -n node-<uid>

# 8. Repeat steps 1-7 as needed
```

<Callout type="info" title="Iteration speed">
Expect roughly 1 to 2 minutes per build and deploy cycle with the provided scripts.
</Callout>

### Code Changes & Rebuilding [#code-changes--rebuilding]

#### Quick Rebuild and Deploy [#quick-rebuild-and-deploy]

After making code changes:

```bash
# Rebuild and redeploy operator
./scripts/deploy-to-minikube.sh
```

The script:

1. Builds a Docker image with a timestamp tag.
2. Loads the image into Minikube (`minikube image load`).
3. Updates the operator Deployment.
4. Waits for it to become ready.

Each deployment gets a unique tag, so Kubernetes does not reuse a cached older image.

#### Custom Image Tag [#custom-image-tag]

Set your own tag to recognize the image:

```bash
IMG=lynq:my-feature ./scripts/deploy-to-minikube.sh
```

#### Manual Build (if needed) [#manual-build-if-needed]

```bash
# Build binary locally
make build

# Build Docker image
make docker-build IMG=lynq:dev

# Load into Minikube
minikube -p lynq image load lynq:dev
```

### Running Operator Locally (Outside Cluster) [#running-operator-locally-outside-cluster]

For the shortest loop, run the operator on your machine against the Minikube cluster:

```bash
# Ensure CRDs are installed
make install

# Run operator locally
make run
```

<Callout type="info" title="Benefits">
- Restarts without an image build or load.
- Go debugging with breakpoints.
- Logs in your terminal as they are written.
- About 5 seconds from change to running code.
</Callout>

<Callout type="warn" title="Limitations">
- The webhooks do not run: their TLS certificates need an in-cluster deployment with cert-manager.
- No webhook validation at admission time. CRD schema validation still applies; the rest fails only at reconciliation.
- No webhook defaulting. CRD schema defaults still apply.
- The runtime differs from an in-cluster deployment.
</Callout>

Use it for controller logic, reconciliation loops and debugging with Delve.

Do not use it to test webhooks, validation or defaulting, in-cluster networking, or for the final test before a PR.

<Callout type="info" title="Testing with Webhooks">
To test with webhooks, deploy to the cluster:
```bash
./scripts/deploy-to-minikube.sh  # Includes cert-manager and webhooks
```
</Callout>

To test with a local run:
```bash
# Terminal 1: Run operator
make run

# Terminal 2: Apply resources
kubectl apply -f config/samples/
kubectl get lynqnodes --watch

# Terminal 3: View database changes
# deploy-mysql.sh seeds lynq_demo.tenants (override via MYSQL_DATABASE).
kubectl exec -it deployment/mysql -n lynq-test -- \
  mysql -u node_reader -p lynq_demo -e "SELECT * FROM tenants;"
```

### Debugging [#debugging]

#### Debug with Delve [#debug-with-delve]

Run the operator under the debugger:

```bash
# Install delve if needed
go install github.com/go-delve/delve/cmd/dlv@latest

# Run with delve
dlv debug ./cmd/main.go -- --zap-devel=true
```

Then, in Delve:
```
(dlv) break internal/controller/lynqnode_controller.go:123
(dlv) continue
```

#### Debug Operator Logs [#debug-operator-logs]

View the operator logs, or filter them:

```bash
# Default logs
kubectl logs -n lynq-system -l control-plane=controller-manager -f

# Filter for specific node
kubectl logs -n lynq-system -l control-plane=controller-manager | grep acme-corp

# Follow logs for errors only
kubectl logs -n lynq-system -l control-plane=controller-manager -f | grep -i error

# View logs from previous crash
kubectl logs -n lynq-system -l control-plane=controller-manager --previous
```

#### Debug Test Resources [#debug-test-resources]

Inspect the objects the operator reads and writes:

```bash
# Check LynqNode CR status
kubectl get lynqnode acme-corp-test-template -o yaml

# Check hub sync status
kubectl get lynqhub test-hub -o yaml | yq '.status'

# Check template
kubectl get lynqform test-template -o yaml

# View events
kubectl get events --sort-by='.lastTimestamp' -n lynq-system

# Describe resource for events
kubectl describe lynqnode acme-corp-test-template
```

### Testing [#testing-1]

#### Unit Tests [#unit-tests-1]

```bash
# Run all tests
make test

# Run with coverage
make test-coverage

# Run specific package
go test ./internal/controller/... -v

# Run specific test
go test ./internal/controller/ -run TestLynqNodeController_Reconcile -v
```

#### Integration Tests [#integration-tests]

```bash
# Requires running Minikube cluster
make test-integration
```

#### E2E Testing [#e2e-testing]

Test the whole workflow:

```bash
# 1. Deploy fresh operator
./scripts/deploy-to-minikube.sh

# 2. Deploy test database
./scripts/deploy-mysql.sh

# 3. Deploy test hub and template
./scripts/deploy-lynqhub.sh
./scripts/deploy-lynqform.sh

# 4. Verify nodes created
kubectl get lynqnodes
kubectl get deployments,services -l lynq.sh/node

# 5. Test lifecycle: Add node
kubectl exec -it deployment/mysql -n lynq-test -- \
  mysql -u root -p lynq_demo -e \
  "INSERT INTO tenants (uid, host_or_url, activate, deploy_image, plan_id) VALUES ('delta-co', 'https://delta.example.com', TRUE, 'nginx:stable', 'enterprise');"

# Wait 30s, then verify
kubectl get lynqnode delta-co-test-template

# 6. Test lifecycle: Deactivate node
kubectl exec -it deployment/mysql -n lynq-test -- \
  mysql -u root -p lynq_demo -e \
  "UPDATE tenants SET activate = FALSE WHERE uid = 'acme-corp';"

# Wait 30s, then verify deletion
kubectl get lynqnode acme-corp-test-template
# Should be NotFound
```

### Tips for Fast Iteration [#tips-for-fast-iteration]

#### 1. Skip Image Build for Controller Changes [#1-skip-image-build-for-controller-changes]

If you change only controller logic (not CRDs or RBAC), run locally instead of deploying:

```bash
# Run locally instead of deploying
make run
```

This is about 10 times faster than a full build and deploy cycle.

#### 2. Keep Logs Open [#2-keep-logs-open]

```bash
# In a dedicated terminal
kubectl logs -n lynq-system -l control-plane=controller-manager -f
```

#### 3. Use Watch Commands [#3-use-watch-commands]

```bash
# Watch nodes
watch kubectl get lynqnodes

# Watch specific node
watch kubectl get lynqnode acme-corp-test-template -o yaml
```

#### 4. Quick MySQL Queries [#4-quick-mysql-queries]

Create shell aliases:

```bash
alias mysql-test='kubectl exec -it deployment/mysql -n lynq-test -- mysql -u node_reader -p$(kubectl get secret mysql-credentials -n lynq-test -o jsonpath="{.data.password}" | base64 -d) lynq_demo'

# Then use:
mysql-test -e "SELECT * FROM tenants;"
```

#### 5. Fast Context Switching [#5-fast-context-switching]

```bash
# Add to ~/.zshrc or ~/.bashrc
alias kto='kubectl config use-context lynq'
alias ktos='kubectl -n lynq-system'
alias ktot='kubectl -n lynq-test'

# Usage:
kto  # Switch to lynq context
ktos get pods  # Get pods in operator namespace
```

### Common Development Scenarios [#common-development-scenarios]

#### Scenario 1: Testing Template Changes [#scenario-1-testing-template-changes]

```bash
# 1. Modify template logic in lynqnode_controller.go
vim internal/controller/lynqnode_controller.go

# 2. Run locally for quick feedback
make run

# 3. In another terminal, apply test template
kubectl apply -f config/samples/operator_v1_lynqform.yaml

# 4. Watch logs and verify rendered resources
kubectl logs -n lynq-system -l control-plane=controller-manager -f
kubectl get lynqnode -o yaml | grep -A 10 "spec:"
```

#### Scenario 2: Testing Database Sync [#scenario-2-testing-database-sync]

```bash
# 1. Modify hub controller
vim internal/controller/lynqhub_controller.go

# 2. Deploy to test in-cluster
./scripts/deploy-to-minikube.sh

# 3. Change database and watch sync
mysql-test -e "UPDATE tenants SET plan_id = 'premium' WHERE uid = 'acme-corp';"

# 4. Verify LynqNode CR updated
kubectl get lynqnode acme-corp-test-template -o yaml | grep planId
```

#### Scenario 3: Testing CRD Changes [#scenario-3-testing-crd-changes]

```bash
# 1. Modify CRD in api/v1/
vim api/v1/lynqnode_types.go

# 2. Regenerate manifests
make manifests

# 3. Install updated CRDs
make install

# 4. Rebuild and deploy operator
./scripts/deploy-to-minikube.sh

# 5. Test with updated CRD
kubectl apply -f config/samples/
```

#### Scenario 4: Testing Webhook Validation [#scenario-4-testing-webhook-validation]

```bash
# 1. Modify webhook in internal/webhook/v1/*_webhook.go
vim internal/webhook/v1/lynqform_webhook.go

# 2. Must deploy to cluster (webhooks need TLS)
./scripts/deploy-to-minikube.sh

# 3. Test invalid resource
kubectl apply -f - <<EOF
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: invalid-template
spec:
  hubId: non-existent-registry  # Should fail validation
EOF

# 4. Should see validation error
```

### Cleanup [#cleanup]

#### Partial Cleanup (Keep Cluster) [#partial-cleanup-keep-cluster]

```bash
# Delete test resources
kubectl delete lynqnodes --all
kubectl delete lynqform test-template
kubectl delete lynqhub test-hub

# Delete MySQL
kubectl delete deployment,service,pvc mysql -n lynq-test

# Delete operator
kubectl delete deployment lynq-controller-manager -n lynq-system
```

#### Full Cleanup [#full-cleanup]

```bash
# Delete everything including cluster
./scripts/cleanup-minikube.sh

# Answer 'y' to all prompts for complete cleanup
```

#### Fresh Start [#fresh-start]

```bash
# Complete reset
./scripts/cleanup-minikube.sh  # Delete everything
./scripts/setup-minikube.sh    # Recreate cluster
./scripts/deploy-to-minikube.sh  # Deploy operator
```

### Troubleshooting [#troubleshooting]

#### Operator Won't Start [#operator-wont-start]

```bash
# Check pod status
kubectl get pods -n lynq-system

# Check logs
kubectl logs -n lynq-system -l control-plane=controller-manager

# Common issues:

# 1. cert-manager not ready
kubectl get pods -n cert-manager
# If pods are not running, wait or check:
kubectl describe pods -n cert-manager

# 2. Webhook certificates not ready
kubectl get certificate -n lynq-system
# Should show "Ready=True"

# 3. Image not loaded
minikube -p lynq image ls | grep lynq

# 4. CRDs not installed
kubectl get crd | grep lynq
```

<Callout type="error" title="cert-manager is Critical">
If the operator pod fails to start with webhook certificate errors, cert-manager is probably not installed or not ready. Check it:

```bash
# Verify cert-manager installation
kubectl get pods -n cert-manager

# Check certificate status
kubectl get certificate -n lynq-system
kubectl describe certificate -n lynq-system

# If missing, install cert-manager:
kubectl apply -f https://github.com/cert-manager/cert-manager/releases/download/v1.13.0/cert-manager.yaml
kubectl wait --for=condition=Available --timeout=300s -n cert-manager deployment/cert-manager-webhook
```
</Callout>

#### Tests Failing [#tests-failing]

```bash
# Ensure test cluster is accessible
kubectl cluster-info

# Check if CRDs are installed
kubectl get crd | grep lynq

# Run tests with verbose output
go test ./... -v -count=1
```

#### Image Not Updating [#image-not-updating]

```bash
# Force rebuild without cache
docker build --no-cache -t lynq:dev .

# Reload into Minikube
minikube -p lynq image load lynq:dev

# Restart operator pod
kubectl rollout restart deployment -n lynq-system lynq-controller-manager
```

### Advanced Workflows [#advanced-workflows]

#### Multiple Minikube Profiles [#multiple-minikube-profiles]

Run one Minikube profile per feature:

```bash
# Feature A cluster
MINIKUBE_PROFILE=feature-a ./scripts/setup-minikube.sh
MINIKUBE_PROFILE=feature-a ./scripts/deploy-to-minikube.sh

# Feature B cluster
MINIKUBE_PROFILE=feature-b ./scripts/setup-minikube.sh
MINIKUBE_PROFILE=feature-b ./scripts/deploy-to-minikube.sh

# Switch between them
kubectl config use-context feature-a
kubectl config use-context feature-b
```

#### Custom Resource Allocations [#custom-resource-allocations]

```bash
# More powerful cluster for load testing
MINIKUBE_CPUS=8 \
MINIKUBE_MEMORY=16384 \
./scripts/setup-minikube.sh
```

### See Also [#see-also-1]

- [Quick Start](/docs/quickstart): initial setup.
- [Contributing Guide](https://github.com/k8s-lynq/lynq/blob/main/CONTRIBUTING.md): contribution guidelines.
- [Troubleshooting](/docs/operate/troubleshooting): common issues.