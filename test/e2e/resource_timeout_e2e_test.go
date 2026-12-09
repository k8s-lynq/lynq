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
	"strconv"
	"strings"
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	"github.com/k8s-lynq/lynq/test/utils"
)

// A `kubectl rollout restart` of a long-Ready Deployment is a disruption Lynq did not start.
// timeoutSeconds measures whether Lynq's own change became Ready, so the restart must surface as
// Ready=False only: no ReadinessTimeout, no failed resources, no Degraded condition. The
// remaining readiness-regression cases are covered by unit tests in internal/controller.
//
// The Deployment is gated: a pod that carries the kubectl.kubernetes.io/restartedAt annotation a
// restart adds stays unready until the test opens its gate. A restart therefore keeps the
// Deployment not ready for exactly as long as a scenario needs, however fast or slow the cluster.
var _ = Describe("Readiness Regression", Ordered, func() {
	var testTable string

	BeforeAll(func() {
		By("setting up test table")
		testTable = setupTestTable("readiness_regression")
	})

	AfterAll(func() {
		By("cleaning up test table and resources")
		cleanupTestTable(testTable)
		cleanupTestResources()
	})

	Context("when a previously ready Deployment is restarted after its timeout has elapsed", func() {
		// Longer than the 10s timeout plus the 30s periodic requeue, with margin: a controller
		// that timed the restart would have failed it before the gate opens.
		const gateHoldWindow = 60 * time.Second

		var (
			run int
			d   *steadyDeployment
		)

		BeforeEach(func() {
			run++
			d = newGatedDeployment("restart", run)
			d.givenReadyPastItsTimeout(testTable)
		})

		AfterEach(func() {
			d.cleanup(testTable)
		})

		It("should not fail the Deployment while an external rollout restart replaces its pods", func() {
			timeoutEventsBefore := readinessTimeoutEventCount(d.nodeName)

			By("When the Deployment is restarted outside Lynq")
			d.rolloutRestart()
			d.waitUntilSeenNotReady()

			d.expectHeldRestartIsNotAFailure(timeoutEventsBefore, gateHoldWindow)
			d.openGateUntilReady()
			Expect(readinessTimeoutEventCount(d.nodeName)).To(Equal(timeoutEventsBefore))
		})
	})
})

const (
	readyConditionPath    = "{.status.conditions[?(@.type=='Ready')].status}"
	degradedConditionPath = "{.status.conditions[?(@.type=='Degraded')].status}"
	failedResourcesPath   = "{.status.failedResources}"
)

// steadyDeployment is one It's LynqHub, LynqForm and LynqNode around a 2-replica Deployment
// with a 10s readiness timeout. Every It gets its own names and pod label, so a previous It's
// objects that are still terminating can neither collide with this one's nor match its pod
// selector.
type steadyDeployment struct {
	hubName, formName, uid, nodeName string
	deploymentName, label, appLabel  string
	// readinessDelaySeconds is how long every pod is unready after it starts.
	readinessDelaySeconds int
	// gated Deployments are recreated rather than rolled, and a pod that a rollout restart
	// created stays unready until openGate marks it ready.
	gated bool
}

func newSteadyDeployment(prefix string, run, readinessDelaySeconds int) *steadyDeployment {
	d := &steadyDeployment{
		hubName:               fmt.Sprintf("%s-hub-%d", prefix, run),
		formName:              fmt.Sprintf("%s-form-%d", prefix, run),
		uid:                   fmt.Sprintf("%s-uid-%d", prefix, run),
		label:                 fmt.Sprintf("%s-test-%d", prefix, run),
		readinessDelaySeconds: readinessDelaySeconds,
	}
	d.nodeName = fmt.Sprintf("%s-%s", d.uid, d.formName)
	d.deploymentName = d.uid + "-steady-deploy"
	d.appLabel = "app=" + d.label
	return d
}

// newGatedDeployment returns a steadyDeployment whose original pods are ready at once and whose
// restarted pods stay unready until the test opens their gate.
//
// The default rolling update of a 2-replica Deployment surges one pod and keeps both old pods
// available, so a restart would leave availableReplicas at 2 and the Deployment Ready the whole
// time. Recreate takes every old pod down first, so the Deployment is not ready until the gate
// opens.
func newGatedDeployment(prefix string, run int) *steadyDeployment {
	d := newSteadyDeployment(prefix, run, 0)
	d.gated = true
	return d
}

