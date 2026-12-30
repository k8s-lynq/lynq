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

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/tools/record"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/k8s-lynq/lynq/internal/status"
	"github.com/k8s-lynq/lynq/internal/template"
)

// TestBuildTemplateVariablesFromAnnotations tests variable extraction from LynqNode annotations
func TestBuildTemplateVariablesFromAnnotations(t *testing.T) {
	tests := []struct {
		name         string
		node         *lynqv1.LynqNode
		wantUID      string
		wantHost     string
		wantActivate string
		wantExtra    map[string]string
		wantErr      bool
	}{
		{
			name: "all annotations present",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Annotations: map[string]string{
						"lynq.sh/hostOrUrl": "https://example.com",
						"lynq.sh/activate":  "true",
						"lynq.sh/extra":     `{"region":"us-west-2","plan":"premium"}`,
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "node-123",
				},
			},
			wantUID:      "node-123",
			wantHost:     "https://example.com",
			wantActivate: "true",
			wantExtra: map[string]string{
				"region": "us-west-2",
				"plan":   "premium",
			},
			wantErr: false,
		},
		{
			name: "missing hostOrUrl defaults to UID",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Annotations: map[string]string{
						"lynq.sh/activate": "1",
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "node-456",
				},
			},
			wantUID:      "node-456",
			wantHost:     "node-456",
			wantActivate: "1",
			wantExtra:    map[string]string{},
			wantErr:      false,
		},
		{
			name: "missing activate defaults to true",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Annotations: map[string]string{
						"lynq.sh/hostOrUrl": "https://tenant.example.com",
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "node-789",
				},
			},
			wantUID:      "node-789",
			wantHost:     "https://tenant.example.com",
			wantActivate: "true",
			wantExtra:    map[string]string{},
			wantErr:      false,
		},
		{
			name: "invalid extra JSON",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Annotations: map[string]string{
						"lynq.sh/extra": `{invalid json}`,
					},
				},
				Spec: lynqv1.LynqNodeSpec{
					UID: "node-error",
				},
			},
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &LynqNodeReconciler{StatusManager: status.NewManager(nil, status.WithSyncMode())}
			vars, err := r.buildTemplateVariablesFromAnnotations(tt.node)

			if tt.wantErr {
				assert.Error(t, err)
				return
			}

			require.NoError(t, err)
			assert.Equal(t, tt.wantUID, vars["uid"])
			assert.Equal(t, tt.wantHost, vars["hostOrUrl"])
			assert.Equal(t, tt.wantActivate, vars["activate"])
			for k, v := range tt.wantExtra {
				assert.Equal(t, v, vars[k])
			}
		})
	}
}

// TestParseResourceKey tests resource key parsing
func TestParseResourceKey(t *testing.T) {
	tests := []struct {
		name           string
		key            string
		wantAPIVersion string
		wantKind       string
		wantNamespace  string
		wantName       string
		wantID         string
		wantErr        bool
	}{
		{
			name:           "versioned deployment key",
			key:            "apps/v1|Deployment/default/test-deployment@app-deploy",
			wantAPIVersion: "apps/v1",
			wantKind:       "Deployment",
			wantNamespace:  "default",
			wantName:       "test-deployment",
			wantID:         "app-deploy",
			wantErr:        false,
		},
		{
			name:          "valid namespace key (empty namespace)",
			key:           "Namespace//my-namespace@ns-1",
			wantKind:      "Namespace",
			wantNamespace: "",
			wantName:      "my-namespace",
			wantID:        "ns-1",
			wantErr:       false,
		},
		{
			name:    "invalid key format (no @)",
			key:     "Deployment/default/test-deployment",
			wantErr: true,
		},
		{
			name:    "invalid key format (no /)",
			key:     "Deployment-default-test-deployment@id",
			wantErr: true,
		},
		{
			name:    "empty key",
			key:     "",
			wantErr: true,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			key, err := parseResourceKey(tt.key)

			if tt.wantErr {
				assert.Error(t, err)
				return
			}

			require.NoError(t, err)
			assert.Equal(t, appliedResourceKey{tt.wantAPIVersion, tt.wantKind, tt.wantNamespace, tt.wantName, tt.wantID}, key)
			assert.Equal(t, tt.key, key.String())
		})
	}
}

