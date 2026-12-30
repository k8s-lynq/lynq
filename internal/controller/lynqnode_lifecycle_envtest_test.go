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

// Node lifecycle against a real API server: owner tracking (ownerReference vs labels), the
// finalizer's cleanup by deletionPolicy, orphan markers, re-adoption, orphan cleanup when a
// resource leaves the template, and the resource kinds a node applies. envtest has no garbage
// collector, so every child deletion seen here was made by Lynq itself.

import (
	"time"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/types"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
)

const kindDaemonSet = "DaemonSet"

// envChild is one ConfigMap of a lifecycle spec.
type envChild struct {
	id     string
	policy lynqv1.DeletionPolicy
	cross  bool // created in another namespace (targetNamespace)
}

// expectTrackedBy checks how cm is tied to node: an ownerReference for a same-namespace Delete
// resource, tracking labels (and no ownerReference) for a cross-namespace or Retain one.
func expectTrackedBy(cm *corev1.ConfigMap, node *lynqv1.LynqNode, policy lynqv1.DeletionPolicy, cross bool) {
	GinkgoHelper()
	Expect(cm.Annotations).To(HaveKeyWithValue(apply.AnnotationDeletionPolicy, string(policy)))
	if !cross && policy == lynqv1.DeletionPolicyDelete {
		Expect(cm.OwnerReferences).To(ConsistOf(And(
			HaveField("Kind", "LynqNode"),
			HaveField("Name", node.Name),
			HaveField("UID", node.UID),
			HaveField("Controller", HaveValue(BeTrue())),
		)))
		Expect(cm.Labels).NotTo(HaveKey(apply.LabelNodeName))
		return
	}
	Expect(cm.OwnerReferences).To(BeEmpty())
	Expect(cm.Labels).To(HaveKeyWithValue(apply.LabelNodeName, node.Name))
	Expect(cm.Labels).To(HaveKeyWithValue(apply.LabelNodeNamespace, node.Namespace))
}

// expectOrphaned checks the markers a retained resource carries once Lynq let it go.
func expectOrphaned(cm *corev1.ConfigMap, reason string) {
	GinkgoHelper()
	Expect(cm.Labels).To(HaveKeyWithValue(apply.LabelOrphaned, "true"))
	Expect(cm.Annotations).To(HaveKeyWithValue(apply.AnnotationOrphanedReason, reason))
	Expect(cm.Annotations).To(HaveKey(apply.AnnotationOrphanedAt))
	_, err := time.Parse(time.RFC3339, cm.Annotations[apply.AnnotationOrphanedAt])
	Expect(err).NotTo(HaveOccurred(), "orphaned-at is an RFC3339 timestamp")
	Expect(cm.Labels).NotTo(HaveKey(apply.LabelNodeName))
	Expect(cm.Labels).NotTo(HaveKey(apply.LabelNodeNamespace))
	Expect(cm.OwnerReferences).To(BeEmpty())
}

// expectNotOrphaned checks a re-adopted resource carries no orphan marker.
func expectNotOrphaned(cm *corev1.ConfigMap) {
	GinkgoHelper()
	Expect(cm.Labels).NotTo(HaveKey(apply.LabelOrphaned))
	Expect(cm.Annotations).NotTo(HaveKey(apply.AnnotationOrphanedAt))
	Expect(cm.Annotations).NotTo(HaveKey(apply.AnnotationOrphanedReason))
}

