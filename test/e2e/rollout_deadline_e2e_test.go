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

// Rollout Progress Deadline runs as its own CI group: each scenario waits out a
// progressDeadlineSeconds of 60s (the minimum) plus the LynqForm controller's 1-minute requeue.
var _ = Describe("Rollout Progress Deadline", Ordered, func() {
	const (
		hubName  = "deadline-hub"
		formName = "deadline-form"
		// The minimum the CRD allows.
		progressDeadline = 60 * time.Second
		// A stalled node is reported within one deadline plus one LynqForm requeue (1 minute).
		stallReportWindow = progressDeadline + time.Minute + 30*time.Second
	)

	var (
		testTable string
		uids      = []string{"deadline-node-1", "deadline-node-2"}
	)

	nodeName := func(uid string) string { return fmt.Sprintf("%s-%s", uid, formName) }
	deploymentName := func(uid string) string { return uid + "-gated-deploy" }

	BeforeAll(func() {
		By("setting up test table")
		testTable = setupTestTable("rollout_deadline")

		By("Given a LynqHub with two active rows")
		createHubWithTable(hubName, testTable)
		for _, uid := range uids {
			insertTestDataToTable(testTable, uid, true)
		}

		By("And a serial rollout (maxSkew=1, progressDeadlineSeconds=60) whose Deployments are Ready")
		applyDeadlineForm(formName, hubName, deadlineFormRevision{release: "v1"})
		Eventually(func(g Gomega) {
			for _, uid := range uids {
				g.Expect(lynqNodeField(nodeName(uid), readyConditionPath)).To(Equal("True"))
			}
			g.Expect(formField(formName, rolloutPhasePath)).To(Equal("Complete"))
		}, 3*time.Minute, policyTestInterval).Should(Succeed())

		By("And the hub records each node's completed update on the node")
		Eventually(func(g Gomega) {
			for _, uid := range uids {
				expectUpdateCompleted(g, nodeName(uid))
			}
		}, time.Minute, policyTestInterval).Should(Succeed())
	})

	AfterAll(func() {
		By("cleaning up test table and resources")
		for _, uid := range uids {
			deleteTestDataFromTable(testTable, uid)
		}
		cmd := exec.Command("kubectl", "delete", "lynqform", formName, "-n", policyTestNamespace, "--ignore-not-found=true")
		_, _ = utils.Run(cmd)
		cmd = exec.Command("kubectl", "delete", "lynqhub", hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
		_, _ = utils.Run(cmd)
		cleanupTestTable(testTable)
		cleanupTestResources()
	})

	It("should report the rollout Failed when a RollingUpdate's new pod never becomes Ready while the old pod keeps serving", func() {
		By("When the LynqForm switches to RollingUpdate and to a readiness probe that never passes")
		// With one replica, RollingUpdate surges a new pod and keeps the old one until the new one
		// is available. The old pod keeps ready and available at 1 and the surge pod makes updated
		// 1, so every count equals replicas while the new spec never serves. Only status.replicas
		// (2: both pods) shows the rollout is unfinished. A controller that judged the counts alone
		// called the node Ready, and the rollout stayed InProgress forever.
		applyDeadlineForm(formName, hubName, deadlineFormRevision{
			release: "v2", readinessCommand: []string{"false"}, timeoutSeconds: 900, rollingUpdate: true,
		})
		targetGen := formField(formName, "{.metadata.generation}")

		By("Then exactly one node is updated, and it is not Ready although its old pod still serves")
		var stuck, waiting string
		Eventually(func(g Gomega) {
			var updated []string
			for _, uid := range uids {
				gen, err := lynqNodeField(nodeName(uid), templateGenerationPath)
				g.Expect(err).NotTo(HaveOccurred())
				if gen == targetGen {
					updated = append(updated, uid)
				}
			}
			g.Expect(updated).To(HaveLen(1))
			stuck = updated[0]
			replicas, err := deploymentField(deploymentName(stuck), "{.status.replicas}")
			g.Expect(err).NotTo(HaveOccurred())
			g.Expect(replicas).To(Equal("2"), "the surge pod and the old pod must both exist")
			g.Expect(lynqNodeField(nodeName(stuck), readyConditionPath)).To(Equal("False"))
		}, policyTestTimeout, policyTestInterval).Should(Succeed())
		for _, uid := range uids {
			if uid != stuck {
				waiting = uid
			}
		}
		Consistently(func(g Gomega) {
			g.Expect(lynqNodeField(nodeName(stuck), readyConditionPath)).To(Equal("False"))
		}, 20*time.Second, policyTestInterval).Should(Succeed())

		By("And once the deadline has passed, the rollout is Failed and names the stuck node")
		Eventually(func(g Gomega) {
			g.Expect(formField(formName, rolloutPhasePath)).To(Equal("Failed"))
			g.Expect(formField(formName, rolloutMessagePath)).To(ContainSubstring(nodeName(stuck) + " (not Ready within 60s)"))
		}, stallReportWindow, policyTestInterval).Should(Succeed())

		By("And the stuck node keeps its maxSkew slot, so the other node is not updated")
		Consistently(func(g Gomega) {
			g.Expect(lynqNodeField(nodeName(waiting), templateGenerationPath)).NotTo(Equal(targetGen))
			g.Expect(formField(formName, rolloutPhasePath)).To(Equal("Failed"))
		}, 30*time.Second, policyTestInterval).Should(Succeed())
	})
})

// deploymentField reads a JSONPath field of a Deployment in the policy test namespace.
func deploymentField(name, path string) (string, error) {
	cmd := exec.Command("kubectl", "get", "deployment", name, "-n", policyTestNamespace, "-o", "jsonpath="+path)
	return utils.Run(cmd)
}

const (
	rolloutPhasePath       = "{.status.rollout.phase}"
	rolloutMessagePath     = "{.status.rollout.message}"
	templateGenerationPath = `{.metadata.annotations.lynq\.sh/template-generation}`
	rolloutCompletedPath   = `{.metadata.annotations.lynq\.sh/rollout-completed-generation}`
)

// expectUpdateCompleted asserts that the hub recorded the node's current update as completed.
func expectUpdateCompleted(g Gomega, node string) {
	gen, err := lynqNodeField(node, templateGenerationPath)
	g.Expect(err).NotTo(HaveOccurred())
	g.Expect(gen).NotTo(BeEmpty())
	completed, err := lynqNodeField(node, rolloutCompletedPath)
	g.Expect(err).NotTo(HaveOccurred())
	g.Expect(completed).To(Equal(gen))
}

// deadlineFormRevision is one version of the Rollout Progress Deadline LynqForm.
type deadlineFormRevision struct {
	release          string   // value of the RELEASE env var, so every revision changes the spec
	readinessCommand []string // nil: the gated probe (ready unless restarted outside Lynq)
	timeoutSeconds   int      // the resource's timeoutSeconds; 0 means 300
	rollingUpdate    bool     // RollingUpdate instead of Recreate: the old pod serves until the new one is available
}

// applyDeadlineForm creates or updates the LynqForm: maxSkew=1, progressDeadlineSeconds=60 and a
// one-replica Deployment per node.
//
// The Deployment is gated like the Readiness Regression one: a pod marks itself ready unless a
// `kubectl rollout restart` created it. With the default Recreate strategy the old pod goes down
// first, so a restart holds the Deployment not ready. rev.rollingUpdate
// switches to RollingUpdate, where the old pod keeps serving until the new one is available.
func applyDeadlineForm(name, hubName string, rev deadlineFormRevision) {
	if rev.readinessCommand == nil {
		rev.readinessCommand = []string{"test", "-f", "/tmp/ready"}
	}
	if rev.timeoutSeconds == 0 {
		rev.timeoutSeconds = 300
	}
	strategy := "Recreate"
	if rev.rollingUpdate {
		strategy = "RollingUpdate"
	}
	formYAML := fmt.Sprintf(`
apiVersion: operator.lynq.sh/v1
kind: LynqForm
metadata:
  name: %[1]s
  namespace: %[2]s
spec:
  hubId: %[3]s
  rollout:
    maxSkew: 1
    progressDeadlineSeconds: 60
  deployments:
    - id: gated-deployment
      nameTemplate: "{{ .uid }}-gated-deploy"
      waitForReady: true
      timeoutSeconds: %[4]d
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 1
          strategy:
            type: %[7]s
          selector:
            matchLabels:
              app: "{{ .uid }}-gated"
          template:
            metadata:
              labels:
                app: "{{ .uid }}-gated"
            spec:
              terminationGracePeriodSeconds: 0
              containers:
              - name: app
                image: busybox:1.36
                command: ["sh", "-c", "grep -q restartedAt /etc/podinfo/annotations || touch /tmp/ready; exec sleep 3600"]
                env:
                - name: RELEASE
                  value: %[5]q
                readinessProbe:
                  exec:
                    command: %[6]s
                  periodSeconds: 2
                volumeMounts:
                - name: podinfo
                  mountPath: /etc/podinfo
              volumes:
              - name: podinfo
                downwardAPI:
                  items:
                  - path: annotations
                    fieldRef:
                      fieldPath: metadata.annotations
`, name, policyTestNamespace, hubName, rev.timeoutSeconds, rev.release, yamlFlowList(rev.readinessCommand), strategy)

	cmd := exec.Command("kubectl", "apply", "-f", "-")
	cmd.Stdin = utils.StringReader(formYAML)
	_, err := utils.Run(cmd)
	Expect(err).NotTo(HaveOccurred())
}

// formField returns a jsonpath field of a LynqForm.
func formField(name, jsonPath string) string {
	cmd := exec.Command("kubectl", "get", "lynqform", name, "-n", policyTestNamespace, "-o", "jsonpath="+jsonPath)
	output, err := utils.Run(cmd)
	Expect(err).NotTo(HaveOccurred())
	return strings.TrimSpace(output)
}