// TestCollectResourcesFromLynqNode tests collection of all resource types from LynqNode spec
func TestCollectResourcesFromLynqNode(t *testing.T) {
	tests := []struct {
		name      string
		node      *lynqv1.LynqNode
		wantCount int
	}{
		{
			name: "node with multiple resource types",
			node: &lynqv1.LynqNode{
				Spec: lynqv1.LynqNodeSpec{
					ServiceAccounts: []lynqv1.TResource{
						{ID: "sa-1", Spec: unstructured.Unstructured{}},
					},
					Deployments: []lynqv1.TResource{
						{ID: "deploy-1", Spec: unstructured.Unstructured{}},
						{ID: "deploy-2", Spec: unstructured.Unstructured{}},
					},
					Services: []lynqv1.TResource{
						{ID: "svc-1", Spec: unstructured.Unstructured{}},
					},
					ConfigMaps: []lynqv1.TResource{
						{ID: "cm-1", Spec: unstructured.Unstructured{}},
					},
					Jobs: []lynqv1.TResource{
						{ID: "job-1", Spec: unstructured.Unstructured{}},
					},
				},
			},
			wantCount: 6,
		},
		{
			name: "node with no resources",
			node: &lynqv1.LynqNode{
				Spec: lynqv1.LynqNodeSpec{},
			},
			wantCount: 0,
		},
		{
			name: "node with all resource types",
			node: &lynqv1.LynqNode{
				Spec: lynqv1.LynqNodeSpec{
					ServiceAccounts:        []lynqv1.TResource{{ID: "sa"}},
					Deployments:            []lynqv1.TResource{{ID: "deploy"}},
					StatefulSets:           []lynqv1.TResource{{ID: "sts"}},
					Services:               []lynqv1.TResource{{ID: "svc"}},
					Ingresses:              []lynqv1.TResource{{ID: "ing"}},
					ConfigMaps:             []lynqv1.TResource{{ID: "cm"}},
					Secrets:                []lynqv1.TResource{{ID: "secret"}},
					PersistentVolumeClaims: []lynqv1.TResource{{ID: "pvc"}},
					Jobs:                   []lynqv1.TResource{{ID: "job"}},
					CronJobs:               []lynqv1.TResource{{ID: "cron"}},
					Manifests:              []lynqv1.TResource{{ID: "manifest"}},
				},
			},
			wantCount: 11,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &LynqNodeReconciler{StatusManager: status.NewManager(nil, status.WithSyncMode())}
			resources := r.collectResourcesFromLynqNode(tt.node)
			assert.Len(t, resources, tt.wantCount)
		})
	}
}

func TestResourceEventSummary(t *testing.T) {
	tests := []struct {
		name        string
		spec        lynqv1.LynqNodeSpec
		wantTotal   int
		wantDetails []string
	}{
		{
			name:        "empty spec",
			wantDetails: []string{"no resources"},
		},
		{
			name: "counts all resource groups in reconciliation order",
			spec: lynqv1.LynqNodeSpec{
				ServiceAccounts:          []lynqv1.TResource{{}},
				Deployments:              []lynqv1.TResource{{}, {}},
				StatefulSets:             []lynqv1.TResource{{}},
				DaemonSets:               []lynqv1.TResource{{}},
				Services:                 []lynqv1.TResource{{}},
				Ingresses:                []lynqv1.TResource{{}},
				ConfigMaps:               []lynqv1.TResource{{}},
				Secrets:                  []lynqv1.TResource{{}},
				PersistentVolumeClaims:   []lynqv1.TResource{{}},
				Jobs:                     []lynqv1.TResource{{}},
				CronJobs:                 []lynqv1.TResource{{}},
				PodDisruptionBudgets:     []lynqv1.TResource{{}},
				NetworkPolicies:          []lynqv1.TResource{{}},
				HorizontalPodAutoscalers: []lynqv1.TResource{{}},
				Namespaces:               []lynqv1.TResource{{}},
				Manifests:                []lynqv1.TResource{{}},
			},
			wantTotal: 17,
			wantDetails: []string{
				"1 ServiceAccount(s)", "2 Deployment(s)", "1 StatefulSet(s)", "1 DaemonSet(s)",
				"1 Service(s)", "1 Ingress(es)", "1 ConfigMap(s)", "1 Secret(s)", "1 PVC(s)",
				"1 Job(s)", "1 CronJob(s)", "1 PodDisruptionBudget(s)", "1 NetworkPolicy(ies)",
				"1 HorizontalPodAutoscaler(s)", "1 Namespace(s)", "1 Manifest(s)",
			},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			total, details := resourceEventSummary(&tt.spec)
			assert.Equal(t, tt.wantTotal, total)
			assert.Equal(t, tt.wantDetails, details)
		})
	}
}

