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
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	appsv1 "k8s.io/api/apps/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/readiness"
)

// The LynqHub controller (maxSkew slots) and the LynqNode controller (Ready, readiness timeout)
// must judge a Deployment the same way. When they disagreed, a RollingUpdate whose new pods crashed
// was Ready to the LynqNode controller (the old pod kept every count up) but not to the hub, so
// the node kept its slot without ever failing and the LynqForm rollout stayed InProgress forever.
func TestRegression_DeploymentReadinessAgreesAcrossControllers(t *testing.T) {
	deploy := func(gen, observed int64, replicas *int32, status appsv1.DeploymentStatus) *appsv1.Deployment {
		status.ObservedGeneration = observed
		return &appsv1.Deployment{
			TypeMeta:   metav1.TypeMeta{APIVersion: "apps/v1", Kind: "Deployment"},
			ObjectMeta: metav1.ObjectMeta{Name: "app", Namespace: "default", Generation: gen},
			Spec:       appsv1.DeploymentSpec{Replicas: replicas},
			Status:     status,
		}
	}

	cases := []struct {
		name string
		d    *appsv1.Deployment
		want bool
	}{
		{"rolled out", deploy(2, 2, ptrInt32(1), appsv1.DeploymentStatus{Replicas: 1, UpdatedReplicas: 1, ReadyReplicas: 1, AvailableReplicas: 1}), true},
		{"replicas unset defaults to 1", deploy(1, 1, nil, appsv1.DeploymentStatus{Replicas: 1, UpdatedReplicas: 1, ReadyReplicas: 1, AvailableReplicas: 1}), true},
		{"new pod crashing, old pod serving", deploy(2, 2, ptrInt32(1), appsv1.DeploymentStatus{Replicas: 2, UpdatedReplicas: 1, ReadyReplicas: 1, AvailableReplicas: 1}), false},
		{"new generation not observed yet", deploy(3, 2, ptrInt32(1), appsv1.DeploymentStatus{Replicas: 1, UpdatedReplicas: 1, ReadyReplicas: 1, AvailableReplicas: 1}), false},
		{"pods still starting", deploy(1, 1, ptrInt32(3), appsv1.DeploymentStatus{Replicas: 3, UpdatedReplicas: 3, ReadyReplicas: 1, AvailableReplicas: 1}), false},
		{"scaled to zero", deploy(1, 1, ptrInt32(0), appsv1.DeploymentStatus{}), false},
	}

	checker := readiness.NewChecker()
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			raw, err := runtime.DefaultUnstructuredConverter.ToUnstructured(tc.d)
			require.NoError(t, err)

			reader := fake.NewClientBuilder().WithScheme(setupTestScheme(t)).WithObjects(tc.d).Build()
			hub := &LynqHubReconciler{APIReader: reader}
			node := &lynqv1.LynqNode{Status: lynqv1.LynqNodeStatus{AppliedResources: []string{"Deployment/default/app@app"}}}
			assert.Equal(t, tc.want, hub.isNodeResourcesActuallyReady(t.Context(), node), "LynqHub controller")
			assert.Equal(t, tc.want, checker.IsReady(&unstructured.Unstructured{Object: raw}), "LynqNode controller")
		})
	}
}
