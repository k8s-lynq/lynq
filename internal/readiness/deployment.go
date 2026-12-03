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

package readiness

// DeploymentCounts are the fields Deployment readiness reads. The LynqNode controller fills them
// from an unstructured object and the LynqHub controller from a typed one, so both judge a
// Deployment by DeploymentRolledOut and cannot disagree about it.
type DeploymentCounts struct {
	Generation         int64
	ObservedGeneration int64
	// Replicas is spec.replicas (1 when unset).
	Replicas int64
	// StatusReplicas is status.replicas: pods of every ReplicaSet, old ones included.
	StatusReplicas int64
	Updated        int64
	Ready          int64
	Available      int64
}

// DeploymentRolledOut reports whether a Deployment runs its current spec on every replica and
// nothing else — the condition `kubectl rollout status` waits for:
//   - the Deployment controller observed the current generation;
//   - every replica is updated, ready and available;
//   - no pod of an older ReplicaSet is left (status.replicas <= updatedReplicas).
//
// The last check is what makes a failed rollout visible. During a RollingUpdate whose new pods
// crash, the old pods stay ready and available, so updated == ready == available == replicas
// can all hold (one surge pod updated, the old pod ready) while the new spec never served. Status
// replicas still counts the old pod, so the Deployment is not ready, and the LynqNode's readiness
// timeout fails it instead of reporting Ready and releasing a maxSkew slot.
//
// A Deployment scaled to 0 is not ready: nothing serves.
func DeploymentRolledOut(c DeploymentCounts) bool {
	if c.Generation != c.ObservedGeneration || c.Replicas == 0 {
		return false
	}
	return c.Updated == c.Replicas &&
		c.StatusReplicas <= c.Updated &&
		c.Ready == c.Replicas &&
		c.Available == c.Replicas
}