func TestGetAPIVersionForKind(t *testing.T) {
	tests := []struct {
		kind string
		want string
	}{
		{kind: "Namespace", want: "v1"},
		{kind: "ServiceAccount", want: "v1"},
		{kind: "Service", want: "v1"},
		{kind: "ConfigMap", want: "v1"},
		{kind: "Secret", want: "v1"},
		{kind: "PersistentVolumeClaim", want: "v1"},
		{kind: "Deployment", want: "apps/v1"},
		{kind: "StatefulSet", want: "apps/v1"},
		{kind: "DaemonSet", want: "apps/v1"},
		{kind: "Job", want: "batch/v1"},
		{kind: "CronJob", want: "batch/v1"},
		{kind: "Ingress", want: "networking.k8s.io/v1"},
		{kind: "NetworkPolicy", want: "networking.k8s.io/v1"},
		{kind: "HorizontalPodAutoscaler", want: "autoscaling/v2"},
		{kind: "PodDisruptionBudget", want: "policy/v1"},
		{kind: "UnknownKind", want: "v1"}, // Default
	}

	r := &LynqNodeReconciler{StatusManager: status.NewManager(nil, status.WithSyncMode())}
	for _, tt := range tests {
		t.Run(tt.kind, func(t *testing.T) {
			got := r.getAPIVersionForKind(tt.kind)
			assert.Equal(t, tt.want, got)
		})
	}
}

// TestFindOrphanedResources tests orphan detection logic
func TestFindOrphanedResources(t *testing.T) {
	tests := []struct {
		name         string
		previousKeys []string
		currentKeys  map[string]bool
		want         []string
	}{
		{
			name: "some resources removed",
			previousKeys: []string{
				"Deployment/default/app1@d1",
				"Service/default/svc1@s1",
				"ConfigMap/default/cm1@cm1",
			},
			currentKeys: map[string]bool{
				"Deployment/default/app1@d1": true,
				"Service/default/svc1@s1":    true,
			},
			want: []string{"ConfigMap/default/cm1@cm1"},
		},
		{
			name: "no resources removed",
			previousKeys: []string{
				"Deployment/default/app1@d1",
				"Service/default/svc1@s1",
			},
			currentKeys: map[string]bool{
				"Deployment/default/app1@d1": true,
				"Service/default/svc1@s1":    true,
			},
			want: []string{},
		},
		{
			name: "same PVC after renaming its ID",
			previousKeys: []string{
				"PersistentVolumeClaim/default/db@db-pvc",
				"PersistentVolumeClaim/other/db@db-pvc",
			},
			currentKeys: map[string]bool{"PersistentVolumeClaim/default/db@data": true},
			want:        []string{"PersistentVolumeClaim/other/db@db-pvc"},
		},
		{
			name: "legacy manifest and version changes preserve objects in the same group",
			previousKeys: []string{
				"Certificate/default/tls@old-id",
				"cert-manager.io/v1beta1|Certificate/default/tls@tls",
				"example.io/v1|Certificate/default/tls@other",
			},
			currentKeys: map[string]bool{"cert-manager.io/v1|Certificate/default/tls@tls": true},
			want:        []string{"example.io/v1|Certificate/default/tls@other"},
		},
		{
			name:         "a key without a version is the built-in kind, not another group's",
			previousKeys: []string{"v1|Service/default/web@web", "serving.knative.dev/v1|Service/default/web@web"},
			currentKeys:  map[string]bool{"Service/default/web@web": true},
			want:         []string{"serving.knative.dev/v1|Service/default/web@web"},
		},
		{
			name:         "empty legacy name never targets an object",
			previousKeys: []string{"Deployment/default/@removed"},
			want:         []string{},
		},
		{
			name:         "all resources removed",
			previousKeys: []string{"Deployment/default/app1@d1", "Service/default/svc1@s1"},
			currentKeys:  map[string]bool{},
			want:         []string{"Deployment/default/app1@d1", "Service/default/svc1@s1"},
		},
		{
			name:         "no previous resources",
			previousKeys: []string{},
			currentKeys: map[string]bool{
				"Deployment/default/app1@d1": true,
			},
			want: []string{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := &LynqNodeReconciler{StatusManager: status.NewManager(nil, status.WithSyncMode())}
			orphans := r.findOrphanedResources(tt.previousKeys, tt.currentKeys)
			assert.ElementsMatch(t, tt.want, orphans)
		})
	}
}

