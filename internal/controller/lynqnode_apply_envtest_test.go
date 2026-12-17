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

// Apply semantics of the LynqNode controller against a real API server: conflictPolicy,
// patchStrategy, ignoreFields, creationPolicy and drift on Lynq's own annotations. Server-Side
// Apply field ownership is the API server's, so these need envtest rather than a fake client.

import (
	"context"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	appsv1 "k8s.io/api/apps/v1"
	autoscalingv1 "k8s.io/api/autoscaling/v1"
	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"
	"sigs.k8s.io/controller-runtime/pkg/client"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/apply"
)

// mergePatchAs merge-patches obj as another field manager, as `kubectl patch --type=merge` does.
func mergePatchAs(ctx context.Context, obj client.Object, patch, manager string) {
	GinkgoHelper()
	Expect(k8sClient.Patch(ctx, obj, client.RawPatch(types.MergePatchType, []byte(patch)), client.FieldOwner(manager))).To(Succeed())
}

// setConfigMapData changes one data key of the first ConfigMap of a LynqNode spec.
func setConfigMapData(key, value string) func(*lynqv1.LynqNodeSpec) {
	return func(s *lynqv1.LynqNodeSpec) {
		data := s.ConfigMaps[0].Spec.Object["data"].(map[string]interface{})
		data[key] = value
	}
}

// setDeploymentImage changes the container image of the first Deployment of a LynqNode spec.
func setDeploymentImage(image string) func(*lynqv1.LynqNodeSpec) {
	return func(s *lynqv1.LynqNodeSpec) {
		containers, _, _ := unstructured.NestedSlice(s.Deployments[0].Spec.Object, "spec", "template", "spec", "containers")
		containers[0].(map[string]interface{})["image"] = image
		Expect(unstructured.SetNestedSlice(s.Deployments[0].Spec.Object, containers, "spec", "template", "spec", "containers")).To(Succeed())
	}
}

func getDeployment(ctx context.Context, namespace, name string) *appsv1.Deployment {
	GinkgoHelper()
	d := &appsv1.Deployment{}
	Expect(k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, d)).To(Succeed())
	return d
}

