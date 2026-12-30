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
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func TestChecker_IsReady(t *testing.T) {
	checker := NewChecker()

	tests := []struct {
		name string
		obj  *unstructured.Unstructured
		want bool
	}{
		// Namespace tests
		{
			name: "Namespace - Active",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Namespace",
					"status": map[string]interface{}{
						"phase": "Active",
					},
				},
			},
			want: true,
		},
		{
			name: "Namespace - Terminating",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Namespace",
					"status": map[string]interface{}{
						"phase": "Terminating",
					},
				},
			},
			want: false,
		},
		// ConfigMap, Secret, ServiceAccount - always ready
		{
			name: "ConfigMap - always ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "ConfigMap",
				},
			},
			want: true,
		},
		{
			name: "Secret - always ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Secret",
				},
			},
			want: true,
		},
		{
			name: "ServiceAccount - always ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "ServiceAccount",
				},
			},
			want: true,
		},
		// Service tests
		{
			name: "Service - ClusterIP",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Service",
					"spec": map[string]interface{}{
						"type": "ClusterIP",
					},
				},
			},
			want: true,
		},
		{
			name: "Service - LoadBalancer with ingress",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Service",
					"spec": map[string]interface{}{
						"type": "LoadBalancer",
					},
					"status": map[string]interface{}{
						"loadBalancer": map[string]interface{}{
							"ingress": []interface{}{
								map[string]interface{}{"ip": "192.168.1.1"},
							},
						},
					},
				},
			},
			want: true,
		},
		{
			name: "Service - LoadBalancer without ingress",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "Service",
					"spec": map[string]interface{}{
						"type": "LoadBalancer",
					},
				},
			},
			want: false,
		},
		// Deployment tests
		{
			name: "Deployment - ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "Deployment",
					"metadata": map[string]interface{}{
						"generation": int64(1),
					},
					"spec": map[string]interface{}{
						"replicas": int64(3),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(1),
						"availableReplicas":  int64(3),
						"updatedReplicas":    int64(3),
						"readyReplicas":      int64(3),
					},
				},
			},
			want: true,
		},
		{
			// A RollingUpdate whose surge pod crashes: the old pod keeps every count at 1, but
			// status.replicas still counts it, so the new spec never rolled out.
			name: "Deployment - not ready (new pod failing, old pod still serving)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "Deployment",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas": int64(1),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"replicas":           int64(2),
						"updatedReplicas":    int64(1),
						"readyReplicas":      int64(1),
						"availableReplicas":  int64(1),
					},
				},
			},
			want: false,
		},
		{
			name: "Deployment - ready (old pods gone after the rollout)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "Deployment",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas": int64(1),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"replicas":           int64(1),
						"updatedReplicas":    int64(1),
						"readyReplicas":      int64(1),
						"availableReplicas":  int64(1),
					},
				},
			},
			want: true,
		},
		{
			name: "Deployment - not ready (replicas mismatch)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "Deployment",
					"metadata": map[string]interface{}{
						"generation": int64(1),
					},
					"spec": map[string]interface{}{
						"replicas": int64(3),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(1),
						"availableReplicas":  int64(1),
						"updatedReplicas":    int64(1),
						"readyReplicas":      int64(1),
					},
				},
			},
			want: false,
		},
		{
			name: "Deployment - not ready (rolling update in progress)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "Deployment",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas": int64(3),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"availableReplicas":  int64(3), // Old pods still available
						"updatedReplicas":    int64(2), // Only 2 pods updated
						"readyReplicas":      int64(3), // Includes old pods
					},
				},
			},
			want: false,
		},
		// StatefulSet tests
		{
			name: "StatefulSet - ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "StatefulSet",
					"metadata": map[string]interface{}{
						"generation": int64(1),
					},
					"spec": map[string]interface{}{
						"replicas": int64(3),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(1),
						"readyReplicas":      int64(3),
						"updatedReplicas":    int64(3),
						"currentReplicas":    int64(3),
					},
				},
			},
			want: true,
		},
		{
			name: "StatefulSet - not ready (rolling update in progress)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "StatefulSet",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas": int64(3),
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"readyReplicas":      int64(3),
						"updatedReplicas":    int64(1), // Only 1 pod updated
						"currentReplicas":    int64(3),
					},
				},
			},
			want: false,
		},
		{
			name: "StatefulSet - ready (OnDelete, every pod replaced)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "StatefulSet",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas":       int64(3),
						"updateStrategy": map[string]interface{}{"type": "OnDelete"},
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"readyReplicas":      int64(3),
						"updatedReplicas":    int64(3),
					},
				},
			},
			want: true,
		},
		{
			name: "StatefulSet - not ready (OnDelete, one pod not replaced)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "StatefulSet",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"spec": map[string]interface{}{
						"replicas":       int64(3),
						"updateStrategy": map[string]interface{}{"type": "OnDelete"},
					},
					"status": map[string]interface{}{
						"observedGeneration": int64(2),
						"readyReplicas":      int64(3),
						"updatedReplicas":    int64(2),
						"currentReplicas":    int64(1),
					},
				},
			},
			want: false,
		},
		// DaemonSet tests
		{
			name: "DaemonSet - ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "DaemonSet",
					"metadata": map[string]interface{}{
						"generation": int64(1),
					},
					"status": map[string]interface{}{
						"observedGeneration":     int64(1),
						"desiredNumberScheduled": int64(3),
						"currentNumberScheduled": int64(3),
						"updatedNumberScheduled": int64(3),
						"numberReady":            int64(3),
						"numberAvailable":        int64(3),
					},
				},
			},
			want: true,
		},
		{
			name: "DaemonSet - not ready (rolling update in progress)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "DaemonSet",
					"metadata": map[string]interface{}{
						"generation": int64(2),
					},
					"status": map[string]interface{}{
						"observedGeneration":     int64(2),
						"desiredNumberScheduled": int64(3),
						"currentNumberScheduled": int64(3),
						"updatedNumberScheduled": int64(1), // Only 1 pod updated
						"numberReady":            int64(3),
						"numberAvailable":        int64(3),
					},
				},
			},
			want: false,
		},
		{
			name: "DaemonSet - not ready (numberReady mismatch)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "DaemonSet",
					"metadata": map[string]interface{}{
						"generation": int64(1),
					},
					"status": map[string]interface{}{
						"observedGeneration":     int64(1),
						"desiredNumberScheduled": int64(3),
						"currentNumberScheduled": int64(3),
						"updatedNumberScheduled": int64(3),
						"numberReady":            int64(1),
						"numberAvailable":        int64(1),
					},
				},
			},
			want: false,
		},
		// Job tests
		{
			name: "Job - completed",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "batch/v1",
					"kind":       "Job",
					"status": map[string]interface{}{
						"conditions": []interface{}{
							map[string]interface{}{
								"type":   "Complete",
								"status": "True",
							},
						},
					},
				},
			},
			want: true,
		},
		{
			name: "Job - failed",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "batch/v1",
					"kind":       "Job",
					"status": map[string]interface{}{
						"conditions": []interface{}{
							map[string]interface{}{
								"type":   "Failed",
								"status": "True",
							},
						},
					},
				},
			},
			want: false,
		},
		{
			name: "Job - complete and failed",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "batch/v1",
					"kind":       "Job",
					"status": map[string]interface{}{
						"conditions": []interface{}{
							map[string]interface{}{"type": "Complete", "status": "True"},
							map[string]interface{}{"type": "Failed", "status": "True"},
						},
					},
				},
			},
			want: false,
		},
		{
			name: "Job - partial completions",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "batch/v1",
					"kind":       "Job",
					"spec":       map[string]interface{}{"completions": int64(3)},
					"status": map[string]interface{}{
						"succeeded": int64(1),
						"active":    int64(2),
					},
				},
			},
			want: false,
		},
		// CronJob - always ready
		{
			name: "CronJob - always ready",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "batch/v1",
					"kind":       "CronJob",
				},
			},
			want: true,
		},
		// Ingress tests
		{
			name: "Ingress - with load balancer ingress",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "networking.k8s.io/v1",
					"kind":       "Ingress",
					"status": map[string]interface{}{
						"loadBalancer": map[string]interface{}{
							"ingress": []interface{}{
								map[string]interface{}{"ip": "192.168.1.1"},
							},
						},
					},
				},
			},
			want: true,
		},
		{
			name: "Ingress - with rules",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "networking.k8s.io/v1",
					"kind":       "Ingress",
					"spec": map[string]interface{}{
						"rules": []interface{}{
							map[string]interface{}{
								"host": "example.com",
							},
						},
					},
				},
			},
			want: true,
		},
		// PVC tests
		{
			name: "PVC - Bound",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "PersistentVolumeClaim",
					"status": map[string]interface{}{
						"phase": "Bound",
					},
				},
			},
			want: true,
		},
		{
			name: "PVC - Pending",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "v1",
					"kind":       "PersistentVolumeClaim",
					"status": map[string]interface{}{
						"phase": "Pending",
					},
				},
			},
			want: false,
		},
		// Custom resource with Ready condition
		{
			name: "CustomResource - Ready condition true",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "example.com/v1",
					"kind":       "CustomResource",
					"status": map[string]interface{}{
						"conditions": []interface{}{
							map[string]interface{}{
								"type":   "Ready",
								"status": "True",
							},
						},
					},
				},
			},
			want: true,
		},
		{
			name: "CustomResource - no conditions (assume ready)",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "example.com/v1",
					"kind":       "CustomResource",
				},
			},
			want: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := checker.IsReady(tt.obj); got != tt.want {
				t.Errorf("IsReady() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestChecker_HasRolloutFailed(t *testing.T) {
	checker := NewChecker()

	deploymentWithConditions := func(conditions ...interface{}) *unstructured.Unstructured {
		return &unstructured.Unstructured{
			Object: map[string]interface{}{
				"apiVersion": "apps/v1",
				"kind":       "Deployment",
				"status":     map[string]interface{}{"conditions": conditions},
			},
		}
	}
	condition := func(condType, status, reason string) map[string]interface{} {
		return map[string]interface{}{"type": condType, "status": status, "reason": reason}
	}

	tests := []struct {
		name string
		obj  *unstructured.Unstructured
		want bool
	}{
		{
			name: "deployment whose rollout exceeded its progress deadline has failed",
			obj: deploymentWithConditions(
				condition("Available", "True", "MinimumReplicasAvailable"),
				condition("Progressing", "False", "ProgressDeadlineExceeded"),
			),
			want: true,
		},
		{
			name: "deployment that is still progressing has not failed",
			obj:  deploymentWithConditions(condition("Progressing", "True", "ReplicaSetUpdated")),
			want: false,
		},
		{
			name: "deployment that lost availability but is progressing has not failed",
			obj: deploymentWithConditions(
				condition("Available", "False", "MinimumReplicasUnavailable"),
				condition("Progressing", "True", "NewReplicaSetAvailable"),
			),
			want: false,
		},
		{
			name: "deployment without conditions has not failed",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{"apiVersion": "apps/v1", "kind": "Deployment"},
			},
			want: false,
		},
		{
			name: "non-deployment kinds never report a rollout failure",
			obj: &unstructured.Unstructured{
				Object: map[string]interface{}{
					"apiVersion": "apps/v1",
					"kind":       "StatefulSet",
					"status": map[string]interface{}{"conditions": []interface{}{
						condition("Progressing", "False", "ProgressDeadlineExceeded"),
					}},
				},
			},
			want: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := checker.HasRolloutFailed(tt.obj); got != tt.want {
				t.Errorf("HasRolloutFailed() = %v, want %v", got, tt.want)
			}
		})
	}
}