// TestRenderUnstructured tests template rendering (simple cases without template engine)
func TestRenderUnstructured_NoTemplates(t *testing.T) {
	tests := []struct {
		name string
		data map[string]interface{}
		want map[string]interface{}
	}{
		{
			name: "simple string values",
			data: map[string]interface{}{
				"key1": "value1",
				"key2": "value2",
			},
			want: map[string]interface{}{
				"key1": "value1",
				"key2": "value2",
			},
		},
		{
			name: "nested maps",
			data: map[string]interface{}{
				"metadata": map[string]interface{}{
					"name":      "test",
					"namespace": "default",
				},
			},
			want: map[string]interface{}{
				"metadata": map[string]interface{}{
					"name":      "test",
					"namespace": "default",
				},
			},
		},
		{
			name: "arrays",
			data: map[string]interface{}{
				"items": []interface{}{"item1", "item2"},
			},
			want: map[string]interface{}{
				"items": []interface{}{"item1", "item2"},
			},
		},
	}

	engine := template.NewEngine()
	vars := template.BuildVariables("test-uid", "https://example.com", "true", map[string]string{})

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := render.Unstructured(tt.data, engine, vars, "Deployment", nil)
			require.NoError(t, err)
			assert.Equal(t, tt.want, got)
		})
	}
}

// TestRenderUnstructured_TypedFunctions tests type conversion using int, float, bool template functions
func TestRenderUnstructured_TypedFunctions(t *testing.T) {
	engine := template.NewEngine()

	tests := []struct {
		name         string
		data         map[string]interface{}
		vars         template.Variables
		resourceKind string
		wantType     string // expected type of the result field
		wantValue    interface{}
		checkField   string
	}{
		{
			name: "int function converts string to integer",
			data: map[string]interface{}{
				"replicas": "{{ .replicas | int }}",
			},
			vars:         template.Variables{"replicas": "3"},
			checkField:   "replicas",
			wantType:     "int64",
			wantValue:    int64(3),
			resourceKind: "Deployment",
		},
		{
			name: "int function in nested structure",
			data: map[string]interface{}{
				"spec": map[string]interface{}{
					"replicas": "{{ .replicas | int }}",
				},
			},
			vars:         template.Variables{"replicas": "5"},
			checkField:   "spec.replicas",
			wantType:     "int64",
			wantValue:    int64(5),
			resourceKind: "Deployment",
		},
		{
			name: "int function in array",
			data: map[string]interface{}{
				"ports": []interface{}{"{{ .port | int }}"},
			},
			vars:         template.Variables{"port": "8080"},
			checkField:   "ports[0]",
			wantType:     "int64",
			wantValue:    int64(8080),
			resourceKind: "Deployment",
		},
		{
			name: "float function converts string to float64",
			data: map[string]interface{}{
				"cpuLimit": "{{ .cpu | float }}",
			},
			vars:         template.Variables{"cpu": "1.5"},
			checkField:   "cpuLimit",
			wantType:     "float64",
			wantValue:    1.5,
			resourceKind: "Deployment",
		},
		{
			name: "bool function converts string to boolean",
			data: map[string]interface{}{
				"enabled": "{{ .flag | bool }}",
			},
			vars:         template.Variables{"flag": "true"},
			checkField:   "enabled",
			wantType:     "bool",
			wantValue:    true,
			resourceKind: "Deployment",
		},
		{
			name: "bool function handles database style '1'",
			data: map[string]interface{}{
				"active": "{{ .isActive | bool }}",
			},
			vars:       template.Variables{"isActive": "1"},
			checkField: "active",
			wantType:   "bool",
			wantValue:  true,
		},
		{
			name: "regular string remains string",
			data: map[string]interface{}{
				"name": "{{ .name }}",
			},
			vars:         template.Variables{"name": "my-service"},
			checkField:   "name",
			wantType:     "string",
			wantValue:    "my-service",
			resourceKind: "Deployment",
		},
		{
			name: "configmap data keeps strings",
			data: map[string]interface{}{
				"data": map[string]interface{}{
					"boolKey": "{{ .flag | bool }}",
					"intKey":  "{{ .count | int }}",
				},
			},
			vars: template.Variables{
				"flag":  "1",
				"count": "42",
			},
			resourceKind: "ConfigMap",
			checkField:   "data",
			wantType:     "map",
			wantValue:    map[string]interface{}{"boolKey": "true", "intKey": "42"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := render.Unstructured(tt.data, engine, tt.vars, tt.resourceKind, nil)
			require.NoError(t, err)

			// Extract value based on checkField path
			var value interface{}
			switch tt.checkField {
			case "replicas", "cpuLimit", "enabled", "active", "name", "data":
				value = got[tt.checkField]
			case "spec.replicas":
				spec := got["spec"].(map[string]interface{})
				value = spec["replicas"]
			case "ports[0]":
				ports := got["ports"].([]interface{})
				value = ports[0]
			}

			// Check type
			switch tt.wantType {
			case "int64":
				_, ok := value.(int64)
				assert.True(t, ok, "expected int64, got %T", value)
			case "float64":
				_, ok := value.(float64)
				assert.True(t, ok, "expected float64, got %T", value)
			case "bool":
				_, ok := value.(bool)
				assert.True(t, ok, "expected bool, got %T", value)
			case "string":
				_, ok := value.(string)
				assert.True(t, ok, "expected string, got %T", value)
			}

			// Check value
			assert.Equal(t, tt.wantValue, value)
		})
	}
}

