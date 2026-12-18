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

// Helpers for envtest specs that drive the LynqNode controller against a real API server.
//
// envtest runs kube-apiserver and etcd only: there is no garbage collector, no Deployment
// controller and no namespace controller. So every spec gets its own namespace (a deleted one
// never finishes terminating), reconciles are driven by calling Reconcile directly, and workload
// status is written by the test where a spec needs a resource to be Ready.

import (
	"context"
	"fmt"
	"sync"

	. "github.com/onsi/ginkgo/v2"
	. "github.com/onsi/gomega"
	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	utilrand "k8s.io/apimachinery/pkg/util/rand"
	"k8s.io/client-go/util/retry"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/status"
)

// envMaxReconciles bounds reconcileUntilStable. A healthy node settles in two or three passes
// (add finalizer, apply, confirm); hitting the bound means the controller keeps writing.
const envMaxReconciles = 10

// recordingRecorder keeps the reasons of the events the reconciler emits.
type recordingRecorder struct {
	mu      sync.Mutex
	reasons []string
}

func (r *recordingRecorder) Event(_ runtime.Object, _, reason, _ string) { r.add(reason) }
func (r *recordingRecorder) Eventf(_ runtime.Object, _, reason, _ string, _ ...interface{}) {
	r.add(reason)
}
func (r *recordingRecorder) AnnotatedEventf(_ runtime.Object, _ map[string]string, _, reason, _ string, _ ...interface{}) {
	r.add(reason)
}

func (r *recordingRecorder) add(reason string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.reasons = append(r.reasons, reason)
}

// count returns how many events with reason were emitted.
func (r *recordingRecorder) count(reason string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, got := range r.reasons {
		if got == reason {
			n++
		}
	}
	return n
}

// envHarness is one spec's namespace and LynqNode reconciler on the envtest API server.
type envHarness struct {
	ctx      context.Context
	ns       string
	recorder *recordingRecorder
	r        *LynqNodeReconciler
}

// newEnvHarness creates a namespace unique to the calling spec and a LynqNode reconciler on
// k8sClient. Call it inside an It or BeforeEach: k8sClient exists only after BeforeSuite.
func newEnvHarness() *envHarness {
	h := &envHarness{ctx: context.Background(), recorder: &recordingRecorder{}}
	h.ns = h.createNamespace("env")
	h.r = &LynqNodeReconciler{
		Client:        k8sClient,
		Scheme:        k8sClient.Scheme(),
		Recorder:      h.recorder,
		StatusManager: status.NewManager(k8sClient, status.WithSyncMode()),
	}
	return h
}

// createNamespace creates a namespace with a unique name starting with prefix.
func (h *envHarness) createNamespace(prefix string) string {
	name := fmt.Sprintf("%s-%s", prefix, utilrand.String(6))
	Expect(k8sClient.Create(h.ctx, &corev1.Namespace{ObjectMeta: metav1.ObjectMeta{Name: name}})).To(Succeed())
	return name
}

// newNode builds (does not create) a LynqNode in the harness namespace whose UID is uid.
// The resources go in by kind, as the LynqHub controller would resolve them from a LynqForm.
func (h *envHarness) newNode(name, uid string, mutate func(*lynqv1.LynqNodeSpec)) *lynqv1.LynqNode {
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      name,
			Namespace: h.ns,
			Annotations: map[string]string{
				"lynq.sh/activate": "true",
				"lynq.sh/extra":    "{}",
			},
		},
		Spec: lynqv1.LynqNodeSpec{UID: uid, TemplateRef: "env-form"},
	}
	if mutate != nil {
		mutate(&node.Spec)
	}
	return node
}

// createNode creates a LynqNode built by newNode and reconciles it until it settles.
func (h *envHarness) createNode(name, uid string, mutate func(*lynqv1.LynqNodeSpec)) *lynqv1.LynqNode {
	Expect(k8sClient.Create(h.ctx, h.newNode(name, uid, mutate))).To(Succeed())
	return h.reconcileUntilStable(name)
}

