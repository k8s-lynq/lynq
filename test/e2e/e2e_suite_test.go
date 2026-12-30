/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package e2e

import (
	"fmt"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/k8s-lynq/lynq/test/utils"
)

var (
	// projectImage is the name of the image which will be build and loaded
	// with the code source changes to be tested.
	projectImage = "example.com/lynq:v0.0.1"
)

// TestE2E runs the end-to-end (e2e) test suite for the project. These tests execute in an isolated,
// temporary environment to validate project changes with the purposed to be used in CI jobs.
// The default setup requires Kind and builds/loads the Manager Docker image locally.
func TestE2E(t *testing.T) {
	requireKindCluster(t)
	RegisterFailHandler(Fail)
	_, _ = fmt.Fprintf(GinkgoWriter, "Starting lynq-operator integration test suite\n")
	RunSpecs(t, "e2e suite")
}

// requireKindCluster keeps the suite off any other cluster: it installs and deletes the operator, its
// CRDs and namespaces on the current context, and a plain `go test ./...` runs it too.
func requireKindCluster(t *testing.T) {
	cluster := os.Getenv("KIND_CLUSTER")
	if cluster == "" {
		t.Skip("KIND_CLUSTER is not set: run the suite with make test-e2e")
	}
	out, err := exec.Command("kubectl", "config", "current-context").Output()
	if current := strings.TrimSpace(string(out)); err != nil || current != "kind-"+cluster {
		t.Fatalf("the current kubectl context is %q, want %q (KIND_CLUSTER=%s)", current, "kind-"+cluster, cluster)
	}
}

var _ = BeforeSuite(func() {
	By("building the manager(Operator) image")
	cmd := exec.Command("make", "docker-build", fmt.Sprintf("IMG=%s", projectImage))
	_, err := utils.Run(cmd)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to build the manager(Operator) image")

	By("loading the manager(Operator) image on Kind")
	err = utils.LoadImageToKindClusterWithName(projectImage)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to load the manager(Operator) image into Kind")

	// Install CRDs and deploy operator for all tests to use
	By("creating lynq-system namespace")
	cmd = exec.Command("kubectl", "create", "ns", "lynq-system")
	_, err = utils.Run(cmd)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to create lynq-system namespace")

	By("labeling the namespace to enforce the restricted security policy")
	cmd = exec.Command("kubectl", "label", "--overwrite", "ns", "lynq-system",
		"pod-security.kubernetes.io/enforce=restricted")
	_, err = utils.Run(cmd)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to label namespace")

	By("deploying CRDs and the lynq controller-manager")
	overlay := "test/e2e/testdata/manager"
	if GetTestDatasource().GetType() == sqliteBackend {
		overlay = "test/e2e/testdata/sqlite"
	}
	cmd = exec.Command("kubectl", "apply", "-k", overlay)
	_, err = utils.Run(cmd)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to deploy controller-manager")

	By("waiting for controller-manager to be ready")
	cmd = exec.Command("kubectl", "wait", "deployment", "lynq-controller-manager",
		"--for", "condition=Available",
		"--namespace", "lynq-system",
		"--timeout", "5m")
	_, err = utils.Run(cmd)
	ExpectWithOffset(1, err).NotTo(HaveOccurred(), "Failed to wait for controller-manager")

	By("waiting for lynq webhook caBundle injection")
	_, _ = fmt.Fprintf(GinkgoWriter, "Waiting for caBundle to be injected into Lynq WebhookConfigurations...\n")

	verifyLynqCABundleInjection := func() error {
		// Check ValidatingWebhookConfiguration
		cmd := exec.Command("kubectl", "get", "validatingwebhookconfiguration", "lynq-validating-webhook-configuration",
			"-o", "jsonpath={.webhooks[0].clientConfig.caBundle}")
		output, err := utils.Run(cmd)
		if err != nil {
			return err
		}
		if len(output) == 0 {
			return fmt.Errorf("validating webhook caBundle is empty")
		}

		// Check MutatingWebhookConfiguration
		cmd = exec.Command("kubectl", "get", "mutatingwebhookconfiguration", "lynq-mutating-webhook-configuration",
			"-o", "jsonpath={.webhooks[0].clientConfig.caBundle}")
		output, err = utils.Run(cmd)
		if err != nil {
			return err
		}
		if len(output) == 0 {
			return fmt.Errorf("mutating webhook caBundle is empty")
		}
		return nil
	}
	Eventually(verifyLynqCABundleInjection, "2m", "1s").Should(Succeed(), "caBundle was not injected into Lynq WebhookConfigurations")

	By("setting up " + GetTestDatasource().GetType() + " datasource")
	switch kind := GetTestDatasource().GetType(); kind {
	case mysqlBackend:
		setupSharedMySQL()
	case postgresBackend:
		setupPostgreSQL()
	case sqliteBackend:
		_, err = utils.Run(exec.Command("kubectl", "rollout", "status", "-n", "lynq-system", "deployment/sqlite-writer", "--timeout=5m"))
		Expect(err).NotTo(HaveOccurred())
	default:
		Fail("unknown LYNQ_E2E_DATASOURCE: " + kind)
	}

	// Setup policy-test namespace
	By("setting up policy-test namespace")
	_, _ = fmt.Fprintf(GinkgoWriter, "Creating policy-test namespace...\n")
	setupPolicyTestNamespace()
	// A manager rollout can leave the Service
	// routing to the terminating webhook briefly after the Deployment reports Ready.
	probe := GetTestDatasource().HubYAML("admission-probe", policyTestNamespace, sharedDBNamespace, "5s", "nodes", map[string]string{"uid": "id", "activate": "active"}, nil)
	Eventually(func() error {
		cmd := exec.Command("kubectl", "apply", "--dry-run=server", "-f", "-")
		cmd.Stdin = utils.StringReader(probe)
		_, err := utils.Run(cmd)
		return err
	}, 2*time.Minute, time.Second).Should(Succeed(), "LynqHub admission should be serving")
	_, _ = fmt.Fprintf(GinkgoWriter, "policy-test namespace is ready\n")
})