// TestCheckOnceCreated tests "created-once" annotation check
func TestCheckOnceCreated(t *testing.T) {
	tests := []struct {
		name              string
		existingResource  bool
		hasAnnotation     bool
		wantExists        bool
		wantHasAnnotation bool
	}{
		{
			name:              "resource exists with annotation",
			existingResource:  true,
			hasAnnotation:     true,
			wantExists:        true,
			wantHasAnnotation: true,
		},
		{
			name:              "resource exists without annotation",
			existingResource:  true,
			hasAnnotation:     false,
			wantExists:        true,
			wantHasAnnotation: false,
		},
		{
			name:              "resource does not exist",
			existingResource:  false,
			hasAnnotation:     false,
			wantExists:        false,
			wantHasAnnotation: false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			clientBuilder := fake.NewClientBuilder().WithScheme(scheme)

			obj := &unstructured.Unstructured{}
			obj.SetKind("ConfigMap")
			obj.SetAPIVersion("v1")
			obj.SetName("test-cm")
			obj.SetNamespace("default")

			if tt.existingResource {
				existing := obj.DeepCopy()
				if tt.hasAnnotation {
					existing.SetAnnotations(map[string]string{
						AnnotationCreatedOnce: AnnotationValueTrue,
					})
				}
				clientBuilder.WithObjects(existing)
			}

			r := &LynqNodeReconciler{
				Client: clientBuilder.Build(),
				Scheme: scheme,
			}

			ctx := context.Background()
			current, hasAnnotation, err := r.checkOnceCreated(ctx, obj)

			require.NoError(t, err)
			assert.Equal(t, tt.wantExists, current != nil)
			assert.Equal(t, tt.wantHasAnnotation, hasAnnotation)
		})
	}
}

