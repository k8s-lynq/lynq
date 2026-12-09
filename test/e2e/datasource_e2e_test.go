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

var _ = Describe("Datasource Behavior", Ordered, func() {
	var testTable string

	BeforeAll(func() {
		By("setting up test table")
		testTable = setupTestTable("datasource")
	})

	AfterAll(func() {
		By("cleaning up test table and resources")
		cleanupTestTable(testTable)
		cleanupTestResources()
	})

	Context("Database Synchronization", func() {
		Describe("syncInterval polling behavior", func() {
			const (
				hubName  = "sync-interval-hub"
				formName = "sync-interval-form"
				uid1     = "sync-test-tenant-1"
				uid2     = "sync-test-tenant-2"
			)

			BeforeEach(func() {
				// Create hub with 10s sync interval for faster testing
				hubYAML := GetTestDatasource().HubYAML(hubName, policyTestNamespace, sharedDBNamespace, "10s", testTable, map[string]string{"uid": "id", "activate": "active"}, nil)
				cmd := exec.Command("kubectl", "apply", "-f", "-")
				cmd.Stdin = utils.StringReader(hubYAML)
				_, err := utils.Run(cmd)
				Expect(err).NotTo(HaveOccurred())

				createForm(formName, hubName, `
  configMaps:
    - id: test-config
      nameTemplate: "{{ .uid }}-config"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          tenant-id: "{{ .uid }}"
`)
			})

			AfterEach(func() {
				deleteTestDataFromTable(testTable, uid1)
				deleteTestDataFromTable(testTable, uid2)

				cmd := exec.Command("kubectl", "delete", "lynqform", formName, "-n", policyTestNamespace, "--ignore-not-found=true")
				_, _ = utils.Run(cmd)

				cmd = exec.Command("kubectl", "delete", "lynqhub", hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
				_, _ = utils.Run(cmd)

				// Wait for cleanup
				time.Sleep(3 * time.Second)
			})

			It("should create new LynqNode when a new row is added to the database", func() {
				By("Given test data in MySQL with one active row")
				insertTestDataToTable(testTable, uid1, true)

				expectedNodeName1 := fmt.Sprintf("%s-%s", uid1, formName)
				By("When LynqHub controller syncs and creates first LynqNode")
				waitForLynqNode(expectedNodeName1)

				By("And a new row is added to the database")
				insertTestDataToTable(testTable, uid2, true)

				By("Then after sync interval, a new LynqNode should be created automatically")
				expectedNodeName2 := fmt.Sprintf("%s-%s", uid2, formName)
				Eventually(func(g Gomega) {
					cmd := exec.Command("kubectl", "get", "lynqnode", expectedNodeName2, "-n", policyTestNamespace)
					_, err := utils.Run(cmd)
					g.Expect(err).NotTo(HaveOccurred())
				}, 30*time.Second, 2*time.Second).Should(Succeed())

				By("And the Hub status.desired should reflect 2 nodes")
				Eventually(func(g Gomega) {
					cmd := exec.Command("kubectl", "get", "lynqhub", hubName, "-n", policyTestNamespace,
						"-o", "jsonpath={.status.desired}")
					output, err := utils.Run(cmd)
					g.Expect(err).NotTo(HaveOccurred())
					g.Expect(output).To(Equal("2"))
				}, policyTestTimeout, policyTestInterval).Should(Succeed())
			})
		})

		Describe("activate value change behavior", func() {
			const (
				hubName  = "activate-change-hub"
				formName = "activate-change-form"
				uid      = "activate-change-tenant"
			)

			BeforeEach(func() {
				createHubWithTable(hubName, testTable)
				createForm(formName, hubName, `
  configMaps:
    - id: test-config
      nameTemplate: "{{ .uid }}-config"
      spec:
        apiVersion: v1
        kind: ConfigMap
        data:
          tenant-id: "{{ .uid }}"
`)
			})

			AfterEach(func() {
				deleteTestDataFromTable(testTable, uid)

				cmd := exec.Command("kubectl", "delete", "lynqform", formName, "-n", policyTestNamespace, "--ignore-not-found=true")
				_, _ = utils.Run(cmd)

				cmd = exec.Command("kubectl", "delete", "lynqhub", hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
				_, _ = utils.Run(cmd)

				time.Sleep(3 * time.Second)
			})

			It("should delete LynqNode when activate value changes to false", func() {
				By("Given a LynqNode that is Ready with active=true")
				insertTestDataToTable(testTable, uid, true)

				expectedNodeName := fmt.Sprintf("%s-%s", uid, formName)
				waitForLynqNode(expectedNodeName)

				// Wait for LynqNode to be Ready
				Eventually(func(g Gomega) {
					cmd := exec.Command("kubectl", "get", "lynqnode", expectedNodeName, "-n", policyTestNamespace,
						"-o", "jsonpath={.status.conditions[?(@.type=='Ready')].status}")
					output, err := utils.Run(cmd)
					g.Expect(err).NotTo(HaveOccurred())
					g.Expect(output).To(Equal("True"))
				}, policyTestTimeout, policyTestInterval).Should(Succeed())

				By("When the activate value is changed to false in the database")
				updateSQL := fmt.Sprintf("UPDATE %s SET active=FALSE WHERE id='%s';", testTable, uid)
				_, err := GetTestDatasource().ExecSQL(sharedDBNamespace, updateSQL)
				Expect(err).NotTo(HaveOccurred())

				By("Then the LynqNode should be deleted after sync")
				Eventually(func(g Gomega) {
					cmd := exec.Command("kubectl", "get", "lynqnode", expectedNodeName, "-n", policyTestNamespace)
					_, err := utils.Run(cmd)
					g.Expect(err).To(HaveOccurred()) // Node should not exist
				}, 30*time.Second, 2*time.Second).Should(Succeed())

				By("And the Hub status.desired should be 0 (or empty due to omitempty)")
				Eventually(func(g Gomega) {
					cmd := exec.Command("kubectl", "get", "lynqhub", hubName, "-n", policyTestNamespace,
						"-o", "jsonpath={.status.desired}")
					output, err := utils.Run(cmd)
					g.Expect(err).NotTo(HaveOccurred())
					// With omitempty, 0 value is serialized as empty string in jsonpath
					g.Expect(output).To(SatisfyAny(Equal("0"), Equal("")))
				}, policyTestTimeout, policyTestInterval).Should(Succeed())
			})
		})
	})
})