var _ = Describe("LynqNode lifecycle (envtest)", func() {
	const (
		nodeName = "uid-a-form"
		uid      = "uid-a"
	)

	var (
		h        *envHarness
		targetNs string
	)

	BeforeEach(func() {
		h = newEnvHarness()
		targetNs = h.createNamespace("env-target")
	})

	// namespaceOf is where a child lives.
	namespaceOf := func(c envChild) string {
		if c.cross {
			return targetNs
		}
		return h.ns
	}
	nameOf := func(c envChild) string { return uid + "-" + c.id }
	resourceOf := func(c envChild, data string) lynqv1.TResource {
		opts := []func(*lynqv1.TResource){withPolicy(c.policy)}
		if c.cross {
			opts = append(opts, withTargetNamespace(targetNs))
		}
		return envConfigMap(c.id, nameOf(c), map[string]interface{}{"key": data}, opts...)
	}
	withChildren := func(children []envChild, data string) func(*lynqv1.LynqNodeSpec) {
		return func(s *lynqv1.LynqNodeSpec) {
			s.ConfigMaps = nil
			for _, c := range children {
				s.ConfigMaps = append(s.ConfigMaps, resourceOf(c, data))
			}
		}
	}

	Describe("deleting a LynqNode", func() {
		DescribeTable("finishes pending cleanup of a cross-namespace resource removed from the spec",
			func(policy lynqv1.DeletionPolicy) {
				child := envChild{id: "pending", policy: policy, cross: true}
				node := h.createNode(nodeName, uid, withChildren([]envChild{child}, "value"))
				key := envAppliedKey("ConfigMap", namespaceOf(child), nameOf(child), child.id)
				Expect(node.Status.AppliedResources).To(ContainElement(key))

				By("removing the child from the spec and deleting the node before orphan cleanup")
				node.Spec.ConfigMaps = nil
				Expect(k8sClient.Update(h.ctx, node)).To(Succeed())
				h.deleteNodeAndReconcile(nodeName, func() {
					Expect(h.getNode(nodeName).Status.AppliedResources).To(ContainElement(key))
				})

				if policy == lynqv1.DeletionPolicyRetain {
					expectOrphaned(getConfigMap(h.ctx, namespaceOf(child), nameOf(child)), "RemovedFromTemplate")
				} else {
					Expect(configMapGone(h.ctx, namespaceOf(child), nameOf(child))).To(BeTrue())
				}
			},
			Entry("Delete removes the resource", lynqv1.DeletionPolicyDelete),
			Entry("Retain uses the resource's recorded policy", lynqv1.DeletionPolicyRetain),
		)

		DescribeTable("cleans up its resources by deletionPolicy once the finalizer runs",
			func(children []envChild) {
				node := h.createNode(nodeName, uid, withChildren(children, "value"))

				By("the node carries the finalizer and is Ready with every resource applied")
				Expect(node.Finalizers).To(ContainElement(LynqNodeFinalizer))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				Expect(node.Status.ReadyResources).To(Equal(int32(len(children))))
				for _, c := range children {
					Expect(node.Status.AppliedResources).To(ContainElement(
						envAppliedKey("ConfigMap", namespaceOf(c), nameOf(c), c.id)))
					expectTrackedBy(getConfigMap(h.ctx, namespaceOf(c), nameOf(c)), node, c.policy, c.cross)
				}

				By("deleting it: the finalizer holds the node and its resources until the cleanup runs")
				h.deleteNodeAndReconcile(nodeName, func() {
					for _, c := range children {
						cm := getConfigMap(h.ctx, namespaceOf(c), nameOf(c))
						Expect(cm.Labels).NotTo(HaveKey(apply.LabelOrphaned))
					}
				})

				By("then Delete resources are gone and Retain resources are kept as orphans")
				for _, c := range children {
					if c.policy == lynqv1.DeletionPolicyDelete {
						Expect(configMapGone(h.ctx, namespaceOf(c), nameOf(c))).To(BeTrue(), "%s must be deleted", c.id)
						continue
					}
					cm := getConfigMap(h.ctx, namespaceOf(c), nameOf(c))
					expectOrphaned(cm, "LynqNodeDeleted")
					Expect(cm.Data).To(HaveKeyWithValue("key", "value"))
				}
				retained := 0
				for _, c := range children {
					if c.policy == lynqv1.DeletionPolicyRetain {
						retained++
					}
				}
				Expect(h.recorder.count("ResourceRetained")).To(Equal(retained))
				Expect(h.recorder.count("LynqNodeDeleted")).To(Equal(1))
			},
			Entry("Delete, same namespace (ownerReference)",
				[]envChild{{id: "delete-config", policy: lynqv1.DeletionPolicyDelete}}),
			Entry("Retain, same namespace (tracking labels, no ownerReference)",
				[]envChild{{id: "retain-config", policy: lynqv1.DeletionPolicyRetain}}),
			Entry("Delete, cross namespace (tracking labels, deleted by the finalizer)",
				[]envChild{{id: "delete-cross", policy: lynqv1.DeletionPolicyDelete, cross: true}}),
			Entry("Retain, cross namespace",
				[]envChild{{id: "retain-cross", policy: lynqv1.DeletionPolicyRetain, cross: true}}),
			Entry("mixed deletion policies",
				[]envChild{
					{id: "to-delete", policy: lynqv1.DeletionPolicyDelete},
					{id: "to-retain", policy: lynqv1.DeletionPolicyRetain},
				}),
			Entry("mixed same- and cross-namespace resources",
				[]envChild{
					{id: "same-ns", policy: lynqv1.DeletionPolicyDelete},
					{id: "cross-ns", policy: lynqv1.DeletionPolicyDelete, cross: true},
				}),
			Entry("every policy in both namespaces",
				[]envChild{
					{id: "config-1", policy: lynqv1.DeletionPolicyDelete},
					{id: "config-2", policy: lynqv1.DeletionPolicyRetain},
					{id: "config-3", policy: lynqv1.DeletionPolicyDelete, cross: true},
					{id: "config-4", policy: lynqv1.DeletionPolicyRetain, cross: true},
				}),
		)

		// The node side of deleting and recreating a LynqForm or a LynqHub: the hub deletes the
		// LynqNode and later creates one of the same name, with a new UID.
		DescribeTable("re-adopts a retained resource when a LynqNode of the same name comes back",
			func(cross bool) {
				child := envChild{id: "config-readopt", policy: lynqv1.DeletionPolicyRetain, cross: cross}
				h.createNode(nodeName, uid, withChildren([]envChild{child}, "original-value"))
				h.deleteNodeAndReconcile(nodeName, nil)
				expectOrphaned(getConfigMap(h.ctx, namespaceOf(child), nameOf(child)), "LynqNodeDeleted")

				By("when the LynqNode is recreated with the resource changed")
				node := h.createNode(nodeName, uid, withChildren([]envChild{child}, "updated-value"))

				cm := getConfigMap(h.ctx, namespaceOf(child), nameOf(child))
				expectNotOrphaned(cm)
				expectTrackedBy(cm, node, child.policy, child.cross)
				Expect(cm.Data).To(HaveKeyWithValue("key", "updated-value"))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			},
			Entry("same namespace", false),
			Entry("cross namespace", true),
		)
	})

	Describe("removing a resource from the template", func() {
		DescribeTable("cleans up the removed resource by its recorded deletionPolicy, and re-adopts it when re-added",
			func(policy lynqv1.DeletionPolicy, cross bool) {
				kept := envChild{id: "resource-a", policy: policy, cross: cross}
				removed := envChild{id: "resource-b", policy: policy, cross: cross}
				node := h.createNode(nodeName, uid, withChildren([]envChild{kept, removed}, "v1"))
				removedKey := envAppliedKey("ConfigMap", namespaceOf(removed), nameOf(removed), removed.id)
				Expect(node.Status.AppliedResources).To(ContainElement(removedKey))

				By("when resource-b is removed from the template")
				node = h.updateNode(nodeName, withChildren([]envChild{kept}, "v1"))
				Expect(node.Status.AppliedResources).NotTo(ContainElement(removedKey))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))

				By("then resource-a is still managed")
				expectTrackedBy(getConfigMap(h.ctx, namespaceOf(kept), nameOf(kept)), node, kept.policy, kept.cross)

				if policy == lynqv1.DeletionPolicyDelete {
					Expect(configMapGone(h.ctx, namespaceOf(removed), nameOf(removed))).To(BeTrue())
					Expect(h.recorder.count("OrphanedResourceDeleted")).To(Equal(1))
				} else {
					cm := getConfigMap(h.ctx, namespaceOf(removed), nameOf(removed))
					expectOrphaned(cm, "RemovedFromTemplate")
					Expect(cm.Data).To(HaveKeyWithValue("key", "v1"))
					Expect(h.recorder.count("OrphanedResourceRetained")).To(Equal(1))
				}

				By("when resource-b is added back with new content")
				node = h.updateNode(nodeName, withChildren([]envChild{kept, removed}, "v2"))
				cm := getConfigMap(h.ctx, namespaceOf(removed), nameOf(removed))
				expectNotOrphaned(cm)
				expectTrackedBy(cm, node, removed.policy, removed.cross)
				Expect(cm.Data).To(HaveKeyWithValue("key", "v2"))
				Expect(node.Status.AppliedResources).To(ContainElement(removedKey))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			},
			Entry("Delete (default) deletes it", lynqv1.DeletionPolicyDelete, false),
			Entry("Retain marks it orphaned with reason RemovedFromTemplate", lynqv1.DeletionPolicyRetain, false),
			Entry("Delete, cross namespace", lynqv1.DeletionPolicyDelete, true),
			Entry("Retain, cross namespace", lynqv1.DeletionPolicyRetain, true),
		)

		It("preserves another controller's owner reference on a retained resource", func() {
			child := envChild{id: "shared", policy: lynqv1.DeletionPolicyRetain}
			node := h.createNode(nodeName, uid, withChildren([]envChild{child}, "v1"))
			otherOwner := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "other-owner", Namespace: h.ns}}
			Expect(k8sClient.Create(h.ctx, otherOwner)).To(Succeed())
			otherRef := *metav1.NewControllerRef(otherOwner, corev1.SchemeGroupVersion.WithKind("ConfigMap"))
			cm := getConfigMap(h.ctx, h.ns, nameOf(child))
			cm.OwnerReferences = []metav1.OwnerReference{
				{APIVersion: lynqv1.GroupVersion.String(), Kind: "LynqNode", Name: node.Name, UID: node.UID},
				otherRef,
			}
			Expect(k8sClient.Update(h.ctx, cm)).To(Succeed())

			h.updateNode(nodeName, withChildren(nil, "v1"))

			cm = getConfigMap(h.ctx, h.ns, nameOf(child))
			Expect(cm.Labels).To(HaveKeyWithValue(apply.LabelOrphaned, apply.OrphanedLabelValue))
			Expect(cm.OwnerReferences).To(ConsistOf(otherRef))
		})

		DescribeTable("deletes a removed resource of a kind outside the core and apps groups",
			func(apiVersion, kind string, set func(*lynqv1.LynqNodeSpec, []lynqv1.TResource), spec map[string]interface{}) {
				res := func(id, name string) lynqv1.TResource {
					return envResource(id, name, map[string]interface{}{"apiVersion": apiVersion, "kind": kind, "spec": spec})
				}
				h.createNode(nodeName, uid, func(s *lynqv1.LynqNodeSpec) {
					set(s, []lynqv1.TResource{res("res-a", "uid-a-res-a"), res("res-b", "uid-a-res-b")})
				})
				node := h.updateNode(nodeName, func(s *lynqv1.LynqNodeSpec) {
					set(s, []lynqv1.TResource{res("res-a", "uid-a-res-a")})
				})

				_, err := getUnstructured(h.ctx, apiVersion, kind, h.ns, "uid-a-res-b")
				Expect(apierrors.IsNotFound(err)).To(BeTrue(), "the removed %s must be deleted, got %v", kind, err)
				_, err = getUnstructured(h.ctx, apiVersion, kind, h.ns, "uid-a-res-a")
				Expect(err).NotTo(HaveOccurred())
				Expect(node.Status.AppliedResources).To(ConsistOf(envAppliedKey(kind, h.ns, "uid-a-res-a", "res-a")))
				Expect(h.recorder.count("OrphanCleanupFailed")).To(BeZero())
			},
			Entry("NetworkPolicy", "networking.k8s.io/v1", "NetworkPolicy",
				func(s *lynqv1.LynqNodeSpec, r []lynqv1.TResource) { s.NetworkPolicies = r },
				map[string]interface{}{"podSelector": map[string]interface{}{}}),
			Entry("HorizontalPodAutoscaler", "autoscaling/v2", "HorizontalPodAutoscaler",
				func(s *lynqv1.LynqNodeSpec, r []lynqv1.TResource) { s.HorizontalPodAutoscalers = r },
				map[string]interface{}{
					"scaleTargetRef": map[string]interface{}{"apiVersion": "apps/v1", "kind": "Deployment", "name": "web"},
					"maxReplicas":    int64(3),
				}),
			Entry("PodDisruptionBudget", "policy/v1", "PodDisruptionBudget",
				func(s *lynqv1.LynqNodeSpec, r []lynqv1.TResource) { s.PodDisruptionBudgets = r },
				map[string]interface{}{"minAvailable": int64(1), "selector": map[string]interface{}{}}),
		)

		It("cleans up a removed raw manifest using the recorded API version", func() {
			const apiVersion = "rbac.authorization.k8s.io/v1"
			role := func(id, name string) lynqv1.TResource {
				return envResource(id, name, map[string]interface{}{
					"apiVersion": apiVersion, "kind": "Role", "rules": []interface{}{},
				})
			}
			node := h.createNode(nodeName, uid, func(s *lynqv1.LynqNodeSpec) {
				s.Manifests = []lynqv1.TResource{role("role-a", "uid-a-role-a"), role("role-b", "uid-a-role-b")}
			})

			removedKey := apiVersion + "|Role/" + h.ns + "/uid-a-role-b@role-b"
			Expect(node.Status.AppliedResources).To(ContainElement(removedKey))
			node = h.updateNode(nodeName, func(s *lynqv1.LynqNodeSpec) { s.Manifests = s.Manifests[:1] })
			Expect(node.Status.AppliedResources).NotTo(ContainElement(removedKey))
			_, err := getUnstructured(h.ctx, apiVersion, "Role", h.ns, "uid-a-role-b")
			Expect(apierrors.IsNotFound(err)).To(BeTrue(), "removed Role should be deleted: %v", err)
		})
	})

	Describe("resource kinds", func() {
		DescribeTable("applies the resource and tracks it in status.appliedResources",
			func(mutate func(*lynqv1.LynqNodeSpec), kind, id, name string, check func(node *lynqv1.LynqNode)) {
				node := h.createNode(nodeName, uid, mutate)
				// The key names the LynqNode's namespace for a cluster-scoped kind (Namespace) too:
				// it is built from the resource, not from the object's scope.
				Expect(node.Status.AppliedResources).To(ContainElement(envAppliedKey(kind, h.ns, name, id)))
				Expect(node.Status.FailedResources).To(BeZero())
				check(node)
			},
			Entry("CronJob, with its schedule",
				func(s *lynqv1.LynqNodeSpec) {
					s.CronJobs = []lynqv1.TResource{envResource("test-cronjob", "uid-a-cron", map[string]interface{}{
						"apiVersion": "batch/v1", "kind": "CronJob",
						"spec": map[string]interface{}{
							"schedule": "*/5 * * * *",
							"jobTemplate": map[string]interface{}{"spec": map[string]interface{}{
								"template": map[string]interface{}{"spec": map[string]interface{}{
									"restartPolicy": "OnFailure",
									"containers": []interface{}{map[string]interface{}{
										"name": "job", "image": "busybox:1.36", "command": []interface{}{"echo", "scheduled job"},
									}},
								}},
							}},
						},
					})}
				}, "CronJob", "test-cronjob", "uid-a-cron",
				func(node *lynqv1.LynqNode) {
					obj, err := getUnstructured(h.ctx, "batch/v1", "CronJob", h.ns, "uid-a-cron")
					Expect(err).NotTo(HaveOccurred())
					Expect(obj.Object).To(HaveKeyWithValue("spec", HaveKeyWithValue("schedule", "*/5 * * * *")))
					Expect(obj.GetOwnerReferences()).To(ContainElement(HaveField("UID", node.UID)))
					Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				}),
			Entry("DaemonSet (waitForReady=false)",
				func(s *lynqv1.LynqNodeSpec) {
					obj := envDeploymentObject("test-ds", "busybox:1.36", nil)
					obj["kind"] = kindDaemonSet
					delete(obj["spec"].(map[string]interface{}), "replicas")
					s.DaemonSets = []lynqv1.TResource{envResource("test-ds", "uid-a-ds", obj, withWaitForReady(false))}
				}, kindDaemonSet, "test-ds", "uid-a-ds",
				func(node *lynqv1.LynqNode) {
					_, err := getUnstructured(h.ctx, "apps/v1", kindDaemonSet, h.ns, "uid-a-ds")
					Expect(err).NotTo(HaveOccurred())
					Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				}),
			Entry("NetworkPolicy",
				func(s *lynqv1.LynqNodeSpec) {
					s.NetworkPolicies = []lynqv1.TResource{envResource("test-netpol", "uid-a-netpol", map[string]interface{}{
						"apiVersion": "networking.k8s.io/v1", "kind": "NetworkPolicy",
						"spec": map[string]interface{}{
							"podSelector": map[string]interface{}{"matchLabels": map[string]interface{}{"app": "test-app"}},
							"policyTypes": []interface{}{"Ingress"},
							"ingress": []interface{}{map[string]interface{}{"from": []interface{}{map[string]interface{}{
								"podSelector": map[string]interface{}{"matchLabels": map[string]interface{}{"role": "frontend"}},
							}}}},
						},
					})}
				}, "NetworkPolicy", "test-netpol", "uid-a-netpol",
				func(node *lynqv1.LynqNode) {
					_, err := getUnstructured(h.ctx, "networking.k8s.io/v1", "NetworkPolicy", h.ns, "uid-a-netpol")
					Expect(err).NotTo(HaveOccurred())
					Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				}),
			Entry("HorizontalPodAutoscaler targeting the node's Deployment (dependIds)",
				func(s *lynqv1.LynqNodeSpec) {
					s.Deployments = []lynqv1.TResource{envResource("test-deploy", "uid-a-deploy",
						envDeploymentObject("hpa-test", "busybox:1.36", map[string]interface{}{
							"resources": map[string]interface{}{"requests": map[string]interface{}{"cpu": "50m"}},
						}), withWaitForReady(false))}
					s.HorizontalPodAutoscalers = []lynqv1.TResource{envResource("test-hpa", "uid-a-hpa", map[string]interface{}{
						"apiVersion": "autoscaling/v2", "kind": "HorizontalPodAutoscaler",
						"spec": map[string]interface{}{
							"scaleTargetRef": map[string]interface{}{"apiVersion": "apps/v1", "kind": "Deployment", "name": "{{ .uid }}-deploy"},
							"minReplicas":    int64(1),
							"maxReplicas":    int64(10),
							"metrics": []interface{}{map[string]interface{}{
								"type": "Resource",
								"resource": map[string]interface{}{
									"name":   "cpu",
									"target": map[string]interface{}{"type": "Utilization", "averageUtilization": int64(80)},
								},
							}},
						},
					}, func(r *lynqv1.TResource) { r.DependIds = []string{"test-deploy"} })}
				}, "HorizontalPodAutoscaler", "test-hpa", "uid-a-hpa",
				func(node *lynqv1.LynqNode) {
					obj, err := getUnstructured(h.ctx, "autoscaling/v2", "HorizontalPodAutoscaler", h.ns, "uid-a-hpa")
					Expect(err).NotTo(HaveOccurred())
					Expect(obj.Object).To(HaveKeyWithValue("spec",
						HaveKeyWithValue("scaleTargetRef", HaveKeyWithValue("name", "uid-a-deploy"))))
					Expect(node.Status.AppliedResources).To(ContainElement(
						envAppliedKey("Deployment", h.ns, "uid-a-deploy", "test-deploy")))
				}),
			Entry("Namespace, tracked by labels (no ownerReference)",
				func(s *lynqv1.LynqNodeSpec) {
					s.Namespaces = []lynqv1.TResource{envResource("test-ns", "lynq-env-kinds-ns", map[string]interface{}{
						"apiVersion": "v1", "kind": "Namespace",
						"metadata": map[string]interface{}{"labels": map[string]interface{}{"tenant": "{{ .uid }}"}},
					})}
				}, "Namespace", "test-ns", "lynq-env-kinds-ns",
				func(node *lynqv1.LynqNode) {
					ns := &corev1.Namespace{}
					Expect(k8sClient.Get(h.ctx, types.NamespacedName{Name: "lynq-env-kinds-ns"}, ns)).To(Succeed())
					Expect(ns.Labels).To(HaveKeyWithValue(apply.LabelNodeName, node.Name))
					Expect(ns.Labels).To(HaveKeyWithValue(apply.LabelNodeNamespace, node.Namespace))
					Expect(ns.OwnerReferences).To(BeEmpty())
					// spec.metadata.labels are kept next to the tracking labels, rendered.
					Expect(ns.Labels).To(HaveKeyWithValue("tenant", "uid-a"))
					Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				}),
		)
	})
})