func TestTemplateAppliedEvents(t *testing.T) {
	node := func(labels map[string]string) *lynqv1.LynqNode {
		return &lynqv1.LynqNode{
			ObjectMeta: metav1.ObjectMeta{
				Name:        "node1-web",
				Namespace:   "default",
				Annotations: map[string]string{"lynq.sh/template-generation": "5"},
				Labels:      labels,
			},
			Spec: lynqv1.LynqNodeSpec{
				UID:         "node1",
				TemplateRef: "web-app",
				ConfigMaps:  []lynqv1.TResource{{ID: "cm1"}, {ID: "cm2"}},
				Deployments: []lynqv1.TResource{{ID: "deploy1"}},
			},
		}
	}
	hub := map[string]string{"lynq.sh/hub": "test-registry"}

	// A partial success with conflicts is in TestTemplateAppliedEventReportsConflicts.
	tests := []struct {
		name string
		emit func(*LynqNodeReconciler)
		want []string
	}{
		{
			name: "applying",
			emit: func(r *LynqNodeReconciler) { r.emitTemplateAppliedEvent(context.Background(), node(hub)) },
			want: []string{
				"Normal TemplateResourcesApplying", "LynqForm 'web-app' (generation: 5)",
				"Reconciling 3 total resources: 1 Deployment(s), 2 ConfigMap(s).", "Hub: test-registry,",
			},
		},
		{
			name: "applying without a hub label",
			emit: func(r *LynqNodeReconciler) { r.emitTemplateAppliedEvent(context.Background(), node(nil)) },
			want: []string{"Normal TemplateResourcesApplying", "Hub: unknown,"},
		},
		{
			name: "all resources applied",
			emit: func(r *LynqNodeReconciler) {
				r.emitTemplateAppliedCompleteEvent(context.Background(), node(hub), 3, 3, 0, 0, 2)
			},
			want: []string{
				"Normal TemplateAppliedSuccess", "LynqForm 'web-app' (generation: 5)",
				"All 3 resources reconciled successfully (2 changed, 3 ready).", "Hub: test-registry,",
			},
		},
		{
			name: "a resource failed",
			emit: func(r *LynqNodeReconciler) {
				r.emitTemplateAppliedCompleteEvent(context.Background(), node(hub), 5, 3, 2, 0, 1)
			},
			want: []string{
				"Warning TemplateAppliedPartial",
				"Changed: 1, Ready: 3, Failed: 2, Conflicted: 0 out of 5 total resources.",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			recorder := record.NewFakeRecorder(1)
			tt.emit(&LynqNodeReconciler{Recorder: recorder})
			event := <-recorder.Events
			for _, want := range tt.want {
				assert.Contains(t, event, want)
			}
		})
	}
}

// TestUpdateProgressingCondition tests the updateProgressingCondition function
func TestUpdateProgressingCondition(t *testing.T) {
	tests := []struct {
		name              string
		node              *lynqv1.LynqNode
		progressing       bool
		reason            string
		message           string
		wantConditionType string
		wantStatus        metav1.ConditionStatus
	}{
		{
			name: "set progressing to true",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "node1-web",
					Namespace: "default",
				},
				Spec: lynqv1.LynqNodeSpec{
					UID:         "node1",
					TemplateRef: "web-app",
				},
			},
			progressing:       true,
			reason:            "Reconciling",
			message:           "Reconciling changed resources",
			wantConditionType: "Progressing",
			wantStatus:        metav1.ConditionTrue,
		},
		{
			name: "set progressing to false",
			node: &lynqv1.LynqNode{
				ObjectMeta: metav1.ObjectMeta{
					Name:      "node2-api",
					Namespace: "default",
				},
				Spec: lynqv1.LynqNodeSpec{
					UID:         "node2",
					TemplateRef: "api",
				},
			},
			progressing:       false,
			reason:            "ReconcileComplete",
			message:           "Reconciliation completed",
			wantConditionType: "Progressing",
			wantStatus:        metav1.ConditionFalse,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			scheme := runtime.NewScheme()
			require.NoError(t, lynqv1.AddToScheme(scheme))

			fakeClient := fake.NewClientBuilder().
				WithScheme(scheme).
				WithObjects(tt.node).
				WithStatusSubresource(tt.node).
				Build()

			r := &LynqNodeReconciler{
				Client:        fakeClient,
				Scheme:        scheme,
				StatusManager: status.NewManager(fakeClient, status.WithSyncMode()),
			}

			ctx := context.Background()
			r.StatusManager.PublishProgressingCondition(tt.node, tt.progressing, tt.reason, tt.message)

			// Verify condition was set
			updated := &lynqv1.LynqNode{}
			err := fakeClient.Get(ctx, client.ObjectKeyFromObject(tt.node), updated)
			require.NoError(t, err)

			// Find the Progressing condition
			var progressingCondition *metav1.Condition
			for i := range updated.Status.Conditions {
				if updated.Status.Conditions[i].Type == tt.wantConditionType {
					progressingCondition = &updated.Status.Conditions[i]
					break
				}
			}

			require.NotNil(t, progressingCondition, "Progressing condition should be set")
			assert.Equal(t, tt.wantStatus, progressingCondition.Status)
			assert.Equal(t, tt.reason, progressingCondition.Reason)
			assert.Equal(t, tt.message, progressingCondition.Message)
		})
	}
}