// applyForm creates the LynqForm.
func (d *steadyDeployment) applyForm() {
	command := []string{"sh", "-c", "sleep 3600"}
	strategy, volumeMounts, volumes := "", "", ""
	if d.gated {
		// The pod reads its own annotations through the downward API: only a pod without
		// restartedAt marks itself ready.
		command = []string{"sh", "-c", "grep -q restartedAt /etc/podinfo/annotations || touch /tmp/ready; exec sleep 3600"}
		strategy = `
          strategy:
            type: Recreate`
		volumeMounts = `
                volumeMounts:
                - name: podinfo
                  mountPath: /etc/podinfo`
		volumes = `
              volumes:
              - name: podinfo
                downwardAPI:
                  items:
                  - path: annotations
                    fieldRef:
                      fieldPath: metadata.annotations`
	}
	readinessCommand := []string{"true"}
	if d.gated {
		readinessCommand = []string{"test", "-f", "/tmp/ready"}
	}
	createForm(d.formName, d.hubName, fmt.Sprintf(`
  deployments:
    - id: steady-deployment
      nameTemplate: "{{ .uid }}-steady-deploy"
      waitForReady: true
      timeoutSeconds: 10
      spec:
        apiVersion: apps/v1
        kind: Deployment
        spec:
          replicas: 2%[5]s
          selector:
            matchLabels:
              app: %[1]s
          template:
            metadata:
              labels:
                app: %[1]s
            spec:
              terminationGracePeriodSeconds: 0
              containers:
              - name: app
                image: busybox:1.36
                command: %[4]s
                readinessProbe:
                  exec:
                    command: %[3]s
                  initialDelaySeconds: %[2]d
                  periodSeconds: 2%[6]s%[7]s
`, d.label, d.readinessDelaySeconds, yamlFlowList(readinessCommand), yamlFlowList(command),
		strategy, volumeMounts, volumes))
}

// yamlFlowList renders strings as a YAML flow sequence, e.g. ["sh", "-c", "sleep 3600"].
func yamlFlowList(items []string) string {
	quoted := make([]string, len(items))
	for i, item := range items {
		quoted[i] = strconv.Quote(item)
	}
	return "[" + strings.Join(quoted, ", ") + "]"
}

// givenReadyPastItsTimeout creates the hub, the form and the row, waits for the LynqNode to be
// Ready, and then lets it stay Ready for longer than its timeout.
func (d *steadyDeployment) givenReadyPastItsTimeout(testTable string) {
	By("creating a LynqHub")
	createHubWithTable(d.hubName, testTable)

	By("and a LynqForm with a 2-replica Deployment and a 10s readiness timeout")
	d.applyForm()

	By("and active data in MySQL")
	insertTestDataToTable(testTable, d.uid, true)
	waitForLynqNode(d.nodeName)

	By("and the LynqNode has become Ready")
	Eventually(func(g Gomega) {
		g.Expect(lynqNodeField(d.nodeName, readyConditionPath)).To(Equal("True"))
	}, policyTestTimeout, policyTestInterval).Should(Succeed())

	By("and it has stayed Ready for longer than its timeout")
	time.Sleep(15 * time.Second)
	Expect(lynqNodeField(d.nodeName, readyConditionPath)).To(Equal("True"))
}

// cleanup deletes this run's objects and waits until every one of them is gone.
func (d *steadyDeployment) cleanup(testTable string) {
	By("cleaning up test data and resources")
	deleteTestDataFromTable(testTable, d.uid)

	cmd := exec.Command("kubectl", "delete", "lynqform", d.formName, "-n", policyTestNamespace, "--ignore-not-found=true")
	_, _ = utils.Run(cmd)
	cmd = exec.Command("kubectl", "delete", "deployment", d.deploymentName, "-n", policyTestNamespace,
		"--ignore-not-found=true", "--wait=false")
	_, _ = utils.Run(cmd)
	cmd = exec.Command("kubectl", "delete", "lynqhub", d.hubName, "-n", policyTestNamespace, "--ignore-not-found=true")
	_, _ = utils.Run(cmd)

	By("and waiting until every object of this run is gone")
	for _, obj := range [][2]string{
		{"lynqnode", d.nodeName},
		{"lynqform", d.formName},
		{"lynqhub", d.hubName},
		{"deployment", d.deploymentName},
	} {
		Eventually(func(g Gomega) {
			cmd := exec.Command("kubectl", "get", obj[0], obj[1], "-n", policyTestNamespace)
			output, err := utils.Run(cmd)
			g.Expect(err).To(HaveOccurred(), "%s/%s still exists", obj[0], obj[1])
			g.Expect(output).To(ContainSubstring("NotFound"))
		}, policyTestTimeout, policyTestInterval).Should(Succeed())
	}
}

// rolloutRestart restarts the Deployment the way an operator would, outside Lynq.
func (d *steadyDeployment) rolloutRestart() {
	cmd := exec.Command("kubectl", "rollout", "restart", "deployment/"+d.deploymentName, "-n", policyTestNamespace)
	_, err := utils.Run(cmd)
	Expect(err).NotTo(HaveOccurred())
}

// waitUntilSeenNotReady waits until the controller has reported the LynqNode not Ready, so a
// following template change is applied while the controller already knows of the disruption.
func (d *steadyDeployment) waitUntilSeenNotReady() {
	Eventually(func(g Gomega) {
		g.Expect(lynqNodeField(d.nodeName, readyConditionPath)).To(Equal("False"))
	}, time.Minute, time.Second).Should(Succeed())
}