var _ = AfterSuite(func() {
	// Cleanup all test namespaces first (including datasource-shared)
	By("cleaning up all test namespaces")
	testNamespaces := []string{"policy-test", "lynq-test", "datasource-shared"}
	for _, ns := range testNamespaces {
		cmd := exec.Command("kubectl", "get", "namespace", ns)
		_, err := utils.Run(cmd)
		if err == nil {
			// Namespace exists, delete it
			_, _ = fmt.Fprintf(GinkgoWriter, "Deleting test namespace: %s\n", ns)
			cmd = exec.Command("kubectl", "delete", "namespace", ns, "--wait=false", "--ignore-not-found=true")
			_, _ = utils.Run(cmd)
		}
	}

	// Cleanup lynq operator and CRDs
	By("undeploying the controller-manager")
	cmd := exec.Command("make", "undeploy")
	_, _ = utils.Run(cmd)

	By("uninstalling CRDs")
	cmd = exec.Command("make", "uninstall")
	_, _ = utils.Run(cmd)

	By("removing lynq-system namespace")
	cmd = exec.Command("kubectl", "delete", "ns", "lynq-system", "--wait=false", "--ignore-not-found=true")
	_, _ = utils.Run(cmd)

	// Wait a bit for namespace deletion to propagate
	By("waiting for namespaces to be deleted")
	allNamespaces := append(testNamespaces, "lynq-system")
	for _, ns := range allNamespaces {
		// Check if namespace still exists
		cmd := exec.Command("kubectl", "get", "namespace", ns)
		_, err := utils.Run(cmd)
		if err == nil {
			// Namespace still exists, try to force cleanup
			_, _ = fmt.Fprintf(GinkgoWriter, "Force cleaning namespace: %s\n", ns)
			_ = utils.CleanupNamespace(ns)
		}
	}

	_, _ = fmt.Fprintf(GinkgoWriter, "AfterSuite cleanup completed\n")
})

// waitForManagerToLead waits until the one controller manager pod left after a rollout holds the
// leader lease. A finished rollout is not a running manager: the new pod waits for the old pod's
// lease to expire (it is not released on shutdown) before it starts any controller.
func waitForManagerToLead() {
	By("waiting for the new controller manager pod to hold the leader lease")
	Eventually(func(g Gomega) {
		cmd := exec.Command("kubectl", "get", "pods",
			"-l", "control-plane=controller-manager",
			"-o", "go-template={{ range .items }}"+
				"{{ if not .metadata.deletionTimestamp }}"+
				"{{ .metadata.name }}"+
				"{{ \"\\n\" }}{{ end }}{{ end }}",
			"-n", namespace)
		podOutput, err := utils.Run(cmd)
		g.Expect(err).NotTo(HaveOccurred())
		podNames := utils.GetNonEmptyLines(podOutput)
		g.Expect(podNames).To(HaveLen(1))

		cmd = exec.Command("kubectl", "get", "lease", "f2130106.lynq.sh",
			"-n", namespace, "-o", "jsonpath={.spec.holderIdentity}")
		holder, err := utils.Run(cmd)
		g.Expect(err).NotTo(HaveOccurred())
		g.Expect(holder).To(HavePrefix(podNames[0]+"_"), "new pod does not hold the leader lease yet")
	}, 2*time.Minute, 2*time.Second).Should(Succeed())
}
