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
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/status"
)

// Status writes are batched, so a resource can be applied and then dropped from the LynqForm before
// status.appliedResources ever names it. It must be cleaned up all the same: once the status is
// written without it, nothing records that Lynq created it.
func TestCleanup_ResourceDroppedBeforeItsStatusIsWritten(t *testing.T) {
	for _, tt := range []struct {
		name    string
		cleanup func(*nodeSpecScenario)
	}{
		{"by the next reconcile", func(s *nodeSpecScenario) { s.reconcile() }},
		{"by the deletion of the LynqNode", func(s *nodeSpecScenario) {
			require.NoError(s.t, s.r.cleanupLynqNodeResources(context.Background(), s.node()))
		}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{ConfigMaps: []lynqv1.TResource{
				scenarioConfigMap("kept", "kept", nil), scenarioConfigMap("dropped", "dropped", nil),
			}})
			s.r.StatusManager = status.NewManager(s.client, status.WithFlushInterval(time.Hour))
			t.Cleanup(s.r.StatusManager.Stop)

			require.Empty(t, s.reconcile().Status.AppliedResources)
			require.NotNil(t, s.configMap("dropped"))
			s.updateSpec(func(spec *lynqv1.LynqNodeSpec) { spec.ConfigMaps = spec.ConfigMaps[:1] })
			tt.cleanup(s)

			require.Nil(t, s.configMap("dropped"))
		})
	}
}

// The hub reads "Ready with the generation observed" as a completed rollout and records it for good.
// Each published field can reach the API server in its own write, so none of those writes may pair
// the new generation with the Ready condition of the previous spec.
func TestStatus_NewGenerationIsNeverPairedWithTheOldReady(t *testing.T) {
	const name = "workload"
	s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{scenarioDeployment(name, name, true, 300)}})
	s.reconcile()
	s.setDeploymentAvailable(name, 1)
	require.True(t, reachedReadyForCurrentSpec(s.reconcile()))

	var writes int
	recording := interceptor.NewClient(s.client.(client.WithWatch), interceptor.Funcs{
		SubResourceUpdate: func(ctx context.Context, c client.Client, sub string, obj client.Object, opts ...client.SubResourceUpdateOption) error {
			writes++
			require.False(t, reachedReadyForCurrentSpec(obj.(*lynqv1.LynqNode)), "status write %d", writes)
			return c.SubResource(sub).Update(ctx, obj, opts...)
		},
	})
	s.r.StatusManager = status.NewManager(recording, status.WithSyncMode())
	s.updateSpec(func(spec *lynqv1.LynqNodeSpec) {
		require.NoError(t, unstructured.SetNestedField(spec.Deployments[0].Spec.Object, int64(2), "spec", "replicas"))
	})

	node := s.reconcile()

	require.NotZero(t, writes)
	require.Equal(t, node.Generation, node.Status.ObservedGeneration)
}