func TestBuildAppliedResourceKeys(t *testing.T) {
	web := scenarioDeployment("web", "", false, 0)
	web.Spec.SetName("{{ .uid }}-web")
	worker := scenarioDeployment("worker", "", false, 0)
	worker.Spec.SetName("worker")
	named := scenarioDeployment("api", "", false, 0)
	named.NameTemplate = "acme-api"
	certificate := lynqv1.TResource{ID: "tls", NameTemplate: "acme-tls", TargetNamespace: "tls-ns"}
	certificate.Spec.SetAPIVersion("cert-manager.io/v1")
	certificate.Spec.SetKind("Certificate")
	r := &LynqNodeReconciler{}
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{Name: "acme", Namespace: "default"},
		Spec:       lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{web, worker, named}, Manifests: []lynqv1.TResource{certificate}},
	}
	// After a rollback, Lynq 1.2.1 deletes the object of a key that it would not write itself. It writes
	// kind/namespace/nameTemplate@id, so any other key needs the prefix, which hides the kind from it.
	assert.Equal(t, map[string]bool{
		"Deployment/default/acme-api@api":                    true,
		"apps/v1|Deployment/default/acme-web@web":            true,
		"apps/v1|Deployment/default/worker@worker":           true,
		"cert-manager.io/v1|Certificate/tls-ns/acme-tls@tls": true,
	}, r.buildAppliedResourceKeys(context.Background(), node, template.Variables{"uid": "acme"}, nil))
}

func TestAppliedResourceKeyUsesTheSameRenderAsApply(t *testing.T) {
	ctx := context.Background()
	resource := scenarioDeployment("web", "", false, 0)
	resource.Spec.SetName("{{ call .nextName }}")
	node := &lynqv1.LynqNode{Spec: lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{resource}}}
	calls := 0
	vars := template.Variables{"nextName": func() string {
		calls++
		if calls == 1 {
			return "first"
		}
		return "second"
	}}
	r := &LynqNodeReconciler{}

	keys := r.buildAppliedResourceKeys(ctx, node, vars, nil)
	obj, err := r.renderResourceCached(ctx, r.getTemplateEngine(), resource, vars, node)
	require.NoError(t, err)
	assert.Equal(t, 1, calls)
	assert.Equal(t, "first", obj.GetName())
	assert.Contains(t, keys, "apps/v1|Deployment//first@web")
}

// Applying the same objects after upgrade rewrites status without deleting them.
func TestOrphanCleanupUpgradesLegacyKeysAndDeletesRemovedDeployments(t *testing.T) {
	ctx := context.Background()
	web := scenarioDeployment("web", "", false, 0)
	web.Spec.SetName("web")
	worker := scenarioDeployment("worker", "", false, 0)
	worker.Spec.SetName("worker")
	s := newNodeSpecScenario(t, lynqv1.LynqNodeSpec{Deployments: []lynqv1.TResource{web, worker}})
	s.reconcile()

	node := s.node()
	node.Status.AppliedResources = []string{"Deployment/default/web@web", "Deployment/default/@worker"}
	require.NoError(t, s.client.Status().Update(ctx, node))

	upgraded := s.reconcile()
	require.NotNil(t, s.deployment("web"))
	require.NotNil(t, s.deployment("worker"))
	assert.Empty(t, eventsWithReason(s.drainEvents(), "OrphanedResourceDeleted"))
	assert.Equal(t, []string{"apps/v1|Deployment/default/web@web", "apps/v1|Deployment/default/worker@worker"}, upgraded.Status.AppliedResources)

	s.updateSpec(func(spec *lynqv1.LynqNodeSpec) { spec.Deployments = spec.Deployments[:1] })
	assert.Equal(t, []string{"apps/v1|Deployment/default/web@web"}, s.reconcile().Status.AppliedResources)
	assert.NotNil(t, s.deployment("web"))
	assert.Nil(t, s.deployment("worker"))

	s.updateSpec(func(spec *lynqv1.LynqNodeSpec) { spec.Deployments = nil })
	assert.Empty(t, s.reconcile().Status.AppliedResources)
	assert.Nil(t, s.deployment("web"))
	assert.Empty(t, eventsWithReason(s.drainEvents(), "OrphanCleanupFailed"))
}
