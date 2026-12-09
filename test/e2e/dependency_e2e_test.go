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
	"os/exec"
	"strings"
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/k8s-lynq/lynq/test/utils"
)

var _ = Describe("Dependency Graph", Ordered, func() {
	var testTable string

	BeforeAll(func() {
		By("setting up test table")
		testTable = setupTestTable("dependency_graph")
	})

	AfterAll(func() {
		By("cleaning up test table and resources")
		cleanupTestTable(testTable)
		cleanupTestResources()
	})

	Context("Dependency cycle detection", func() {
		const (
			hubName  = "cycle-hub"
			formName = "cycle-form"
			uid      = "cycle-test-uid"
		)

		BeforeEach(func() {
			By("creating a LynqHub")
			createHubWithTable(hubName, testTable)
		})

		AfterEach(func() {
			By("cleaning up test data and resources")
			deleteTestDataFromTable(testTable, uid)

			// Delete all resources created by the test
			cmd := exec.Command("kubectl", "delete", "configmap", "-n", policyTestNamespace,
				"-l", "lynq.sh/node", "--ignore-not-found=true")
			_, _ = utils.Run(cmd)

			// Delete LynqForm
			cmd = exec.Command("kubectl", "delete", "lynqform", formName, "-n", policyTestNamespace, "--ignore-not-found=true")
			_, _ = utils.Run(cmd)

			// Delete LynqHub
			cmd = exec.Command("kubectl", "delete", "lynqhub", hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
			_, _ = utils.Run(cmd)

			time.Sleep(5 * time.Second)
		})

		Describe("Direct cycle (A → B → A)", func() {
			It("should be rejected by webhook at LynqForm creation time", func() {
				By("Given a LynqForm with circular dependency: A → B → A")
				// The ValidatingWebhook should reject this LynqForm creation
				// This is better behavior - fail-fast at admission time rather than runtime
				formYAML := fmt.Sprintf(`
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: %s
  namespace: %s
spec:
  hubId: %s
  configMaps:
    - id: resource-a
      nameTemplate: "{{ .uid }}-cycle-a"
      dependIds:
        - resource-b
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          name: cycle-a
    - id: resource-b
      nameTemplate: "{{ .uid }}-cycle-b"
      dependIds:
        - resource-a
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          name: cycle-b
`, formName, policyTestNamespace, hubName)

				By("When attempting to create the LynqForm")
				cmd := exec.Command("kubectl", "apply", "-f", "-")
				cmd.Stdin = strings.NewReader(formYAML)
				output, err := cmd.CombinedOutput()

				By("Then the webhook should reject the request")
				Expect(err).To(HaveOccurred(), "LynqForm with cycle should be rejected")

				By("And the error message should indicate circular dependency")
				Expect(string(output)).To(Or(
					ContainSubstring("circular dependency"),
					ContainSubstring("dependency cycle"),
					ContainSubstring("cycle detected"),
				))
			})
		})
	})
})
