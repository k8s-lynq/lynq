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

// Switching a live resource's patchStrategy to apply. merge and replace write as an Update
// field manager, apply as an Apply one, and only a real API server tells the two apart.

import (
	"context"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
)

var _ = Describe("Switching patchStrategy to apply (envtest)", func() {
	const (
		nodeName   = "node-a"
		cmName     = "uid-a-config"
		deployName = "uid-a-app"
	)

	var h *envHarness

	BeforeEach(func() {
		h = newEnvHarness()
	})

	resources := func(strategy lynqv1.PatchStrategy, policy lynqv1.ConflictPolicy, data map[string]interface{}, containers ...interface{}) func(*lynqv1.LynqNodeSpec) {
		return func(s *lynqv1.LynqNodeSpec) {
			opt := func(r *lynqv1.TResource) { r.PatchStrategy, r.ConflictPolicy = strategy, policy }
			deploy := envDeploymentObject("switch", "busybox:1.36", nil)
			podSpec := deploy["spec"].(map[string]interface{})["template"].(map[string]interface{})["spec"].(map[string]interface{})
			podSpec["containers"] = containers
			s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName, data, opt)}
			s.Deployments = []lynqv1.TResource{envResource("app", deployName, deploy, opt, withWaitForReady(false))}
		}
	}
	container := func(name string, env ...string) map[string]interface{} {
		c := map[string]interface{}{"name": name, "image": "busybox:1.36"}
		vars := []interface{}{}
		for _, e := range env {
			vars = append(vars, map[string]interface{}{"name": e, "value": "1"})
		}
		if len(vars) > 0 {
			c["env"] = vars
		}
		return c
	}

	DescribeTable("behaves as if the resource had been created with apply",
		func(from lynqv1.PatchStrategy, policy lynqv1.ConflictPolicy) {
			before := map[string]interface{}{"keep": "1", "drop": "1"}
			h.createNode(nodeName, "uid-a", resources(from, policy, before, container("app", "KEEP", "DROP"), container("sidecar")))

			By("when only patchStrategy changes, and then the template adds and changes fields")
			h.updateNode(nodeName, resources(lynqv1.PatchStrategyApply, policy, before, container("app", "KEEP", "DROP"), container("sidecar")))
			node := h.updateNode(nodeName, resources(lynqv1.PatchStrategyApply, policy,
				map[string]interface{}{"keep": "2", "drop": "1", "add": "1"},
				container("app", "KEEP", "DROP", "ADD"), container("sidecar")))

			By("then they are applied without a conflict")
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"keep": "2", "drop": "1", "add": "1"}))
			Expect(getDeployment(h.ctx, h.ns, deployName).Spec.Template.Spec.Containers[0].Env).To(HaveLen(3))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			Expect(h.recorder.count("ResourceConflict")).To(BeZero())

			By("and fields removed from the template are removed from the live objects")
			h.updateNode(nodeName, resources(lynqv1.PatchStrategyApply, policy, map[string]interface{}{"keep": "2"}, container("app", "KEEP")))
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"keep": "2"}))
			containers := getDeployment(h.ctx, h.ns, deployName).Spec.Template.Spec.Containers
			Expect(containers).To(ConsistOf(HaveField("Name", "app")))
			Expect(containers[0].Env).To(ConsistOf(corev1.EnvVar{Name: "KEEP", Value: "1"}))
		},
		Entry("from merge under Stuck", lynqv1.PatchStrategyMerge, lynqv1.ConflictPolicyStuck),
		Entry("from merge under Force", lynqv1.PatchStrategyMerge, lynqv1.ConflictPolicyForce),
		Entry("from replace under Stuck", lynqv1.PatchStrategyReplace, lynqv1.ConflictPolicyStuck),
		Entry("from replace under Force", lynqv1.PatchStrategyReplace, lynqv1.ConflictPolicyForce),
		Entry("from apply, the reference", lynqv1.PatchStrategyApply, lynqv1.ConflictPolicyStuck),
	)

	const (
		ssa     = lynqv1.PatchStrategyApply
		merge   = lynqv1.PatchStrategyMerge
		replace = lynqv1.PatchStrategyReplace
		stuck   = lynqv1.ConflictPolicyStuck
		force   = lynqv1.ConflictPolicyForce
	)
	// writeAs makes Lynq's own writes to the child resources go out as an older Lynq sent them, and
	// drops the managedFields patch it did not have. It returns the undo.
	writeAs := func(manager client.FieldOwner) func() {
		current := h.r.Client
		h.r.Client = interceptClient(interceptor.Funcs{
			Create: func(ctx context.Context, c client.WithWatch, obj client.Object, opts ...client.CreateOption) error {
				return c.Create(ctx, obj, append(opts, manager)...)
			},
			Patch: func(ctx context.Context, c client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
				if patch.Type() == types.JSONPatchType {
					return nil
				}
				if patch.Type() != types.ApplyPatchType {
					opts = append(opts, manager)
				}
				return c.Patch(ctx, obj, patch, opts...)
			},
		})
		return func() { h.r.Client = current }
	}
	// forceReapply makes the next reconcile the periodic re-apply.
	forceReapply := func() *lynqv1.LynqNode {
		GinkgoHelper()
		node := h.getNode(nodeName)
		past := metav1.NewTime(node.Status.LastFullReconcileAt.Add(-2 * ForceReapplyInterval))
		node.Status.LastFullReconcileAt = &past
		Expect(k8sClient.Status().Update(h.ctx, node)).To(Succeed())
		return h.reconcileUntilStable(nodeName)
	}
	expectOnlyApplyEntry := func(obj client.Object) {
		GinkgoHelper()
		Expect(obj.GetManagedFields()).To(ContainElement(And(
			HaveField("Manager", apply.FieldManager), HaveField("Operation", metav1.ManagedFieldsOperationApply))))
		Expect(obj.GetManagedFields()).NotTo(ContainElement(And(
			HaveField("Manager", BeElementOf(apply.FieldManager, "manager")), HaveField("Operation", metav1.ManagedFieldsOperationUpdate))))
	}

	DescribeTable("switches a resource that a Lynq before 1.3.1 created",
		func(from lynqv1.PatchStrategy, mergedSince bool) {
			data := map[string]interface{}{"keep": "1", "drop": "1"}
			undo := writeAs("manager")
			h.createNode(nodeName, "uid-a", resources(from, stuck, data, container("app", "KEEP", "DROP"), container("sidecar")))
			undo()
			Expect(getConfigMap(h.ctx, h.ns, cmName).ManagedFields).To(ConsistOf(HaveField("Manager", "manager")))
			if mergedSince {
				data["since"] = "1"
				h.updateNode(nodeName, resources(from, stuck, data, container("app", "KEEP", "DROP"), container("sidecar")))
				Expect(getConfigMap(h.ctx, h.ns, cmName).ManagedFields).To(ConsistOf(
					HaveField("Manager", "manager"), HaveField("Manager", apply.FieldManager)))
				By("and another operator named manager writes a field, which shares the entry")
				mergePatchAs(h.ctx, getConfigMap(h.ctx, h.ns, cmName), `{"data":{"other":"theirs"}}`, "manager")
			}

			By("when the resource switches with a changed value")
			data["keep"] = "2"
			node := h.updateNode(nodeName, resources(ssa, stuck, data, container("app", "KEEP", "DROP", "ADD"), container("sidecar")))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("keep", "2"))
			expectOnlyApplyEntry(getConfigMap(h.ctx, h.ns, cmName))
			expectOnlyApplyEntry(getDeployment(h.ctx, h.ns, deployName))

			By("and a later update removes fields")
			node = h.updateNode(nodeName, resources(ssa, stuck, map[string]interface{}{"keep": "2"}, container("app", "KEEP")))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			want := map[string]string{"keep": "2"}
			if mergedSince {
				want["other"] = "theirs"
			}
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(want))
			containers := getDeployment(h.ctx, h.ns, deployName).Spec.Template.Spec.Containers
			Expect(containers).To(ConsistOf(HaveField("Name", "app")))
			Expect(containers[0].Env).To(HaveLen(1))
			Expect(h.recorder.count("ResourceConflict")).To(BeZero())
		},
		Entry("from merge, its entry is the only one", merge, false),
		Entry("from replace, its entry is the only one", replace, false),
		Entry("from merge, 1.3.1 wrote it since", merge, true),
	)

	DescribeTable("after an upgrade, a resource that switched before it",
		func(createdBy client.FieldOwner, policy lynqv1.ConflictPolicy) {
			undo := writeAs(createdBy)
			h.createNode(nodeName, "uid-a", resources(merge, policy, map[string]interface{}{"keep": "1", "old": "1"}, container("app", "KEEP", "OLD"), container("sidecar")))
			h.updateNode(nodeName, resources(ssa, policy, map[string]interface{}{"keep": "1", "old": "1"}, container("app", "KEEP", "OLD"), container("sidecar")))
			forceReapply() // the first server-side apply: the desired hash did not change
			node := h.updateNode(nodeName, resources(ssa, policy, map[string]interface{}{"keep": "1"}, container("app", "KEEP")))
			isStuck := policy == stuck
			if isStuck {
				Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionTrue), "the old Lynq is stuck")
			}
			Expect(getConfigMap(h.ctx, h.ns, cmName).ManagedFields).To(HaveLen(2))
			before := getDeployment(h.ctx, h.ns, deployName)
			undo()

			By("when the upgraded Lynq re-applies it with the same template")
			node = forceReapply()
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionFalse))
			after := getDeployment(h.ctx, h.ns, deployName)
			expectOnlyApplyEntry(after)
			if !isStuck {
				Expect(after.Generation).To(Equal(before.Generation))
				Expect(after.Spec).To(Equal(before.Spec), "the upgrade must not delete leftovers")
				Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"keep": "1", "old": "1"}))
			}

			By("and later changes apply and remove")
			h.updateNode(nodeName, resources(ssa, policy, map[string]interface{}{"keep": "2", "new": "1"}, container("app", "KEEP", "NEW")))
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(And(HaveKeyWithValue("keep", "2"), HaveKey("new")))
			h.updateNode(nodeName, resources(ssa, policy, map[string]interface{}{"keep": "2"}, container("app", "KEEP")))
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).NotTo(HaveKey("new"))
		},
		Entry("keeps its leftovers", client.FieldOwner(apply.FieldManager), force),
		Entry("keeps its leftovers when created before 1.3.1", client.FieldOwner("manager"), force),
		Entry("recovers from Stuck", client.FieldOwner(apply.FieldManager), stuck),
	)

	It("after an upgrade, completes a switch whose first apply the older Lynq refused, and removes leftovers", func() {
		config := func(strategy lynqv1.PatchStrategy, data map[string]interface{}) func(*lynqv1.LynqNodeSpec) {
			return func(s *lynqv1.LynqNodeSpec) {
				s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName, data,
					func(r *lynqv1.TResource) { r.PatchStrategy, r.ConflictPolicy = strategy, stuck })}
			}
		}
		undo := writeAs(apply.FieldManager)
		h.createNode(nodeName, "uid-a", config(merge, map[string]interface{}{"keep": "1", "left": "1"}))
		h.updateNode(nodeName, config(merge, map[string]interface{}{"keep": "1"}))
		node := h.updateNode(nodeName, config(ssa, map[string]interface{}{"keep": "2"}))
		undo()
		Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionTrue), "the old Lynq is refused")
		cm := getConfigMap(h.ctx, h.ns, cmName)
		Expect(cm.Data).To(Equal(map[string]string{"keep": "1", "left": "1"}))
		Expect(cm.ManagedFields).To(ConsistOf(And(
			HaveField("Manager", apply.FieldManager), HaveField("Operation", metav1.ManagedFieldsOperationUpdate))))

		By("when the upgraded Lynq re-applies it with the same template")
		node = forceReapply()
		Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"keep": "2"}))
		Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
	})

	It("leaves other managers, the status entry and ignored fields alone, and reports a real conflict", func() {
		ignoreReplicas := func(s *lynqv1.LynqNodeSpec) { s.Deployments[0].IgnoreFields = []string{"$.spec.replicas"} }
		spec := func(strategy lynqv1.PatchStrategy, value string, env ...string) func(*lynqv1.LynqNodeSpec) {
			return func(s *lynqv1.LynqNodeSpec) {
				resources(strategy, stuck, map[string]interface{}{"key": value}, container("app", env...))(s)
				ignoreReplicas(s)
			}
		}
		h.createNode(nodeName, "uid-a", spec(merge, "1", "KEEP"))
		d := getDeployment(h.ctx, h.ns, deployName)
		mergePatchAs(h.ctx, d, `{"spec":{"replicas":4},"metadata":{"labels":{"team":"theirs"}}}`, "kubectl-patch")
		Expect(k8sClient.Status().Patch(h.ctx, d, client.RawPatch(types.MergePatchType, []byte(`{"status":{"observedGeneration":1}}`)),
			client.FieldOwner(apply.FieldManager))).To(Succeed())
		mergePatchAs(h.ctx, getConfigMap(h.ctx, h.ns, cmName), `{"data":{"key":"theirs"}}`, "kubectl-patch")

		node := h.updateNode(nodeName, spec(ssa, "2", "KEEP", "ADD"))

		d = getDeployment(h.ctx, h.ns, deployName)
		Expect(*d.Spec.Replicas).To(Equal(int32(4)))
		Expect(d.Labels).To(HaveKeyWithValue("team", "theirs"))
		Expect(d.Spec.Template.Spec.Containers[0].Env).To(HaveLen(2))
		Expect(d.ManagedFields).To(ConsistOf(
			And(HaveField("Manager", apply.FieldManager), HaveField("Operation", metav1.ManagedFieldsOperationApply), HaveField("Subresource", "")),
			And(HaveField("Manager", apply.FieldManager), HaveField("Operation", metav1.ManagedFieldsOperationUpdate), HaveField("Subresource", "status")),
			HaveField("Manager", "kubectl-patch"),
		))
		By("and the ConfigMap value another manager took is a conflict")
		Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("key", "theirs"))
		Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionTrue))
	})

	It("moves ownership once, never for a resource that always used apply, and not over a concurrent write", func() {
		var patches []types.PatchType
		var beforeMove func()
		h.r.Client = interceptClient(interceptor.Funcs{
			Patch: func(ctx context.Context, c client.WithWatch, obj client.Object, patch client.Patch, opts ...client.PatchOption) error {
				if obj.GetName() == cmName {
					patches = append(patches, patch.Type())
					if patch.Type() == types.JSONPatchType && beforeMove != nil {
						beforeMove()
						beforeMove = nil
					}
				}
				return c.Patch(ctx, obj, patch, opts...)
			},
		})
		config := func(strategy lynqv1.PatchStrategy, value string) func(*lynqv1.LynqNodeSpec) {
			return func(s *lynqv1.LynqNodeSpec) {
				s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName, map[string]interface{}{"key": value},
					func(r *lynqv1.TResource) { r.PatchStrategy = strategy })}
			}
		}

		h.createNode(nodeName, "uid-a", config(ssa, "1"))
		h.updateNode(nodeName, config(ssa, "2"))
		forceReapply()
		Expect(patches).To(Equal([]types.PatchType{types.ApplyPatchType, types.ApplyPatchType, types.ApplyPatchType}))

		By("when a resource made by merge switches while another client writes to it")
		Expect(k8sClient.Delete(h.ctx, getConfigMap(h.ctx, h.ns, cmName))).To(Succeed())
		h.updateNode(nodeName, config(merge, "3"))
		patches = nil
		beforeMove = func() {
			mergePatchAs(h.ctx, getConfigMap(h.ctx, h.ns, cmName), `{"data":{"other":"theirs"}}`, "kubectl-patch")
		}
		node := h.updateNode(nodeName, config(ssa, "4"))

		By("then the first move is refused and the next reconcile completes it")
		Expect(patches).To(Equal([]types.PatchType{types.JSONPatchType, types.JSONPatchType, types.ApplyPatchType}))
		Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"key": "4", "other": "theirs"}))
		Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))

		patches = nil
		h.updateNode(nodeName, config(ssa, "5"))
		Expect(patches).To(Equal([]types.PatchType{types.ApplyPatchType}))
	})

	DescribeTable("switching the other way keeps working, and so does switching back",
		func(other lynqv1.PatchStrategy) {
			h.createNode(nodeName, "uid-a", resources(ssa, stuck, map[string]interface{}{"key": "1"}, container("app", "KEEP")))
			for _, step := range []struct {
				strategy lynqv1.PatchStrategy
				value    string
			}{{other, "2"}, {ssa, "3"}, {ssa, "4"}} {
				node := h.updateNode(nodeName, resources(step.strategy, stuck, map[string]interface{}{"key": step.value}, container("app", "KEEP")))
				Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{"key": step.value}))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			}
			expectOnlyApplyEntry(getConfigMap(h.ctx, h.ns, cmName))
		},
		Entry("merge", merge),
		Entry("replace", replace),
	)

	It("keeps Once untouched, and Retain and cross-namespace tracking working", func() {
		otherNS := h.createNamespace("other")
		spec := func(strategy lynqv1.PatchStrategy, value string) func(*lynqv1.LynqNodeSpec) {
			return func(s *lynqv1.LynqNodeSpec) {
				data := func() map[string]interface{} { return map[string]interface{}{"key": value} }
				opt := func(r *lynqv1.TResource) { r.PatchStrategy = strategy }
				s.ConfigMaps = []lynqv1.TResource{
					envConfigMap("once", "once", data(), opt, func(r *lynqv1.TResource) { r.CreationPolicy = lynqv1.CreationPolicyOnce }),
					envConfigMap("retain", "retain", data(), opt, withPolicy(lynqv1.DeletionPolicyRetain)),
					envConfigMap("cross", "cross", data(), opt, withTargetNamespace(otherNS)),
				}
			}
		}
		h.createNode(nodeName, "uid-a", spec(merge, "1"))
		once := getConfigMap(h.ctx, h.ns, "once")
		h.updateNode(nodeName, spec(ssa, "2"))

		Expect(getConfigMap(h.ctx, h.ns, "once")).To(Equal(once))
		Expect(getConfigMap(h.ctx, h.ns, "retain").Data).To(HaveKeyWithValue("key", "2"))
		Expect(getConfigMap(h.ctx, otherNS, "cross").Data).To(HaveKeyWithValue("key", "2"))
		Expect(getConfigMap(h.ctx, otherNS, "cross").Labels).To(HaveKeyWithValue(apply.LabelNodeName, nodeName))

		By("when the retained resource leaves the template and comes back")
		h.updateNode(nodeName, func(s *lynqv1.LynqNodeSpec) { s.ConfigMaps = nil })
		Expect(getConfigMap(h.ctx, h.ns, "retain").Labels).To(HaveKeyWithValue(apply.LabelOrphaned, "true"))
		Expect(configMapGone(h.ctx, otherNS, "cross")).To(BeTrue())
		h.updateNode(nodeName, spec(ssa, "3"))
		retained := getConfigMap(h.ctx, h.ns, "retain")
		Expect(retained.Data).To(HaveKeyWithValue("key", "3"))
		Expect(retained.Labels).NotTo(HaveKey(apply.LabelOrphaned))
	})
})

// interceptClient is a client on the envtest API server with interceptors.
func interceptClient(funcs interceptor.Funcs) client.Client {
	GinkgoHelper()
	c, err := client.NewWithWatch(cfg, client.Options{Scheme: k8sClient.Scheme()})
	Expect(err).NotTo(HaveOccurred())
	return interceptor.NewClient(c, funcs)
}
