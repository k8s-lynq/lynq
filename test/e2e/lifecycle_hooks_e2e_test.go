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
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/k8s-lynq/lynq/test/utils"
)

// hookJobYAML renders a hook entry whose Job runs one shell command and fails on the first error.
func hookJobYAML(id, command string) string {
	return fmt.Sprintf(`
      - id: %s
        timeoutSeconds: 120
        spec:
          apiVersion: batch/v1
          kind: Job
          spec:
            backoffLimit: 0
            template:
              spec:
                restartPolicy: Never
                containers:
                  - name: hook
                    image: busybox:1.36
                    command: ["sh", "-c", %q]`, id, command)
}

var _ = Describe("Lifecycle Hooks", Ordered, func() {
	var testTable string

	BeforeAll(func() {
		By("setting up test table")
		testTable = setupTestTable("hooks")
	})

	AfterAll(func() {
		By("cleaning up test table and resources")
		cleanupTestTable(testTable)
		cleanupTestResources()
	})

	const (
		hubName  = "hooks-hub"
		formName = "hooks-form"
		uid      = "hooks-test-uid"
	)
	nodeName := fmt.Sprintf("%s-%s", uid, formName)
	configMapName := fmt.Sprintf("%s-hooks-config", uid)

	nodeField := func(jsonpath string) func(g Gomega) string {
		return func(g Gomega) string {
			cmd := exec.Command("kubectl", "get", "lynqnode", nodeName, "-n", policyTestNamespace,
				"-o", "jsonpath="+jsonpath)
			output, err := utils.Run(cmd)
			g.Expect(err).NotTo(HaveOccurred())
			return output
		}
	}

	configMapExists := func() bool {
		cmd := exec.Command("kubectl", "get", "configmap", configMapName, "-n", policyTestNamespace)
		_, err := utils.Run(cmd)
		return err == nil
	}

	hookJobs := func(stage, jsonpath string) func(g Gomega) string {
		return func(g Gomega) string {
			cmd := exec.Command("kubectl", "get", "jobs", "-n", policyTestNamespace,
				"-l", fmt.Sprintf("lynq.sh/node=%s,lynq.sh/hook-stage=%s", nodeName, stage),
				"-o", "jsonpath="+jsonpath)
			output, err := utils.Run(cmd)
			g.Expect(err).NotTo(HaveOccurred())
			return output
		}
	}

	formWithHooks := func(hooks string) string {
		return fmt.Sprintf(`
  configMaps:
    - id: hooks-config
      nameTemplate: "{{ .uid }}-hooks-config"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          key: value
  hooks:%s
`, hooks)
	}

	BeforeEach(func() {
		By("creating a LynqHub")
		createHubWithTable(hubName, testTable)
	})

	AfterEach(func() {
		By("cleaning up test data and resources")
		deleteTestDataFromTable(testTable, uid)

		// A failing delete hook must not hold the next scenario's node: skip hooks on the way out.
		cmd := exec.Command("kubectl", "annotate", "lynqnode", nodeName, "-n", policyTestNamespace,
			"lynq.sh/skip-hooks=true", "--overwrite")
		_, _ = utils.Run(cmd)

		Eventually(func(g Gomega) {
			cmd := exec.Command("kubectl", "get", "lynqnode", nodeName, "-n", policyTestNamespace)
			_, err := utils.Run(cmd)
			g.Expect(err).To(HaveOccurred())
		}, policyTestTimeout, policyTestInterval).Should(Succeed())

		cmd = exec.Command("kubectl", "delete", "jobs", "-n", policyTestNamespace,
			"-l", "lynq.sh/node="+nodeName, "--ignore-not-found=true")
		_, _ = utils.Run(cmd)

		cmd = exec.Command("kubectl", "delete", "lynqform", formName, "-n", policyTestNamespace, "--ignore-not-found=true")
		_, _ = utils.Run(cmd)

		cmd = exec.Command("kubectl", "delete", "lynqhub", hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
		_, _ = utils.Run(cmd)

		time.Sleep(5 * time.Second)
	})

	Context("apply hooks that succeed", func() {
		It("runs preApply before the resources and postApply before the node is Ready", func() {
			By("Given a LynqForm with a preApply migration and a postApply smoke test")
			createForm(formName, hubName, formWithHooks(`
    preApply:`+hookJobYAML("migrate", "echo migrating {{ .uid }}")+`
    postApply:`+hookJobYAML("smoke", "echo smoke test {{ .uid }}")))

			By("When an active row is inserted")
			insertTestDataToTable(testTable, uid, true)
			waitForLynqNode(nodeName)

			By("Then the node reaches the Synced hook phase and is Ready")
			Eventually(nodeField("{.status.hooks.phase}"), policyTestTimeout, policyTestInterval).
				Should(Equal("Synced"))
			Eventually(nodeField(`{.status.conditions[?(@.type=="Ready")].status}`), policyTestTimeout, policyTestInterval).
				Should(Equal("True"))
			Expect(configMapExists()).To(BeTrue())

			By("And each apply hook ran as a Job owned by the LynqNode")
			Expect(hookJobs("preapply", "{.items[0].status.succeeded}")(Default)).To(Equal("1"))
			Expect(hookJobs("postapply", "{.items[0].status.succeeded}")(Default)).To(Equal("1"))
			Expect(hookJobs("preapply", "{.items[0].metadata.ownerReferences[0].kind}")(Default)).To(Equal("LynqNode"))
		})
	})

	Context("a preApply hook that fails", func() {
		It("keeps the revision out and degrades the node until a new revision fixes it", func() {
			By("Given a LynqForm whose preApply migration fails")
			createForm(formName, hubName, formWithHooks(`
    preApply:`+hookJobYAML("migrate", "echo broken migration; exit 1")))

			By("When an active row is inserted")
			insertTestDataToTable(testTable, uid, true)
			waitForLynqNode(nodeName)

			By("Then the node is Degraded with HookFailed and nothing is applied")
			Eventually(nodeField("{.status.hooks.phase}"), policyTestTimeout, policyTestInterval).
				Should(Equal("Failed"))
			Eventually(nodeField(`{.status.conditions[?(@.type=="Degraded")].reason}`), policyTestTimeout, policyTestInterval).
				Should(Equal("HookFailed"))
			Consistently(configMapExists, 15*time.Second, policyTestInterval).Should(BeFalse())

			By("When the LynqForm is fixed")
			createForm(formName, hubName, formWithHooks(`
    preApply:`+hookJobYAML("migrate", "echo fixed migration")))

			By("Then the new revision runs its migration and is applied")
			Eventually(nodeField("{.status.hooks.phase}"), policyTestTimeout, policyTestInterval).
				Should(Equal("Synced"))
			Eventually(configMapExists, policyTestTimeout, policyTestInterval).Should(BeTrue())
			Eventually(nodeField(`{.status.conditions[?(@.type=="Ready")].status}`), policyTestTimeout, policyTestInterval).
				Should(Equal("True"))
		})
	})

	Context("a postDelete hook", func() {
		It("runs after the cleanup with the delete reason, then lets the node go", func() {
			By("Given a LynqForm with a postDelete hook and a Ready node")
			createForm(formName, hubName, formWithHooks(`
    postDelete:`+hookJobYAML("farewell", "echo removing {{ .uid }} because {{ .deleteReason }}")))
			insertTestDataToTable(testTable, uid, true)
			waitForLynqNode(nodeName)
			Eventually(configMapExists, policyTestTimeout, policyTestInterval).Should(BeTrue())
			Eventually(nodeField(`{.status.conditions[?(@.type=="Ready")].status}`), policyTestTimeout, policyTestInterval).
				Should(Equal("True"))

			By("When the row is deleted")
			deleteTestDataFromTable(testTable, uid)

			By("Then the hook Job runs, rendered with the row-deleted reason and without an owner")
			Eventually(hookJobs("postdelete", "{.items[0].spec.template.spec.containers[0].command[2]}"),
				policyTestTimeout, policyTestInterval).Should(ContainSubstring("because row-deleted"))
			Expect(hookJobs("postdelete", "{.items[0].metadata.ownerReferences}")(Default)).To(BeEmpty())
			Eventually(hookJobs("postdelete", "{.items[0].status.succeeded}"), policyTestTimeout, policyTestInterval).
				Should(Equal("1"))

			By("And the node and its resources are gone")
			Eventually(func(g Gomega) {
				cmd := exec.Command("kubectl", "get", "lynqnode", nodeName, "-n", policyTestNamespace)
				_, err := utils.Run(cmd)
				g.Expect(err).To(HaveOccurred())
			}, policyTestTimeout, policyTestInterval).Should(Succeed())
			Eventually(configMapExists, policyTestTimeout, policyTestInterval).Should(BeFalse())
		})

		It("holds the finalizer while the hook fails and lets go once skipped", func() {
			By("Given a LynqForm whose postDelete hook fails and a Ready node")
			createForm(formName, hubName, formWithHooks(`
    postDelete:`+hookJobYAML("farewell", "echo cannot reach the external system; exit 1")))
			insertTestDataToTable(testTable, uid, true)
			waitForLynqNode(nodeName)
			Eventually(nodeField(`{.status.conditions[?(@.type=="Ready")].status}`), policyTestTimeout, policyTestInterval).
				Should(Equal("True"))

			By("When the row is deleted")
			deleteTestDataFromTable(testTable, uid)

			By("Then the hook fails and the node stays, waiting to retry")
			Eventually(hookJobs("postdelete", "{.items[0].status.failed}"), policyTestTimeout, policyTestInterval).
				Should(Equal("1"))
			Consistently(nodeField("{.metadata.finalizers}"), 15*time.Second, policyTestInterval).
				Should(ContainSubstring("lynqnode.operator.lynq.sh/finalizer"))

			By("When an operator skips the hooks")
			cmd := exec.Command("kubectl", "annotate", "lynqnode", nodeName, "-n", policyTestNamespace,
				"lynq.sh/skip-hooks=true", "--overwrite")
			_, err := utils.Run(cmd)
			Expect(err).NotTo(HaveOccurred())

			By("Then the deletion finishes")
			Eventually(func(g Gomega) {
				cmd := exec.Command("kubectl", "get", "lynqnode", nodeName, "-n", policyTestNamespace)
				_, err := utils.Run(cmd)
				g.Expect(err).To(HaveOccurred())
			}, policyTestTimeout, policyTestInterval).Should(Succeed())
		})
	})
})
