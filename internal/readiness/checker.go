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

import (
	appsv1 "k8s.io/api/apps/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

const (
	// ConditionStatusTrue represents a true condition status
	ConditionStatusTrue = "True"

	kindDeployment = "Deployment"
)

// Checker checks if resources are ready
type Checker struct{}

// NewChecker creates a new readiness checker
func NewChecker() *Checker {
	return &Checker{}
}

// IsReady checks if a resource is ready based on its type
func (c *Checker) IsReady(obj *unstructured.Unstructured) bool {
	gvk := obj.GroupVersionKind()

	switch gvk.Kind {
	case "Namespace":
		return c.isNamespaceReady(obj)
	case "ConfigMap", "Secret", "ServiceAccount":
		return true // These are ready immediately
	case "Service":
		return c.isServiceReady(obj)
	case kindDeployment:
		return c.isDeploymentReady(obj)
	case "StatefulSet":
		return c.isStatefulSetReady(obj)
	case "DaemonSet":
		return c.isDaemonSetReady(obj)
	case "Job":
		return c.isJobReady(obj)
	case "CronJob":
		return true // CronJobs are ready when created
	case "Ingress":
		return c.isIngressReady(obj)
	case "PersistentVolumeClaim":
		return c.isPVCReady(obj)
	case "PodDisruptionBudget":
		return true // PDBs are ready immediately after creation
	case "NetworkPolicy":
		return true // NetworkPolicies are ready immediately after creation
	case "HorizontalPodAutoscaler":
		return c.isHPAReady(obj)
	default:
		// For custom resources, check status.conditions
		return c.hasReadyCondition(obj)
	}
}

// isNamespaceReady checks if a namespace is ready
func (c *Checker) isNamespaceReady(obj *unstructured.Unstructured) bool {
	phase, found, _ := unstructured.NestedString(obj.Object, "status", "phase")
	if !found {
		return false
	}
	return phase == "Active"
}

// isServiceReady checks if a service is ready
func (c *Checker) isServiceReady(obj *unstructured.Unstructured) bool {
	// Services are generally ready immediately
	// For LoadBalancer type, we could check for ingress IP
	serviceType, _, _ := unstructured.NestedString(obj.Object, "spec", "type")
	if serviceType == "LoadBalancer" {
		ingress, found, _ := unstructured.NestedSlice(obj.Object, "status", "loadBalancer", "ingress")
		return found && len(ingress) > 0
	}
	return true
}

// isDeploymentReady reads a Deployment's counts and judges them by DeploymentRolledOut, the rule
// the LynqHub controller's rollout throttling also uses.
func (c *Checker) isDeploymentReady(obj *unstructured.Unstructured) bool {
	return DeploymentRolledOut(deploymentCounts(obj))
}

// deploymentCounts reads the fields DeploymentRolledOut judges from an unstructured Deployment.
func deploymentCounts(obj *unstructured.Unstructured) DeploymentCounts {
	n := func(fields ...string) int64 {
		v, _, _ := unstructured.NestedInt64(obj.Object, fields...)
		return v
	}
	replicas, found, _ := unstructured.NestedInt64(obj.Object, "spec", "replicas")
	if !found {
		replicas = 1 // the API server's default
	}
	return DeploymentCounts{
		Generation:         n("metadata", "generation"),
		ObservedGeneration: n("status", "observedGeneration"),
		Replicas:           replicas,
		StatusReplicas:     n("status", "replicas"),
		Updated:            n("status", "updatedReplicas"),
		Ready:              n("status", "readyReplicas"),
		Available:          n("status", "availableReplicas"),
	}
}

// isStatefulSetReady checks if a statefulset is ready
// A statefulset is considered ready when:
// 1. The controller has observed the latest spec (observedGeneration == generation)
// 2. All replicas are updated to the latest spec (updatedReplicas == replicas)
// 3. All replicas are ready (readyReplicas == replicas)
// 4. All replicas are at current revision (currentReplicas == replicas), except under OnDelete
// This ensures that during a rolling update, we wait for all pods to be updated and ready.
func (c *Checker) isStatefulSetReady(obj *unstructured.Unstructured) bool {
	// Check observed generation
	generation, _, _ := unstructured.NestedInt64(obj.Object, "metadata", "generation")
	observedGeneration, _, _ := unstructured.NestedInt64(obj.Object, "status", "observedGeneration")

	if generation != observedGeneration {
		return false
	}

	// Check replicas
	replicas, found, _ := unstructured.NestedInt64(obj.Object, "spec", "replicas")
	if !found {
		replicas = 1 // Default replicas when not specified
	}

	// Special case: statefulset scaled to 0 is considered not ready
	// (no pods serving traffic, even though it's at desired state)
	if replicas == 0 {
		return false
	}

	readyReplicas, _, _ := unstructured.NestedInt64(obj.Object, "status", "readyReplicas")
	updatedReplicas, _, _ := unstructured.NestedInt64(obj.Object, "status", "updatedReplicas")
	currentReplicas, _, _ := unstructured.NestedInt64(obj.Object, "status", "currentReplicas")

	// StatefulSet is ready when ALL conditions are met:
	// - updatedReplicas == replicas: All pods are running the new spec
	// - readyReplicas == replicas: All pods have passed readiness probes
	// - currentReplicas == replicas: All pods are at current revision. Kubernetes does not move the
	//   current revision under OnDelete, so there it stays behind after every pod was replaced.
	strategy, _, _ := unstructured.NestedString(obj.Object, "spec", "updateStrategy", "type")
	return updatedReplicas == replicas && readyReplicas == replicas &&
		(currentReplicas == replicas || strategy == string(appsv1.OnDeleteStatefulSetStrategyType))
}

// isDaemonSetReady checks if a daemonset is ready
// A daemonset is considered ready when:
// 1. All desired pods are scheduled (currentNumberScheduled == desiredNumberScheduled)
// 2. All pods are updated to the latest spec (updatedNumberScheduled == desiredNumberScheduled)
// 3. All pods are ready (numberReady == desiredNumberScheduled)
// 4. All pods are available (numberAvailable == desiredNumberScheduled)
// This ensures that during a rolling update, we wait for all pods to be updated and ready.
func (c *Checker) isDaemonSetReady(obj *unstructured.Unstructured) bool {
	// Check observed generation
	generation, _, _ := unstructured.NestedInt64(obj.Object, "metadata", "generation")
	observedGeneration, _, _ := unstructured.NestedInt64(obj.Object, "status", "observedGeneration")

	if generation != observedGeneration {
		return false
	}

	desiredNumberScheduled, _, _ := unstructured.NestedInt64(obj.Object, "status", "desiredNumberScheduled")

	// DaemonSet with no nodes to schedule is not ready
	if desiredNumberScheduled == 0 {
		return false
	}

	currentNumberScheduled, _, _ := unstructured.NestedInt64(obj.Object, "status", "currentNumberScheduled")
	updatedNumberScheduled, _, _ := unstructured.NestedInt64(obj.Object, "status", "updatedNumberScheduled")
	numberReady, _, _ := unstructured.NestedInt64(obj.Object, "status", "numberReady")
	numberAvailable, _, _ := unstructured.NestedInt64(obj.Object, "status", "numberAvailable")

	// DaemonSet is ready when ALL conditions are met
	return currentNumberScheduled == desiredNumberScheduled &&
		updatedNumberScheduled == desiredNumberScheduled &&
		numberReady == desiredNumberScheduled &&
		numberAvailable == desiredNumberScheduled
}

// isJobReady checks if a job is complete
func (c *Checker) isJobReady(obj *unstructured.Unstructured) bool {
	conditions, _, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	complete := false
	for _, cond := range conditions {
		condMap, ok := cond.(map[string]interface{})
		if !ok {
			continue
		}
		condStatus, _, _ := unstructured.NestedString(condMap, "status")
		if condStatus != ConditionStatusTrue {
			continue
		}
		condType, _, _ := unstructured.NestedString(condMap, "type")
		switch condType {
		case "Complete":
			complete = true
		case "Failed":
			return false
		}
	}

	return complete
}

// isIngressReady checks if an ingress is ready
func (c *Checker) isIngressReady(obj *unstructured.Unstructured) bool {
	// Check for load balancer ingress
	ingress, found, _ := unstructured.NestedSlice(obj.Object, "status", "loadBalancer", "ingress")
	if found && len(ingress) > 0 {
		return true
	}

	// Some ingress controllers don't populate status, so check if rules exist
	rules, found, _ := unstructured.NestedSlice(obj.Object, "spec", "rules")
	return found && len(rules) > 0
}

// isPVCReady checks if a PVC is bound
func (c *Checker) isPVCReady(obj *unstructured.Unstructured) bool {
	phase, found, _ := unstructured.NestedString(obj.Object, "status", "phase")
	if !found {
		return false
	}
	return phase == "Bound"
}

// isHPAReady checks if a HorizontalPodAutoscaler is ready
func (c *Checker) isHPAReady(obj *unstructured.Unstructured) bool {
	// Check for AbleToScale condition
	conditions, found, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	if !found {
		return false
	}

	for _, cond := range conditions {
		condMap, ok := cond.(map[string]interface{})
		if !ok {
			continue
		}

		condType, _, _ := unstructured.NestedString(condMap, "type")
		condStatus, _, _ := unstructured.NestedString(condMap, "status")

		// HPA is ready when AbleToScale condition is True
		if condType == "AbleToScale" && condStatus == ConditionStatusTrue {
			return true
		}
	}

	return false
}

// hasReadyCondition checks for a Ready condition in status.conditions
func (c *Checker) hasReadyCondition(obj *unstructured.Unstructured) bool {
	conditions, found, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	if !found {
		// No conditions, assume ready if resource exists
		return true
	}

	for _, cond := range conditions {
		condMap, ok := cond.(map[string]interface{})
		if !ok {
			continue
		}

		condType, _, _ := unstructured.NestedString(condMap, "type")
		condStatus, _, _ := unstructured.NestedString(condMap, "status")

		if condType == "Ready" && condStatus == ConditionStatusTrue {
			return true
		}
	}

	return false
}

// HasRolloutFailed reports whether the resource's own controller has declared its rollout
// failed. Today that is only a Deployment whose Progressing condition is False with reason
// ProgressDeadlineExceeded — Kubernetes' verdict that the rollout stopped making progress
// within spec.progressDeadlineSeconds. Not-ready on its own is never a rollout failure.
func (c *Checker) HasRolloutFailed(obj *unstructured.Unstructured) bool {
	if obj.GroupVersionKind().Kind != kindDeployment {
		return false
	}

	conditions, _, _ := unstructured.NestedSlice(obj.Object, "status", "conditions")
	for _, cond := range conditions {
		condMap, ok := cond.(map[string]interface{})
		if !ok {
			continue
		}

		condType, _, _ := unstructured.NestedString(condMap, "type")
		condStatus, _, _ := unstructured.NestedString(condMap, "status")
		condReason, _, _ := unstructured.NestedString(condMap, "reason")

		if condType == "Progressing" && condStatus == "False" && condReason == "ProgressDeadlineExceeded" {
			return true
		}
	}

	return false
}