var _ = Describe("LynqNode apply semantics (envtest)", func() {
	const nodeName = "node-a"

	var h *envHarness

	BeforeEach(func() {
		h = newEnvHarness()
	})

	Describe("conflictPolicy against a ConfigMap another field manager created", func() {
		const cmName = "uid-a-config"

		givenForeignConfigMap := func() {
			createAsFieldManager(h.ctx, &corev1.ConfigMap{
				ObjectMeta: metav1.ObjectMeta{Name: cmName, Namespace: h.ns, Labels: map[string]string{"external": "true"}},
				Data:       map[string]string{"key": "conflicting-value"},
			}, "kubectl-client-side-apply")
		}
		managedConfigMap := func(policy lynqv1.ConflictPolicy) func(*lynqv1.LynqNodeSpec) {
			return func(s *lynqv1.LynqNodeSpec) {
				s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName,
					map[string]interface{}{"key": "managed-value"},
					func(r *lynqv1.TResource) { r.ConflictPolicy = policy })}
			}
		}

		DescribeTable("what the node does with the ConfigMap",
			func(policy lynqv1.ConflictPolicy, takenOver bool) {
				givenForeignConfigMap()
				node := h.createNode(nodeName, "uid-a", managedConfigMap(policy))

				cm := getConfigMap(h.ctx, h.ns, cmName)
				Expect(cm.Labels).To(HaveKeyWithValue("external", "true"), "a label Lynq does not apply is left to its owner either way")
				if takenOver {
					Expect(cm.Data).To(HaveKeyWithValue("key", "managed-value"))
					Expect(cm.OwnerReferences).To(ContainElement(HaveField("UID", node.UID)))
					Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
					Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionFalse))
					Expect(h.recorder.count("ResourceConflict")).To(BeZero())
					return
				}

				Expect(cm.Data).To(HaveKeyWithValue("key", "conflicting-value"), "Stuck must not take the ConfigMap over")
				Expect(cm.OwnerReferences).To(BeEmpty())
				By("and the node reports a conflict, not a failure")
				Expect(envCondition(node, ConditionTypeDegraded)).To(And(
					HaveField("Status", metav1.ConditionTrue), HaveField("Reason", ReasonResourceConflicts)))
				Expect(envCondition(node, ConditionTypeReady)).To(And(
					HaveField("Status", metav1.ConditionFalse), HaveField("Reason", ReasonResourcesConflicted)))
				Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionTrue))
				Expect(node.Status.FailedResources).To(BeZero())
				Expect(h.recorder.count("ResourceConflict")).To(BeNumerically(">=", 1))

				By("and a further reconcile still leaves it alone")
				_, err := h.reconcile(nodeName)
				Expect(err).NotTo(HaveOccurred())
				Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("key", "conflicting-value"))
			},
			Entry("Stuck leaves it alone and the node is Degraded with ResourceConflicts", lynqv1.ConflictPolicyStuck, false),
			Entry("Force takes it over and the node is Ready", lynqv1.ConflictPolicyForce, true),
		)

		It("recovers from Stuck once the conflicting ConfigMap is deleted", func() {
			givenForeignConfigMap()
			node := h.createNode(nodeName, "uid-a", managedConfigMap(lynqv1.ConflictPolicyStuck))
			Expect(envConditionStatus(node, ConditionTypeDegraded)).To(Equal(metav1.ConditionTrue))

			By("when the conflicting ConfigMap is deleted")
			Expect(k8sClient.Delete(h.ctx, getConfigMap(h.ctx, h.ns, cmName))).To(Succeed())
			node = h.reconcileUntilStable(nodeName)

			By("then the managed ConfigMap is created and the node is Ready, not Degraded")
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("key", "managed-value"))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			Expect(envConditionStatus(node, ConditionTypeDegraded)).To(Or(Equal(metav1.ConditionFalse), BeEmpty()))
			Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionFalse))
		})
	})

	Describe("patchStrategy against a field added outside Lynq", func() {
		const cmName = "uid-a-config"

		DescribeTable("a template change re-applies the ConfigMap",
			func(strategy lynqv1.PatchStrategy, externalEdit func(cm *corev1.ConfigMap), externalKey string, externalKept bool) {
				h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
					s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName,
						map[string]interface{}{"key": "managed-value"},
						func(r *lynqv1.TResource) { r.PatchStrategy = strategy })}
				})

				By("when a field is added outside Lynq")
				original := getConfigMap(h.ctx, h.ns, cmName)
				Expect(original.ManagedFields).To(ConsistOf(HaveField("Manager", apply.FieldManager)))
				externalEdit(original)
				Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKey(externalKey))

				By("and the template changes the managed field")
				node := h.updateNode(nodeName, setConfigMapData("key", "managed-value-updated"))

				cm := getConfigMap(h.ctx, h.ns, cmName)
				Expect(cm.Data).To(HaveKeyWithValue("key", "managed-value-updated"))
				Expect(cm.ManagedFields).To(HaveEach(Or(
					HaveField("Manager", apply.FieldManager),
					HaveField("Manager", "kubectl-patch"),
					HaveField("Manager", "other-controller"),
				)))
				if externalKept {
					Expect(cm.Data).To(HaveKey(externalKey))
				} else {
					Expect(cm.Data).NotTo(HaveKey(externalKey), "replace must drop fields the template does not set")
				}
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			},
			Entry("replace removes a field kubectl patch added", lynqv1.PatchStrategyReplace,
				func(cm *corev1.ConfigMap) {
					mergePatchAs(h.ctx, cm, `{"data":{"extra":"manual-field"}}`, "kubectl-patch")
				}, "extra", false),
			Entry("apply (SSA) keeps a field another manager applied", lynqv1.PatchStrategyApply,
				func(cm *corev1.ConfigMap) {
					other := &unstructured.Unstructured{Object: map[string]interface{}{
						"apiVersion": "v1", "kind": "ConfigMap",
						"metadata": map[string]interface{}{"name": cm.Name, "namespace": cm.Namespace},
						"data":     map[string]interface{}{"other-key": "other-value"},
					}}
					Expect(k8sClient.Patch(h.ctx, other, client.Apply, client.FieldOwner("other-controller"))).To(Succeed())
				}, "other-key", true),
			Entry("apply (SSA) keeps a field kubectl patch added", lynqv1.PatchStrategyApply,
				func(cm *corev1.ConfigMap) {
					mergePatchAs(h.ctx, cm, `{"data":{"extra":"manual-field"}}`, "kubectl-patch")
				}, "extra", true),
			Entry("merge keeps a field kubectl patch added", lynqv1.PatchStrategyMerge,
				func(cm *corev1.ConfigMap) {
					mergePatchAs(h.ctx, cm, `{"data":{"extra":"manual-field"}}`, "kubectl-patch")
				}, "extra", true),
		)
	})

	Describe("ignoreFields", func() {
		It("keeps an ignored ConfigMap key changed outside Lynq while the managed key updates", func() {
			const cmName = "uid-a-ignore-config"
			h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
				s.ConfigMaps = []lynqv1.TResource{envConfigMap("ignore-config", cmName,
					map[string]interface{}{"managedKey": "managed-value", "externalKey": "initial-external-value"},
					func(r *lynqv1.TResource) { r.IgnoreFields = []string{"$.data.externalKey"} })}
			})
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{
				"managedKey": "managed-value", "externalKey": "initial-external-value"}), "created with every field")

			mergePatchAs(h.ctx, getConfigMap(h.ctx, h.ns, cmName), `{"data":{"externalKey":"manually-changed-value"}}`, "kubectl-patch")
			h.updateNode(nodeName, func(s *lynqv1.LynqNodeSpec) {
				setConfigMapData("managedKey", "updated-managed-value")(s)
				setConfigMapData("externalKey", "template-external-value")(s)
			})

			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(Equal(map[string]string{
				"managedKey": "updated-managed-value", "externalKey": "manually-changed-value"}))
		})

		DescribeTable("keeps an ignored Deployment field changed outside Lynq through an image change",
			func(ignore string, container map[string]interface{}, externalEdit func(d *appsv1.Deployment), expectKept func(d *appsv1.Deployment)) {
				const deployName = "uid-a-app"
				h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
					s.Deployments = []lynqv1.TResource{envResource("app", deployName,
						envDeploymentObject("ignore-test", "busybox:1.36", container),
						withWaitForReady(false),
						func(r *lynqv1.TResource) { r.IgnoreFields = []string{ignore} })}
				})

				externalEdit(getDeployment(h.ctx, h.ns, deployName))
				node := h.updateNode(nodeName, setDeploymentImage("busybox:1.36.1"))

				d := getDeployment(h.ctx, h.ns, deployName)
				Expect(d.Spec.Template.Spec.Containers[0].Image).To(Equal("busybox:1.36.1"))
				expectKept(d)
				Expect(node.Status.FailedResources).To(BeZero())
				Expect(envConditionStatus(node, ConditionTypeConflicted)).To(Equal(metav1.ConditionFalse))
			},
			Entry("$.spec.replicas scaled to 3 (an HPA)", "$.spec.replicas", nil,
				func(d *appsv1.Deployment) {
					Expect(*d.Spec.Replicas).To(Equal(int32(1)), "created with the template's replicas")
					scale := &autoscalingv1.Scale{Spec: autoscalingv1.ScaleSpec{Replicas: 3}}
					Expect(k8sClient.SubResource("scale").Update(h.ctx, d, client.WithSubResourceBody(scale))).To(Succeed())
				},
				func(d *appsv1.Deployment) { Expect(*d.Spec.Replicas).To(Equal(int32(3))) }),
			Entry("wildcard $.spec.template.spec.containers[*].resources tuned by kubectl patch",
				"$.spec.template.spec.containers[*].resources",
				map[string]interface{}{"resources": map[string]interface{}{
					"requests": map[string]interface{}{"memory": "64Mi", "cpu": "100m"},
					"limits":   map[string]interface{}{"memory": "128Mi", "cpu": "200m"},
				}},
				func(d *appsv1.Deployment) {
					Expect(d.Spec.Template.Spec.Containers[0].Resources.Limits.Memory().String()).To(Equal("128Mi"))
					patch := `{"spec":{"template":{"spec":{"containers":[{"name":"app","resources":{"limits":{"memory":"256Mi","cpu":"500m"}}}]}}}}`
					Expect(k8sClient.Patch(h.ctx, d, client.RawPatch(types.StrategicMergePatchType, []byte(patch)),
						client.FieldOwner("kubectl-patch"))).To(Succeed())
				},
				func(d *appsv1.Deployment) {
					limits := d.Spec.Template.Spec.Containers[0].Resources.Limits
					Expect(limits.Memory().String()).To(Equal("256Mi"))
					Expect(limits.Cpu().String()).To(Equal("500m"))
				}),
		)

		It("creates the resource and stays Ready when an ignored JSONPath does not exist", func() {
			const cmName = "uid-a-nonexistent-config"
			node := h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
				s.ConfigMaps = []lynqv1.TResource{envConfigMap("nonexistent-path-config", cmName,
					map[string]interface{}{"realKey": "real-value"},
					func(r *lynqv1.TResource) {
						r.IgnoreFields = []string{"$.nonexistent.deeply.nested.path", "$.data['nonexistent-key']"}
					})}
			})
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("realKey", "real-value"))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))

			By("and an update of an existing resource, where the paths are looked up, applies too")
			node = h.updateNode(nodeName, setConfigMapData("realKey", "real-value-2"))
			Expect(getConfigMap(h.ctx, h.ns, cmName).Data).To(HaveKeyWithValue("realKey", "real-value-2"))
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			Expect(node.Status.FailedResources).To(BeZero())
		})
	})

	Describe("creationPolicy", func() {
		const cmName = "uid-a-config"

		DescribeTable("a template change after creation",
			func(policy lynqv1.CreationPolicy, ignoreFields []string, updated bool) {
				h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
					s.ConfigMaps = []lynqv1.TResource{envConfigMap("config", cmName,
						map[string]interface{}{"key": "initial-value", "ignoredKey": "initial-ignored"},
						func(r *lynqv1.TResource) {
							r.CreationPolicy = policy
							r.IgnoreFields = ignoreFields
						})}
				})
				cm := getConfigMap(h.ctx, h.ns, cmName)
				Expect(cm.Data).To(HaveKeyWithValue("key", "initial-value"))
				if policy == lynqv1.CreationPolicyOnce {
					Expect(cm.Annotations).To(HaveKeyWithValue(AnnotationCreatedOnce, "true"))
				} else {
					Expect(cm.Annotations).NotTo(HaveKey(AnnotationCreatedOnce))
				}

				node := h.updateNode(nodeName, func(s *lynqv1.LynqNodeSpec) {
					setConfigMapData("key", "updated-value")(s)
					setConfigMapData("ignoredKey", "updated-ignored")(s)
				})

				cm = getConfigMap(h.ctx, h.ns, cmName)
				if updated {
					Expect(cm.Data).To(HaveKeyWithValue("key", "updated-value"))
				} else {
					Expect(cm.Data).To(Equal(map[string]string{"key": "initial-value", "ignoredKey": "initial-ignored"}),
						"Once never applies again")
				}
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			},
			Entry("Once stamps created-once and does not apply it", lynqv1.CreationPolicyOnce, nil, false),
			Entry("WhenNeeded applies it", lynqv1.CreationPolicyWhenNeeded, nil, true),
			Entry("Once with ignoreFields does not apply it either (Once takes precedence)",
				lynqv1.CreationPolicyOnce, []string{"$.data.ignoredKey"}, false),
		)
	})

	Describe("Lynq's own annotations edited outside Lynq", func() {
		It("keeps a Ready Deployment Ready when annotated, and re-applies it when applied-hash is stripped", func() {
			const deployName = "uid-a-steady-deploy"
			h.createNode(nodeName, "uid-a", func(s *lynqv1.LynqNodeSpec) {
				s.Deployments = []lynqv1.TResource{envResource("steady-deployment", deployName,
					envDeploymentObject("steady", "busybox:1.36", nil),
					withWaitForReady(true),
					func(r *lynqv1.TResource) { r.TimeoutSeconds = 10 })}
			})
			markDeploymentRolledOut(h.ctx, h.ns, deployName)
			node := h.reconcileUntilStable(nodeName)
			Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
			specBefore := getDeployment(h.ctx, h.ns, deployName).Spec

			expectHealthy := func() {
				GinkgoHelper()
				node := h.reconcileUntilStable(nodeName)
				Expect(node.Status.FailedResources).To(BeZero())
				Expect(envConditionStatus(node, ConditionTypeDegraded)).NotTo(Equal(metav1.ConditionTrue))
				Expect(envConditionStatus(node, ConditionTypeReady)).To(Equal(metav1.ConditionTrue))
				Expect(h.recorder.count("ReadinessTimeout")).To(BeZero())
			}

			By("when another party annotates the Deployment")
			mergePatchAs(h.ctx, getDeployment(h.ctx, h.ns, deployName),
				`{"metadata":{"annotations":{"example.com/owner":"other"}}}`, "kubectl-annotate")
			markDeploymentRolledOut(h.ctx, h.ns, deployName) // the Deployment controller observes it

			By("then the annotation is kept, the spec untouched and the node stays Ready")
			expectHealthy()
			d := getDeployment(h.ctx, h.ns, deployName)
			Expect(d.Annotations).To(HaveKeyWithValue("example.com/owner", "other"))
			Expect(d.Spec).To(Equal(specBefore))

			By("when Lynq's applied-hash annotation is removed")
			hashBefore := d.Annotations[apply.AnnotationAppliedHash]
			Expect(hashBefore).NotTo(BeEmpty())
			stripped := getDeployment(h.ctx, h.ns, deployName)
			mergePatchAs(h.ctx, stripped, `{"metadata":{"annotations":{"lynq.sh/applied-hash":null}}}`, "kubectl-annotate")
			Expect(stripped.Annotations).NotTo(HaveKey(apply.AnnotationAppliedHash), "the removal's own response shows it gone")

			By("then Lynq re-applies the Deployment and restores it")
			_, err := h.reconcile(nodeName)
			Expect(err).NotTo(HaveOccurred())
			d = getDeployment(h.ctx, h.ns, deployName)
			Expect(d.Annotations).To(HaveKeyWithValue(apply.AnnotationAppliedHash, hashBefore))
			Expect(d.Annotations).To(HaveKeyWithValue("example.com/owner", "other"))
			Expect(d.Spec).To(Equal(specBefore))

			markDeploymentRolledOut(h.ctx, h.ns, deployName)
			expectHealthy()
		})
	})
})
