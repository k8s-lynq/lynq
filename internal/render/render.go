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

// Package render turns a LynqForm and a datasource row into the Kubernetes objects Lynq applies.
//
// It is the single implementation of rendering: the LynqHub controller resolves each resource's
// metadata templates when it writes a LynqNode (ResolveForm), and the LynqNode controller renders
// each resource's spec when it applies it (Object). The package has no API-server dependency, so
// the same code also runs in the `lynq render` CLI and, compiled to WebAssembly, in the website
// playground. Keep it that way: importing a client, the apply engine or the datasource adapters
// here would pull them into the WebAssembly build.
package render

import (
	"fmt"
	"maps"
	"strings"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

// AnnotationDeletionPolicy records a resource's DeletionPolicy on the object, so orphan cleanup
// can honor it after the resource leaves the template. It must equal apply.AnnotationDeletionPolicy
// (guarded by a test in this package).
const AnnotationDeletionPolicy = "lynq.sh/deletion-policy"

const (
	kindConfigMap = "ConfigMap"
	kindSecret    = "Secret"
	kindNamespace = "Namespace"
)

// IsActive reports whether a row's activate value counts as active.
func IsActive(value string) bool {
	switch value {
	case "1", "true", "TRUE", "True", "yes", "YES", "Yes":
		return true
	default:
		return false
	}
}

// NodeName is the LynqNode name for a row and a LynqForm: {uid}-{form}.
func NodeName(uid, formName string) string {
	return fmt.Sprintf("%s-%s", uid, formName)
}

// defaultActivate is the activate value NodeVariables uses when the LynqNode stores none.
const defaultActivate = "true"

// HubVariables are the variables the LynqHub controller renders metadata templates with.
func HubVariables(uid, hostOrURL, activate string, extra map[string]string, hubID, formName string) template.Variables {
	vars := template.BuildVariables(uid, hostOrURL, activate, extra)
	vars["hubId"] = hubID
	vars["templateRef"] = formName
	return vars
}

// NodeVariables are the variables the LynqNode controller renders specs with, rebuilt from what
// the hub stored on the LynqNode. An empty hostOrURL falls back to the uid and an empty activate
// to "true"; empty hubID or formName are left out.
func NodeVariables(uid, hostOrURL, activate string, extra map[string]string, hubID, formName string) template.Variables {
	if hostOrURL == "" {
		hostOrURL = uid
	}
	if activate == "" {
		activate = defaultActivate
	}
	vars := template.BuildVariables(uid, hostOrURL, activate, extra)
	if hubID != "" {
		vars["hubId"] = hubID
	}
	if formName != "" {
		vars["templateRef"] = formName
	}
	return vars
}

// TargetNamespace renders a resource's targetNamespace template. ok is false when there is nothing
// to render, the render fails, or it renders empty (empty would mean the LynqNode's own namespace,
// a place the template never named); the caller then keeps the template.
//
// The namespace gets NodeVariables' defaults and the name does not: each keeps the variables it has
// always been rendered with (the name by the hub, the namespace by Object at apply time), so no
// existing object changes name or namespace.
func TargetNamespace(engine *template.Engine, tmpl string, vars template.Variables) (string, bool) {
	if tmpl == "" {
		return "", false
	}
	namespace, err := engine.Render(tmpl, withNodeDefaults(vars))
	if err != nil || namespace == "" {
		return "", false
	}
	return namespace, true
}

// withNodeDefaults returns vars with the defaults NodeVariables applies: hostOrUrl and host fall
// back to the uid when the row has no hostOrUrl, activate to "true" when empty. As in
// NodeVariables, extra values win: a key an extra mapping already set is kept.
func withNodeDefaults(vars template.Variables) template.Variables {
	out := make(template.Variables, len(vars)+2)
	for k, v := range vars {
		out[k] = v
	}
	uid, _ := out["uid"].(string)
	fallback := template.BuildVariables(uid, uid, "", nil)
	for _, key := range []string{"hostOrUrl", "host"} {
		if _, set := out[key]; !set {
			out[key] = fallback[key]
		}
	}
	if s, _ := out["activate"].(string); s == "" {
		out["activate"] = defaultActivate
	}
	return out
}

// ResolveForm renders the metadata templates (name, target namespace, labels, annotations) of
// every resource in a LynqForm. Specs are left as templates: Object renders them at apply time.
func ResolveForm(engine *template.Engine, form *lynqv1.LynqForm, vars template.Variables) (*lynqv1.LynqNodeSpec, error) {
	spec := &lynqv1.LynqNodeSpec{}
	type list struct {
		name string
		in   []lynqv1.TResource
		out  *[]lynqv1.TResource
	}
	var lists []list
	add := func(name string, in []lynqv1.TResource, out *[]lynqv1.TResource) {
		lists = append(lists, list{name, in, out})
	}
	add("serviceAccounts", form.Spec.ServiceAccounts, &spec.ServiceAccounts)
	add("deployments", form.Spec.Deployments, &spec.Deployments)
	add("statefulSets", form.Spec.StatefulSets, &spec.StatefulSets)
	add("daemonSets", form.Spec.DaemonSets, &spec.DaemonSets)
	add("services", form.Spec.Services, &spec.Services)
	add("ingresses", form.Spec.Ingresses, &spec.Ingresses)
	add("configMaps", form.Spec.ConfigMaps, &spec.ConfigMaps)
	add("secrets", form.Spec.Secrets, &spec.Secrets)
	add("persistentVolumeClaims", form.Spec.PersistentVolumeClaims, &spec.PersistentVolumeClaims)
	add("jobs", form.Spec.Jobs, &spec.Jobs)
	add("cronJobs", form.Spec.CronJobs, &spec.CronJobs)
	add("podDisruptionBudgets", form.Spec.PodDisruptionBudgets, &spec.PodDisruptionBudgets)
	add("networkPolicies", form.Spec.NetworkPolicies, &spec.NetworkPolicies)
	add("horizontalPodAutoscalers", form.Spec.HorizontalPodAutoscalers, &spec.HorizontalPodAutoscalers)
	add("namespaces", form.Spec.Namespaces, &spec.Namespaces)
	add("manifests", form.Spec.Manifests, &spec.Manifests)

	var restartedAt string
	if form.Spec.Rollout != nil {
		restartedAt = form.Spec.Rollout.RestartedAt
	}

	for _, l := range lists {
		rendered, err := resolveList(engine, l.in, vars)
		if err != nil {
			return nil, fmt.Errorf("failed to render %s: %w", l.name, err)
		}
		if restartedAt != "" {
			for i := range rendered {
				stampRestart(&rendered[i], restartedAt)
			}
		}
		*l.out = rendered
	}
	// Hook specs stay templates, like resource specs: HookJob renders them when they run.
	if form.Spec.Hooks != nil {
		spec.Hooks = form.Spec.Hooks.DeepCopy()
	}
	return spec, nil
}

// restartableKinds are the apps/v1 workloads whose pods rollout.restartedAt restarts: the kinds
// `kubectl rollout restart` supports.
var restartableKinds = map[string]bool{
	"Deployment":  true,
	"StatefulSet": true,
	"DaemonSet":   true,
}

// stampRestart writes rollout.restartedAt into a workload's pod template annotations, wherever
// the workload is declared (its typed list or manifests). The resource's spec is shared with the
// LynqForm, so it is copied before it is changed. Other kinds are left alone.
func stampRestart(resource *lynqv1.TResource, restartedAt string) {
	if !restartableKinds[resource.Spec.GetKind()] || resource.Spec.GroupVersionKind().Group != "apps" {
		return
	}
	spec := resource.Spec.DeepCopy()
	path := []string{"spec", "template", "metadata", "annotations"}
	annotations, _, err := unstructured.NestedStringMap(spec.Object, path...)
	if err != nil {
		// Annotations that are not a string map are invalid anyway; the API server rejects them.
		return
	}
	if annotations == nil {
		annotations = map[string]string{}
	}
	annotations[lynqv1.AnnotationRestartedAt] = restartedAt
	if err := unstructured.SetNestedStringMap(spec.Object, annotations, path...); err != nil {
		return
	}
	resource.Spec = *spec
}

func resolveList(engine *template.Engine, resources []lynqv1.TResource, vars template.Variables) ([]lynqv1.TResource, error) {
	if len(resources) == 0 {
		return []lynqv1.TResource{}, nil
	}
	rendered := make([]lynqv1.TResource, len(resources))
	for i, resource := range resources {
		var err error
		rendered[i], err = ResolveResource(engine, resource, vars)
		if err != nil {
			return nil, fmt.Errorf("failed to render resource %s: %w", resource.ID, err)
		}
	}
	return rendered, nil
}

// ResolveResource renders one resource's name, target namespace, labels and annotations templates.
// The LynqNode spec stores the result, and the LynqNode controller reads NameTemplate and
// TargetNamespace from it to find the object it applied, so both must be resolved here.
func ResolveResource(engine *template.Engine, resource lynqv1.TResource, vars template.Variables) (lynqv1.TResource, error) {
	rendered := resource

	if resource.NameTemplate != "" {
		name, err := engine.Render(resource.NameTemplate, vars)
		if err != nil {
			return resource, fmt.Errorf("failed to render name template: %w", err)
		}
		rendered.NameTemplate = name
	}

	// A targetNamespace that does not render is kept as written so only that resource fails.
	if namespace, ok := TargetNamespace(engine, resource.TargetNamespace, vars); ok {
		rendered.TargetNamespace = namespace
	}

	if len(resource.LabelsTemplate) > 0 {
		labels, err := engine.RenderMap(resource.LabelsTemplate, vars)
		if err != nil {
			return resource, fmt.Errorf("failed to render labels template: %w", err)
		}
		rendered.LabelsTemplate = labels
	}

	if len(resource.AnnotationsTemplate) > 0 {
		annotations, err := engine.RenderMap(resource.AnnotationsTemplate, vars)
		if err != nil {
			return resource, fmt.Errorf("failed to render annotations template: %w", err)
		}
		rendered.AnnotationsTemplate = annotations
	}

	// resource.Spec is rendered by Object, when the LynqNode controller applies it.
	return rendered, nil
}

// ResourceList groups resources declared under one LynqNodeSpec field.
type ResourceList struct {
	Kind      string
	Resources []lynqv1.TResource
}

// ResourceLists lists the resource groups in reconciliation order.
func ResourceLists(spec *lynqv1.LynqNodeSpec) []ResourceList {
	return []ResourceList{
		{"ServiceAccount", spec.ServiceAccounts},
		{"Deployment", spec.Deployments},
		{"StatefulSet", spec.StatefulSets},
		{"DaemonSet", spec.DaemonSets},
		{"Service", spec.Services},
		{"Ingress", spec.Ingresses},
		{"ConfigMap", spec.ConfigMaps},
		{"Secret", spec.Secrets},
		{"PersistentVolumeClaim", spec.PersistentVolumeClaims},
		{"Job", spec.Jobs},
		{"CronJob", spec.CronJobs},
		{"PodDisruptionBudget", spec.PodDisruptionBudgets},
		{"NetworkPolicy", spec.NetworkPolicies},
		{"HorizontalPodAutoscaler", spec.HorizontalPodAutoscalers},
		{"Namespace", spec.Namespaces},
		{"Manifest", spec.Manifests},
	}
}

// Resources lists a LynqNode's resources in the order the LynqNode controller collects them.
func Resources(spec *lynqv1.LynqNodeSpec) []lynqv1.TResource {
	var resources []lynqv1.TResource
	for _, list := range ResourceLists(spec) {
		resources = append(resources, list.Resources...)
	}
	return resources
}

// FormResources lists the resources a LynqForm declares, in the order of ResourceLists.
func FormResources(form *lynqv1.LynqForm) []lynqv1.TResource {
	var resources []lynqv1.TResource

	resources = append(resources, form.Spec.ServiceAccounts...)
	resources = append(resources, form.Spec.Deployments...)
	resources = append(resources, form.Spec.StatefulSets...)
	resources = append(resources, form.Spec.DaemonSets...)
	resources = append(resources, form.Spec.Services...)
	resources = append(resources, form.Spec.Ingresses...)
	resources = append(resources, form.Spec.ConfigMaps...)
	resources = append(resources, form.Spec.Secrets...)
	resources = append(resources, form.Spec.PersistentVolumeClaims...)
	resources = append(resources, form.Spec.Jobs...)
	resources = append(resources, form.Spec.CronJobs...)
	resources = append(resources, form.Spec.PodDisruptionBudgets...)
	resources = append(resources, form.Spec.NetworkPolicies...)
	resources = append(resources, form.Spec.HorizontalPodAutoscalers...)
	resources = append(resources, form.Spec.Namespaces...)
	resources = append(resources, form.Spec.Manifests...)

	return resources
}

// Object renders a resource of a LynqNode into the object Lynq applies. The resource's metadata
// templates must already be resolved (ResolveResource); nodeName and nodeNamespace are the
// LynqNode's.
func Object(engine *template.Engine, resource lynqv1.TResource, vars template.Variables, nodeName, nodeNamespace string) (*unstructured.Unstructured, error) {
	obj := resource.Spec.DeepCopy()

	// TargetNamespace if specified, otherwise the LynqNode's namespace.
	targetNamespace := nodeNamespace
	if resource.TargetNamespace != "" {
		targetNamespace = resource.TargetNamespace
	}
	if strings.Contains(targetNamespace, "{{") {
		return nil, fmt.Errorf("invalid targetNamespace %q: namespace cannot contain template delimiters. Check the LynqForm and row values. An older LynqNode with a stale namespace is repaired when its LynqForm update is applied", targetNamespace)
	}

	labels := make(map[string]string, len(resource.LabelsTemplate)+2)
	maps.Copy(labels, resource.LabelsTemplate)

	// Cross-namespace resources and Namespaces cannot have ownerReferences: track them by label.
	isCrossNamespace := targetNamespace != nodeNamespace
	isNamespaceResource := obj.GetKind() == kindNamespace
	if isCrossNamespace || isNamespaceResource {
		labels["lynq.sh/node"] = nodeName
		labels["lynq.sh/node-namespace"] = nodeNamespace
	}

	annotations := make(map[string]string, len(resource.AnnotationsTemplate)+1)
	maps.Copy(annotations, resource.AnnotationsTemplate)

	// Record the DeletionPolicy: an orphaned resource is no longer in the template, so the
	// annotation is the only place left to read it from.
	deletionPolicy := string(resource.DeletionPolicy)
	if deletionPolicy == "" {
		deletionPolicy = string(lynqv1.DeletionPolicyDelete)
	}
	annotations[AnnotationDeletionPolicy] = deletionPolicy

	// Render only the spec fields that survive the metadata overrides.
	if resource.NameTemplate != "" {
		unstructured.RemoveNestedField(obj.Object, "metadata", "name")
	}
	unstructured.RemoveNestedField(obj.Object, "metadata", "namespace")
	if len(labels) > 0 {
		specLabels := obj.GetLabels()
		for key := range labels {
			delete(specLabels, key)
		}
		obj.SetLabels(specLabels)
	}
	specAnnotations := obj.GetAnnotations()
	for key := range annotations {
		delete(specAnnotations, key)
	}
	obj.SetAnnotations(specAnnotations)

	renderedSpec, err := Unstructured(obj.Object, engine, vars, obj.GetKind(), nil)
	if err != nil {
		return nil, fmt.Errorf("failed to render spec: %w", err)
	}
	obj.Object = renderedSpec

	if resource.NameTemplate != "" {
		obj.SetName(resource.NameTemplate)
	}
	obj.SetNamespace(targetNamespace)
	if len(labels) > 0 {
		obj.SetLabels(mergeMetadata(obj.GetLabels(), labels))
	}
	obj.SetAnnotations(mergeMetadata(obj.GetAnnotations(), annotations))

	return obj, nil
}

// Unstructured renders template variables in unstructured data, recursively. A field that fails
// to render (e.g. a missing variable) is an error. Type markers from the int, float and bool
// template functions are turned back into typed values, except in fields that only accept
// strings (KeepString).
func Unstructured(
	data map[string]interface{},
	engine *template.Engine,
	vars template.Variables,
	resourceKind string,
	fieldPath []string,
) (map[string]interface{}, error) {
	result := make(map[string]interface{}, len(data))

	for k, v := range data {
		currentPath := append(fieldPath, k)

		switch val := v.(type) {
		case string:
			rendered, err := engine.Render(val, vars)
			if err != nil {
				return nil, fmt.Errorf("template rendering failed for field %q: %w", k, err)
			}
			if KeepString(resourceKind, currentPath) {
				result[k] = template.StripTypeMarker(rendered)
			} else {
				result[k] = template.ParseTypedValue(rendered)
			}
		case map[string]interface{}:
			rendered, err := Unstructured(val, engine, vars, resourceKind, currentPath)
			if err != nil {
				return nil, fmt.Errorf("template rendering failed in nested field %q: %w", k, err)
			}
			result[k] = rendered
		case []interface{}:
			rendered, err := renderArray(val, engine, vars, resourceKind, currentPath)
			if err != nil {
				return nil, fmt.Errorf("template rendering failed for array field %q: %w", k, err)
			}
			result[k] = rendered
		default:
			result[k] = v
		}
	}

	return result, nil
}

func renderArray(items []interface{}, engine *template.Engine, vars template.Variables, resourceKind string, fieldPath []string) ([]interface{}, error) {
	result := make([]interface{}, len(items))
	for i, item := range items {
		var err error
		switch value := item.(type) {
		case map[string]interface{}:
			result[i], err = Unstructured(value, engine, vars, resourceKind, fieldPath)
		case []interface{}:
			result[i], err = renderArray(value, engine, vars, resourceKind, fieldPath)
		case string:
			var rendered string
			rendered, err = engine.Render(value, vars)
			if KeepString(resourceKind, fieldPath) {
				result[i] = template.StripTypeMarker(rendered)
			} else {
				result[i] = template.ParseTypedValue(rendered)
			}
		default:
			result[i] = item
		}
		if err != nil {
			return nil, fmt.Errorf("item [%d]: %w", i, err)
		}
	}
	return result, nil
}

// KeepString reports whether a field must stay a string even if typed template markers are
// present: ConfigMap/Secret data and label/annotation-style maps only accept strings.
func KeepString(resourceKind string, fieldPath []string) bool {
	if len(fieldPath) == 0 {
		return false
	}

	currentKey := fieldPath[len(fieldPath)-1]
	if currentKey == "apiVersion" || currentKey == "kind" {
		return true
	}

	if len(fieldPath) < 2 {
		return false
	}

	parentKey := fieldPath[len(fieldPath)-2]
	switch parentKey {
	case "annotations", "labels", "matchLabels", "nodeSelector":
		return true
	case "data", "binaryData", "stringData":
		return resourceKind == kindConfigMap || resourceKind == kindSecret
	default:
		return false
	}
}

// mergeMetadata returns a new map with the override values kept as strings.
func mergeMetadata(base, override map[string]string) map[string]string {
	merged := make(map[string]string, len(base)+len(override))
	for k, v := range base {
		merged[k] = v
	}
	for k, v := range override {
		merged[k] = template.StripTypeMarker(v)
	}
	return merged
}