// reconcile runs one LynqNode reconcile.
func (h *envHarness) reconcile(name string) (reconcile.Result, error) {
	return h.r.Reconcile(h.ctx, reconcile.Request{NamespacedName: types.NamespacedName{Namespace: h.ns, Name: name}})
}

// reconcileUntilStable reconciles until a pass leaves the LynqNode unchanged (same
// resourceVersion), failing after envMaxReconciles passes. Returns the settled LynqNode.
func (h *envHarness) reconcileUntilStable(name string) *lynqv1.LynqNode {
	GinkgoHelper()
	before := h.getNode(name).ResourceVersion
	for i := 0; i < envMaxReconciles; i++ {
		_, err := h.reconcile(name)
		Expect(err).NotTo(HaveOccurred())
		after := h.getNode(name)
		if after.ResourceVersion == before {
			return after
		}
		before = after.ResourceVersion
	}
	Fail(fmt.Sprintf("LynqNode %s/%s still changing after %d reconciles", h.ns, name, envMaxReconciles))
	return nil
}

// getNode reads a LynqNode from the API server.
func (h *envHarness) getNode(name string) *lynqv1.LynqNode {
	GinkgoHelper()
	node := &lynqv1.LynqNode{}
	Expect(k8sClient.Get(h.ctx, types.NamespacedName{Namespace: h.ns, Name: name}, node)).To(Succeed())
	return node
}

// updateNode changes a LynqNode (a LynqForm change resolved by the hub) and reconciles it until
// it settles.
func (h *envHarness) updateNode(name string, mutate func(*lynqv1.LynqNodeSpec)) *lynqv1.LynqNode {
	GinkgoHelper()
	Expect(retry.RetryOnConflict(retry.DefaultRetry, func() error {
		node := h.getNode(name)
		mutate(&node.Spec)
		return k8sClient.Update(h.ctx, node)
	})).To(Succeed())
	return h.reconcileUntilStable(name)
}

// deleteNodeAndReconcile requests deletion of a LynqNode, checks the finalizer holds it while the
// cleanup has not run, then reconciles the cleanup and waits for the LynqNode to be gone.
// beforeCleanup, when set, runs while the LynqNode is held.
func (h *envHarness) deleteNodeAndReconcile(name string, beforeCleanup func()) {
	GinkgoHelper()
	Expect(k8sClient.Delete(h.ctx, h.getNode(name))).To(Succeed())

	held := h.getNode(name)
	Expect(held.DeletionTimestamp).NotTo(BeNil(), "the finalizer must hold the LynqNode until cleanup")
	Expect(held.Finalizers).To(ContainElement(LynqNodeFinalizer))
	if beforeCleanup != nil {
		beforeCleanup()
	}

	_, err := h.reconcile(name)
	Expect(err).NotTo(HaveOccurred())
	Eventually(func() bool {
		err := k8sClient.Get(h.ctx, types.NamespacedName{Namespace: h.ns, Name: name}, &lynqv1.LynqNode{})
		return apierrors.IsNotFound(err)
	}).Should(BeTrue(), "LynqNode must be gone once the cleanup removed its finalizer")
}

// envCondition returns a LynqNode condition, or nil.
func envCondition(node *lynqv1.LynqNode, condType string) *metav1.Condition {
	return meta.FindStatusCondition(node.Status.Conditions, condType)
}

// envConditionStatus returns a LynqNode condition's status, or "" when it is absent.
func envConditionStatus(node *lynqv1.LynqNode, condType string) metav1.ConditionStatus {
	if c := envCondition(node, condType); c != nil {
		return c.Status
	}
	return ""
}

// envAppliedKey is the status.appliedResources entry of a resource.
func envAppliedKey(kind, namespace, name, id string) string {
	return fmt.Sprintf("%s|%s/%s/%s@%s", (&LynqNodeReconciler{}).getAPIVersionForKind(kind), kind, namespace, name, id)
}

