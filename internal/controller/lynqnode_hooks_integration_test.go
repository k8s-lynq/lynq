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

package controller

import (
	"context"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"

	batchv1 "k8s.io/api/batch/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/kubernetes/scheme"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/status"
)

// envtest runs no Job controller, so these scenarios finish hook Jobs by writing their status, as
// the Job controller would.
var _ = Describe("LynqNode lifecycle hooks", func() {
	var (
		ctx       context.Context
		namespace string
		r         *LynqNodeReconciler
	)

	BeforeEach(func() {
		ctx = context.Background()
		ns := &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{GenerateName: "hooks-"}}
		Expect(k8sClient.Create(ctx, ns)).To(Succeed())
		namespace = ns.Name
		r = &LynqNodeReconciler{
			Client:        k8sClient,
			Scheme:        scheme.Scheme,
			Recorder:      &fakeRecorder{},
			StatusManager: status.NewManager(k8sClient, status.WithSyncMode()),
		}
	})

	newNode := func(hooks *lynqv1.LifecycleHooks) *lynqv1.LynqNode {
		node := &lynqv1.LynqNode{
			ObjectMeta: metav1.ObjectMeta{
				Name:      "acme-web",
				Namespace: namespace,
				Annotations: map[string]string{
					"lynq.sh/hostOrUrl": "acme.example.com",
					"lynq.sh/activate":  "true",
					"lynq.sh/extra":     "{}",
					"lynq.sh/hubId":     "hub",
				},
				Finalizers: []string{LynqNodeFinalizer},
			},
			Spec: lynqv1.LynqNodeSpec{
				UID:         "acme",
				TemplateRef: "web",
				ConfigMaps: []lynqv1.TResource{{
					ID:           "settings",
					NameTemplate: "acme-settings",
					Spec: unstructured.Unstructured{Object: map[string]interface{}{
						"apiVersion": "v1", "kind": "ConfigMap",
						"data": map[string]interface{}{"plan": "basic"},
					}},
				}},
				Hooks: hooks,
			},
		}
		Expect(k8sClient.Create(ctx, node)).To(Succeed())
		return node
	}

	reconcile := func() {
		_, _ = r.Reconcile(ctx, ctrl.Request{NamespacedName: types.NamespacedName{Namespace: namespace, Name: "acme-web"}})
	}

	getNode := func() *lynqv1.LynqNode {
		node := &lynqv1.LynqNode{}
		Expect(k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: "acme-web"}, node)).To(Succeed())
		return node
	}

	configMapExists := func() bool {
		err := k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: "acme-settings"}, &corev1.ConfigMap{})
		return err == nil
	}

	finishJob := func(name string, succeeded bool) {
		job := &batchv1.Job{}
		Expect(k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, job)).To(Succeed())
		now := metav1.Now()
		job.Status.StartTime = &now
		if succeeded {
			job.Status.Succeeded = 1
			job.Status.CompletionTime = &now
			job.Status.Conditions = []batchv1.JobCondition{
				{Type: batchv1.JobSuccessCriteriaMet, Status: corev1.ConditionTrue, LastTransitionTime: now},
				{Type: batchv1.JobComplete, Status: corev1.ConditionTrue, LastTransitionTime: now},
			}
		} else {
			job.Status.Failed = 1
			job.Status.Conditions = []batchv1.JobCondition{
				{Type: batchv1.JobFailureTarget, Status: corev1.ConditionTrue, Reason: "BackoffLimitExceeded", LastTransitionTime: now},
				{Type: batchv1.JobFailed, Status: corev1.ConditionTrue, Reason: "BackoffLimitExceeded", LastTransitionTime: now},
			}
		}
		Expect(k8sClient.Status().Update(ctx, job)).To(Succeed())
	}

	migrate := func() lynqv1.THook {
		return lynqv1.THook{ID: "migrate", Spec: hookJobSpec("migrate")}
	}

	Context("with a preApply hook", func() {
		It("applies nothing until the migration succeeds, then becomes Ready", func() {
			By("creating a node whose form runs a migration before each revision")
			newNode(&lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{migrate()}})

			By("recording the migration Job name and starting it on the next reconcile")
			reconcile()
			reconcile()
			node := getNode()
			Expect(node.Status.Hooks).NotTo(BeNil())
			Expect(node.Status.Hooks.Phase).To(Equal(lynqv1.HookPhasePreApply))
			Expect(configMapExists()).To(BeFalse())
			ready := meta.FindStatusCondition(node.Status.Conditions, ConditionTypeReady)
			Expect(ready).NotTo(BeNil())
			Expect(ready.Status).To(Equal(metav1.ConditionFalse))
			Expect(ready.Reason).To(Equal(ReasonHookRunning))

			By("finishing the migration")
			finishJob(node.Status.Hooks.Current.Job, true)
			reconcile()

			node = getNode()
			Expect(configMapExists()).To(BeTrue())
			Expect(node.Status.Hooks.Phase).To(Equal(lynqv1.HookPhaseSynced))
			Expect(meta.IsStatusConditionTrue(node.Status.Conditions, ConditionTypeReady)).To(BeTrue())
		})

		It("degrades the node and keeps the revision out when the migration fails", func() {
			newNode(&lynqv1.LifecycleHooks{PreApply: []lynqv1.THook{migrate()}})
			reconcile()
			reconcile()
			finishJob(getNode().Status.Hooks.Current.Job, false)

			reconcile()

			node := getNode()
			Expect(configMapExists()).To(BeFalse())
			Expect(node.Status.Hooks.Phase).To(Equal(lynqv1.HookPhaseFailed))
			degraded := meta.FindStatusCondition(node.Status.Conditions, ConditionTypeDegraded)
			Expect(degraded).NotTo(BeNil())
			Expect(degraded.Status).To(Equal(metav1.ConditionTrue))
			Expect(degraded.Reason).To(Equal(ReasonHookFailed))
			Expect(classifyNode(node)).To(Equal(nodeHealthFailed), "maxSkew and the rollout status see a failed node")
		})
	})

	Context("with a postApply hook", func() {
		It("keeps the node not Ready until the smoke test succeeds", func() {
			newNode(&lynqv1.LifecycleHooks{PostApply: []lynqv1.THook{{ID: "smoke", Spec: hookJobSpec("smoke")}}})

			By("reconciling: the ConfigMap is applied and Ready, so the smoke test starts")
			reconcile()
			reconcile()
			node := getNode()
			Expect(configMapExists()).To(BeTrue())
			Expect(node.Status.Hooks.Phase).To(Equal(lynqv1.HookPhasePostApply))
			Expect(meta.IsStatusConditionTrue(node.Status.Conditions, ConditionTypeReady)).To(BeFalse())
			Expect(classifyNode(node)).To(Equal(nodeHealthProgressing))

			finishJob(node.Status.Hooks.Current.Job, true)
			reconcile()
			Expect(meta.IsStatusConditionTrue(getNode().Status.Conditions, ConditionTypeReady)).To(BeTrue())
		})
	})

	Context("with a postDelete hook", func() {
		It("cleans up the resources, runs the hook, then lets the node go", func() {
			newNode(&lynqv1.LifecycleHooks{PostDelete: []lynqv1.THook{{ID: "drop-branch", Spec: hookJobSpec("drop {{ .uid }}")}}})
			reconcile()
			Expect(configMapExists()).To(BeTrue())

			By("deleting the node")
			Expect(k8sClient.Delete(ctx, getNode())).To(Succeed())
			reconcile()

			node := getNode()
			Expect(node.Status.Hooks).NotTo(BeNil())
			Expect(node.Status.Hooks.Phase).To(Equal(lynqv1.HookPhasePostDelete))
			Expect(node.Finalizers).To(ContainElement(LynqNodeFinalizer), "the finalizer waits for the hook")
			job := &batchv1.Job{}
			Expect(k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: node.Status.Hooks.Current.Job}, job)).To(Succeed())
			Expect(job.OwnerReferences).To(BeEmpty())

			By("finishing the hook")
			finishJob(node.Status.Hooks.Current.Job, true)
			reconcile()

			err := k8sClient.Get(ctx, client.ObjectKeyFromObject(node), &lynqv1.LynqNode{})
			Expect(errors.IsNotFound(err)).To(BeTrue(), "the node is gone once the hook succeeded")
		})
	})
})