// openGate marks every running pod of a gated Deployment ready. A pod that is starting or
// terminating may refuse the exec; the caller retries until the Deployment is ready.
func (d *steadyDeployment) openGate() {
	cmd := exec.Command("kubectl", "get", "pods", "-n", policyTestNamespace, "-l", d.appLabel,
		"-o", `jsonpath={range .items[?(@.status.phase=="Running")]}{.metadata.name}{" "}{end}`)
	output, err := utils.Run(cmd)
	if err != nil {
		return
	}
	for _, pod := range strings.Fields(output) {
		cmd := exec.Command("kubectl", "exec", pod, "-n", policyTestNamespace, "-c", "app", "--", "touch", "/tmp/ready")
		_, _ = utils.Run(cmd)
	}
}

// openGateUntilReady opens the gate of every pod, including pods that start meanwhile, until the
// LynqNode is Ready again, and fails if the node counted the Deployment as failed meanwhile.
func (d *steadyDeployment) openGateUntilReady() {
	By("And once the restarted pods are let become ready, the LynqNode returns to Ready without being failed")
	sawFailed := false
	Eventually(func(g Gomega) {
		d.openGate()
		failed, err := lynqNodeField(d.nodeName, failedResourcesPath)
		g.Expect(err).NotTo(HaveOccurred())
		if failed != "" && failed != "0" {
			sawFailed = true
		}
		g.Expect(lynqNodeField(d.nodeName, readyConditionPath)).To(Equal("True"))
		g.Expect(lynqNodeField(d.nodeName, "{.status.readyResources}")).To(Equal("1"))
	}, policyTestTimeout, policyTestInterval).Should(Succeed())
	Expect(sawFailed).To(BeFalse(), "a Deployment that became ready must never have been counted as failed")
}

// deploymentField returns a jsonpath field of the Deployment.
func (d *steadyDeployment) deploymentField(jsonPath string) (string, error) {
	cmd := exec.Command("kubectl", "get", "deployment", d.deploymentName, "-n", policyTestNamespace, "-o", "jsonpath="+jsonPath)
	output, err := utils.Run(cmd)
	return strings.TrimSpace(output), err
}

// deploymentInt returns an integer jsonpath field of the Deployment; an absent field, such as a
// status counter the API server omits at zero, is 0.
func (d *steadyDeployment) deploymentInt(g Gomega, jsonPath string) int64 {
	raw, err := d.deploymentField(jsonPath)
	g.Expect(err).NotTo(HaveOccurred())
	if raw == "" {
		return 0
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	g.Expect(err).NotTo(HaveOccurred())
	return n
}

// expectNotFailed verifies the LynqNode has not counted the Deployment as failed, is not
// Degraded, and has recorded no ReadinessTimeout since the baseline.

// expectHeldRestartIsNotAFailure holds a gated Deployment's restart not ready for the whole
// window and verifies the LynqNode reports it not Ready only: never a failed resource,
// Degraded=True or a ReadinessTimeout.
func (d *steadyDeployment) expectHeldRestartIsNotAFailure(timeoutEventsBefore int, window time.Duration) {
	By("Then, while the restarted pods are held unready, the LynqNode is not Ready but never failed or Degraded")
	Consistently(func(g Gomega) {
		g.Expect(d.deploymentInt(g, "{.status.availableReplicas}")).To(BeNumerically("<", 2),
			"the restart must stay not ready for this window to mean anything")
		g.Expect(lynqNodeField(d.nodeName, readyConditionPath)).To(Equal("False"))
		g.Expect(lynqNodeField(d.nodeName, failedResourcesPath)).To(BeElementOf("", "0"),
			"a restarting, previously ready Deployment must not be counted as failed")
		g.Expect(lynqNodeField(d.nodeName, degradedConditionPath)).NotTo(Equal("True"),
			"a not-ready-only LynqNode must not be Degraded")
		g.Expect(readinessTimeoutEventCount(d.nodeName)).To(Equal(timeoutEventsBefore),
			"a restart Lynq did not start must not be timed out")
	}, window, policyTestInterval).Should(Succeed())
}

// lynqNodeField returns a jsonpath field of a LynqNode in the policy test namespace.
func lynqNodeField(nodeName, jsonPath string) (string, error) {
	cmd := exec.Command("kubectl", "get", "lynqnode", nodeName, "-n", policyTestNamespace, "-o", "jsonpath="+jsonPath)
	output, err := utils.Run(cmd)
	return strings.TrimSpace(output), err
}

// readinessTimeoutEventCount returns how many ReadinessTimeout events have been recorded for a
// LynqNode, including repeats aggregated into a single Event's count.
func readinessTimeoutEventCount(nodeName string) int {
	cmd := exec.Command("kubectl", "get", "events", "-n", policyTestNamespace,
		"--field-selector", "involvedObject.name="+nodeName+",reason=ReadinessTimeout",
		"-o", "jsonpath={range .items[*]}count={.count}{\"\\n\"}{end}")
	output, err := utils.Run(cmd)
	Expect(err).NotTo(HaveOccurred())

	total := 0
	for _, line := range strings.Fields(output) {
		raw := strings.TrimPrefix(line, "count=")
		if raw == "" {
			total++ // an Event without an aggregated count occurred once
			continue
		}
		n, err := strconv.Atoi(raw)
		Expect(err).NotTo(HaveOccurred())
		total += n
	}
	return total
}
