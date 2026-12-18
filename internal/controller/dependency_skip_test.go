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

// Package controller - dependency_skip_test.go
//
// # Dependency Failure x skipOnDependencyFailure
//
// A failed dependency (apply error or readiness timeout) skips its dependents unless they set
// skipOnDependencyFailure=false; a dependency that is merely not ready yet blocks them
// silently. A failing upstream Deployment (for example a non-existent image) is modeled by never
// reporting it available, with a 1s timeoutSeconds.

package controller

import (
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
)

const (
	upstreamID   = "failing-deployment"
	upstreamName = "fail-deploy"
)

func TestDependencySkip_FailedDependencyAndSkipOnDependencyFailure(t *testing.T) {
	cm := func(id string, dependIDs ...string) lynqv1.TResource {
		return scenarioConfigMap(id, scenarioNodeName+"-"+id, map[string]interface{}{"id": id}, dependIDs...)
	}
	noSkip := func(res lynqv1.TResource) lynqv1.TResource { return withSkipOnDependencyFailure(res, false) }

	cases := []struct {
		name       string
		configMaps []lynqv1.TResource
		// upstreamStarting keeps the upstream within its timeout (not ready, not failed)
		// instead of letting it time out.
		upstreamStarting bool

		wantCreated        []string // ConfigMap resource IDs that must exist
		wantAbsent         []string // ConfigMap resource IDs that must not exist
		wantSkipped        int32
		wantSkippedIDs     []string
		wantReady          int32
		wantSkippedEvents  int
		wantProceedEvents  int
		wantDegraded       bool
		wantSkipEventNames []string // "resource<-dependency" pairs named in DependencySkipped events

		// thenUpstreamRecovers reports the upstream available and reconciles again; every
		// dependent must then be created and nothing skipped.
		thenUpstreamRecovers bool
	}{
		{
			name:               "default (skipOnDependencyFailure=true): dependent skipped and tracked",
			configMaps:         []lynqv1.TResource{cm("dependent-config", upstreamID)},
			wantAbsent:         []string{"dependent-config"},
			wantSkipped:        1,
			wantSkippedIDs:     []string{"dependent-config"},
			wantSkippedEvents:  1,
			wantDegraded:       true,
			wantSkipEventNames: []string{"dependent-config<-" + upstreamID},
		},
		{
			name:              "skipOnDependencyFailure=false: dependent created anyway",
			configMaps:        []lynqv1.TResource{noSkip(cm("cleanup-config", upstreamID))},
			wantCreated:       []string{"cleanup-config"},
			wantReady:         1,
			wantProceedEvents: 1,
			wantDegraded:      true,
		},
		{
			name:               "cascade A -> B -> C: both levels skipped",
			configMaps:         []lynqv1.TResource{cm("resource-b", upstreamID), cm("resource-c", "resource-b")},
			wantAbsent:         []string{"resource-b", "resource-c"},
			wantSkipped:        2,
			wantSkippedIDs:     []string{"resource-b", "resource-c"},
			wantSkippedEvents:  2,
			wantDegraded:       true,
			wantSkipEventNames: []string{"resource-b<-" + upstreamID, "resource-c<-resource-b"},
		},
		{
			name:              "mixed chain: B (skip=false) created, so C created too",
			configMaps:        []lynqv1.TResource{noSkip(cm("resource-b", upstreamID)), cm("resource-c", "resource-b")},
			wantCreated:       []string{"resource-b", "resource-c"},
			wantReady:         2,
			wantProceedEvents: 1,
			wantDegraded:      true,
		},
		{
			name:               "siblings skipped at the same level are published sorted",
			configMaps:         []lynqv1.TResource{cm("zeta-config", upstreamID), cm("alpha-config", upstreamID), cm("mid-config", upstreamID)},
			wantAbsent:         []string{"zeta-config", "alpha-config", "mid-config"},
			wantSkipped:        3,
			wantSkippedIDs:     []string{"alpha-config", "mid-config", "zeta-config"},
			wantSkippedEvents:  3,
			wantDegraded:       true,
			wantSkipEventNames: []string{"alpha-config<-" + upstreamID, "mid-config<-" + upstreamID, "zeta-config<-" + upstreamID},
		},
		{
			name:               "a resource without dependencies is unaffected by the failure",
			configMaps:         []lynqv1.TResource{cm("independent"), cm("dependent-config", upstreamID)},
			wantCreated:        []string{"independent"},
			wantAbsent:         []string{"dependent-config"},
			wantSkipped:        1,
			wantSkippedIDs:     []string{"dependent-config"},
			wantReady:          1,
			wantSkippedEvents:  1,
			wantDegraded:       true,
			wantSkipEventNames: []string{"dependent-config<-" + upstreamID},
		},
		{
			name: "diamond: one skipped dependency is enough to skip a joint dependent",
			configMaps: []lynqv1.TResource{
				cm("left", upstreamID),
				noSkip(cm("right", upstreamID)),
				cm("join", "left", "right"),
			},
			wantCreated:        []string{"right"},
			wantAbsent:         []string{"left", "join"},
			wantSkipped:        2,
			wantSkippedIDs:     []string{"left", "join"},
			wantReady:          1,
			wantSkippedEvents:  2,
			wantProceedEvents:  1,
			wantDegraded:       true,
			wantSkipEventNames: []string{"left<-" + upstreamID, "join<-left"},
		},
		{
			name:                 "upstream recovering clears the skip and creates the dependent",
			configMaps:           []lynqv1.TResource{cm("dependent-config", upstreamID)},
			wantAbsent:           []string{"dependent-config"},
			wantSkipped:          1,
			wantSkippedIDs:       []string{"dependent-config"},
			wantSkippedEvents:    1,
			wantDegraded:         true,
			wantSkipEventNames:   []string{"dependent-config<-" + upstreamID},
			thenUpstreamRecovers: true,
		},
		{
			name:                 "not-ready (within timeout) dependency blocks silently, then the dependent follows",
			configMaps:           []lynqv1.TResource{cm("dependent-config", upstreamID)},
			upstreamStarting:     true,
			wantAbsent:           []string{"dependent-config"},
			thenUpstreamRecovers: true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			// Given a waitForReady Deployment that never becomes available, and ConfigMaps
			// that depend on it
			timeout := int32(1)
			if tc.upstreamStarting {
				timeout = 120
			}
			s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{
				Deployments: []lynqv1.TResource{scenarioDeployment(upstreamID, upstreamName, true, timeout)},
				ConfigMaps:  tc.configMaps,
			})

			// When the node is reconciled while the Deployment is starting
			node := s.reconcile()
			require.NotNil(t, s.deployment(upstreamName), "the upstream Deployment must be created")
			require.Zero(t, node.Status.FailedResources, "within its timeout the upstream is only not ready")
			require.Zero(t, node.Status.SkippedResources, "a not-ready dependency must not skip its dependents")
			require.Empty(t, eventsWithReason(s.drainEvents(), "DependencySkipped"))

			// And, unless it is still starting, again after its timeout
			if !tc.upstreamStarting {
				time.Sleep(1100 * time.Millisecond)
				node = s.reconcile()
			}
			events := s.drainEvents()

			// Then the dependents are created or skipped as the policy says
			for _, id := range tc.wantCreated {
				created := s.configMap("test-node-" + id)
				if assert.NotNil(t, created, "%s must be created", id) {
					assert.Equal(t, id, created.Data["id"])
				}
			}
			for _, id := range tc.wantAbsent {
				assert.Nil(t, s.configMap("test-node-"+id), "%s must not be created", id)
			}

			// And the status counts them
			assert.Equal(t, tc.wantSkipped, node.Status.SkippedResources)
			if len(tc.wantSkippedIDs) == 0 {
				assert.Empty(t, node.Status.SkippedResourceIds)
			} else {
				assert.Equal(t, tc.wantSkippedIDs, node.Status.SkippedResourceIds)
			}
			assert.Equal(t, tc.wantReady, node.Status.ReadyResources)
			assert.Equal(t, int32(1+len(tc.configMaps)), node.Status.DesiredResources)
			if tc.upstreamStarting {
				assert.Zero(t, node.Status.FailedResources)
				assertNodeCondition(t, node, ConditionTypeReady, metav1.ConditionFalse, ReasonNotAllResourcesReady)
			} else {
				// Only the Deployment failed; a skipped resource is not counted as failed.
				assert.Equal(t, int32(1), node.Status.FailedResources)
				assertNodeCondition(t, node, ConditionTypeReady, metav1.ConditionFalse, ReasonResourcesFailed)
			}
			assertNodeCondition(t, node, ConditionTypeDegraded, conditionStatusFor(tc.wantDegraded), "")

			// And the events say why
			skippedEvents := eventsWithReason(events, "DependencySkipped")
			assert.Len(t, skippedEvents, tc.wantSkippedEvents)
			assert.Len(t, eventsWithReason(events, "DependencyFailedButProceeding"), tc.wantProceedEvents)
			for i, pair := range tc.wantSkipEventNames {
				parts := strings.SplitN(pair, "<-", 2)
				if assert.Less(t, i, len(skippedEvents)) {
					assert.Contains(t, skippedEvents[i], "'"+parts[0]+"' skipped because dependency '"+parts[1]+"' failed")
				}
			}

			if !tc.thenUpstreamRecovers {
				return
			}

			// When the upstream becomes available
			s.setDeploymentAvailable(upstreamName, 1)
			s.reconcile() // the upstream is Ready: its dependents are applied
			node = s.reconcile()

			// Then every dependent exists and nothing is skipped or failed
			for _, res := range tc.configMaps {
				assert.NotNil(t, s.configMap("test-node-"+res.ID), "%s must be created once the upstream is Ready", res.ID)
			}
			assert.Zero(t, node.Status.SkippedResources)
			assert.Zero(t, node.Status.FailedResources)
			assert.Equal(t, int32(1+len(tc.configMaps)), node.Status.ReadyResources)
			assertNodeCondition(t, node, ConditionTypeReady, metav1.ConditionTrue, "Reconciled")
			assertNodeCondition(t, node, ConditionTypeDegraded, metav1.ConditionFalse, "Healthy")
			assert.Empty(t, eventsWithReason(s.drainEvents(), "DependencySkipped"))
			// The IDs skipped before the recovery must not outlive it.
			assert.Empty(t, node.Status.SkippedResourceIds)
		})
	}
}

func TestDependencySkip_AllowsFailureButStillWaitsForOtherDependencies(t *testing.T) {
	failed := scenarioConfigMap("broken", "broken", map[string]interface{}{"value": "{{ .missing }}"})
	starting := scenarioDeployment("starting", "starting", true, 120)
	dependent := withSkipOnDependencyFailure(scenarioConfigMap("consumer", "consumer", nil, failed.ID, starting.ID), false)
	s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{
		Deployments: []lynqv1.TResource{starting},
		ConfigMaps:  []lynqv1.TResource{failed, dependent},
	})

	node := s.reconcile()
	assert.Equal(t, int32(1), node.Status.FailedResources)
	assert.Zero(t, node.Status.SkippedResources)
	assert.Nil(t, s.configMap("consumer"))
	assert.Empty(t, eventsWithReason(s.drainEvents(), "DependencyFailedButProceeding"))

	s.setDeploymentAvailable("starting", 1)
	node = s.reconcile()
	assert.Equal(t, int32(1), node.Status.FailedResources)
	assert.NotNil(t, s.configMap("consumer"))
	assert.Len(t, eventsWithReason(s.drainEvents(), "DependencyFailedButProceeding"), 1)
}