// createAsFieldManager creates obj as another field manager (a kubectl apply, or another
// controller), the way an object Lynq did not create comes to exist.
func createAsFieldManager(ctx context.Context, obj client.Object, manager string) {
	GinkgoHelper()
	Expect(k8sClient.Create(ctx, obj, client.FieldOwner(manager))).To(Succeed())
}

// envResource builds a TResource around an unstructured object.
func envResource(id, name string, obj map[string]interface{}, opts ...func(*lynqv1.TResource)) lynqv1.TResource {
	res := lynqv1.TResource{
		ID:           id,
		NameTemplate: name,
		Spec:         unstructured.Unstructured{Object: obj},
	}
	for _, opt := range opts {
		opt(&res)
	}
	return res
}

// envConfigMap builds a ConfigMap TResource with the given data.
func envConfigMap(id, name string, data map[string]interface{}, opts ...func(*lynqv1.TResource)) lynqv1.TResource {
	return envResource(id, name, map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"data":       data,
	}, opts...)
}

// envDeploymentObject is a one-container Deployment object. The pod template is labeled app.
func envDeploymentObject(app, image string, container map[string]interface{}) map[string]interface{} {
	c := map[string]interface{}{
		"name":    "app",
		"image":   image,
		"command": []interface{}{"sh", "-c", "sleep 3600"},
	}
	for k, v := range container {
		c[k] = v
	}
	return map[string]interface{}{
		"apiVersion": "apps/v1",
		"kind":       "Deployment",
		"spec": map[string]interface{}{
			"replicas": int64(1),
			"selector": map[string]interface{}{"matchLabels": map[string]interface{}{"app": app}},
			"template": map[string]interface{}{
				"metadata": map[string]interface{}{"labels": map[string]interface{}{"app": app}},
				"spec":     map[string]interface{}{"containers": []interface{}{c}},
			},
		},
	}
}

func withPolicy(p lynqv1.DeletionPolicy) func(*lynqv1.TResource) {
	return func(r *lynqv1.TResource) { r.DeletionPolicy = p }
}

func withTargetNamespace(ns string) func(*lynqv1.TResource) {
	return func(r *lynqv1.TResource) { r.TargetNamespace = ns }
}

func withWaitForReady(wait bool) func(*lynqv1.TResource) {
	return func(r *lynqv1.TResource) { r.WaitForReady = &wait }
}

// getUnstructured reads an object by apiVersion/kind. namespace is "" for cluster-scoped kinds.
func getUnstructured(ctx context.Context, apiVersion, kind, namespace, name string) (*unstructured.Unstructured, error) {
	obj := &unstructured.Unstructured{}
	obj.SetAPIVersion(apiVersion)
	obj.SetKind(kind)
	err := k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, obj)
	return obj, err
}

// getConfigMap reads a ConfigMap.
func getConfigMap(ctx context.Context, namespace, name string) *corev1.ConfigMap {
	GinkgoHelper()
	cm := &corev1.ConfigMap{}
	Expect(k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, cm)).To(Succeed())
	return cm
}

// configMapGone reports whether a ConfigMap no longer exists.
func configMapGone(ctx context.Context, namespace, name string) bool {
	err := k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, &corev1.ConfigMap{})
	return apierrors.IsNotFound(err)
}

// markDeploymentRolledOut writes the status the Deployment controller would once every replica
// runs the current generation. envtest has no Deployment controller.
func markDeploymentRolledOut(ctx context.Context, namespace, name string) {
	GinkgoHelper()
	Expect(retry.RetryOnConflict(retry.DefaultRetry, func() error {
		d := &appsv1.Deployment{}
		if err := k8sClient.Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, d); err != nil {
			return err
		}
		replicas := int32(1)
		if d.Spec.Replicas != nil {
			replicas = *d.Spec.Replicas
		}
		d.Status.ObservedGeneration = d.Generation
		d.Status.Replicas = replicas
		d.Status.UpdatedReplicas = replicas
		d.Status.ReadyReplicas = replicas
		d.Status.AvailableReplicas = replicas
		return k8sClient.Status().Update(ctx, d)
	})).To(Succeed())
}
