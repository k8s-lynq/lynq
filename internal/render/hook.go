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

package render

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"strings"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/template"
)

// Labels Lynq puts on every hook Job. Delete hook Jobs have no ownerReference, so the node labels
// are how they are found.
const (
	LabelHookNode          = "lynq.sh/node"
	LabelHookNodeNamespace = "lynq.sh/node-namespace"
	LabelHookStage         = "lynq.sh/hook-stage"
	LabelHookID            = "lynq.sh/hook-id"
	LabelHookRevision      = "lynq.sh/hook-revision"
)

const (
	kindJob = "Job"
	// maxJobNameLength keeps the Job's name usable as the job-name label of its pods.
	maxJobNameLength = 63
	// revisionPrefixLength is how much of a revision goes into names and labels.
	revisionPrefixLength = 8
	// defaultDeleteHookTTLSeconds removes a finished delete hook Job, which has no owner to be
	// garbage collected with, an hour after it finished.
	defaultDeleteHookTTLSeconds = int64(3600)
	// DefaultHookTimeoutSeconds is the THook.TimeoutSeconds default.
	DefaultHookTimeoutSeconds = int32(600)
)

// NodeRevisionInputs are what a LynqNode's desired revision is computed from: its spec and the
// row values the hub stored on it.
type NodeRevisionInputs struct {
	Spec      *lynqv1.LynqNodeSpec
	HostOrURL string
	Activate  string
	Extra     string
	HubID     string
}

// Revision is a LynqNode's desired revision: a hash of its resources, its apply hooks and its
// row values. Delete hooks are left out on purpose, so editing a delete hook never re-runs an
// apply hook. The periodic force-reapply and drift correction do not change it.
func Revision(in NodeRevisionInputs) string {
	spec := in.Spec.DeepCopy()
	var applyHooks *lynqv1.LifecycleHooks
	if spec.Hooks != nil {
		applyHooks = &lynqv1.LifecycleHooks{PreApply: spec.Hooks.PreApply, PostApply: spec.Hooks.PostApply}
	}
	spec.Hooks = nil
	payload := struct {
		Resources  []lynqv1.TResource     `json:"resources"`
		ApplyHooks *lynqv1.LifecycleHooks `json:"applyHooks,omitempty"`
		Values     map[string]string      `json:"values"`
		UID        string                 `json:"uid"`
		Form       string                 `json:"form"`
	}{
		Resources:  Resources(spec),
		ApplyHooks: applyHooks,
		Values: map[string]string{
			"hostOrUrl": in.HostOrURL,
			"activate":  in.Activate,
			"extra":     in.Extra,
			"hubId":     in.HubID,
		},
		UID:  spec.UID,
		Form: spec.TemplateRef,
	}
	// encoding/json sorts map keys, so the encoding is deterministic.
	raw, err := json.Marshal(payload)
	if err != nil {
		// Every field is plain data; a marshal error cannot happen. Fall back to something that
		// still changes with the spec.
		raw = []byte(fmt.Sprintf("%#v", payload))
	}
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])
}

// ShortRevision is the prefix of a revision used in Job names and labels.
func ShortRevision(revision string) string {
	if len(revision) > revisionPrefixLength {
		return revision[:revisionPrefixLength]
	}
	return revision
}

// HookVariables are the node's variables plus the hook's own: .hook.stage, .hook.id,
// .hook.revision and .deleteReason (empty for apply hooks).
func HookVariables(vars template.Variables, stage lynqv1.HookStage, hookID, revision, deleteReason string) template.Variables {
	out := make(template.Variables, len(vars)+2)
	for k, v := range vars {
		out[k] = v
	}
	out["hook"] = map[string]interface{}{
		"stage":    string(stage),
		"id":       hookID,
		"revision": revision,
	}
	out["deleteReason"] = deleteReason
	return out
}

// HookJobName is the deterministic name of one run of a hook: {node}-{stage}-{id}-{revision},
// with -{attempt} from the second attempt on. A name longer than 63 characters is cut and ends
// with a hash of the full name, so it stays unique.
func HookJobName(nodeName string, stage lynqv1.HookStage, hookID, revision string, attempt int32) string {
	parts := []string{nodeName, strings.ToLower(string(stage)), hookID}
	if short := ShortRevision(revision); short != "" {
		parts = append(parts, short)
	}
	if attempt > 1 {
		parts = append(parts, fmt.Sprintf("%d", attempt))
	}
	name := strings.Join(parts, "-")
	if len(name) <= maxJobNameLength {
		return name
	}
	sum := sha256.Sum256([]byte(name))
	suffix := hex.EncodeToString(sum[:])[:8]
	prefix := strings.TrimRight(name[:maxJobNameLength-len(suffix)-1], "-.")
	return prefix + "-" + suffix
}

// HookJob renders a hook into the Job Lynq creates: the hook's spec rendered with vars (see
// HookVariables), named name, in the LynqNode's namespace, with the hook labels. The hook's
// timeout becomes activeDeadlineSeconds unless the Job sets one, and a delete hook Job gets a
// ttlSecondsAfterFinished unless it sets one.
func HookJob(engine *template.Engine, hook lynqv1.THook, stage lynqv1.HookStage, vars template.Variables,
	name, revision, nodeName, nodeNamespace string) (*unstructured.Unstructured, error) {
	obj := hook.Spec.DeepCopy()
	if obj.GetKind() == "" {
		obj.SetKind(kindJob)
	}
	if obj.GetAPIVersion() == "" {
		obj.SetAPIVersion("batch/v1")
	}
	if obj.GetKind() != kindJob {
		return nil, fmt.Errorf("hook %s: spec must be a Job, got %s", hook.ID, obj.GetKind())
	}

	rendered, err := Unstructured(obj.Object, engine, vars, kindJob, nil)
	if err != nil {
		return nil, fmt.Errorf("hook %s: failed to render spec: %w", hook.ID, err)
	}
	obj.Object = rendered

	obj.SetName(name)
	obj.SetNamespace(nodeNamespace)
	obj.SetGenerateName("")

	labels := obj.GetLabels()
	if labels == nil {
		labels = map[string]string{}
	}
	labels[LabelHookNode] = nodeName
	labels[LabelHookNodeNamespace] = nodeNamespace
	labels[LabelHookStage] = strings.ToLower(string(stage))
	labels[LabelHookID] = hook.ID
	labels[LabelHookRevision] = ShortRevision(revision)
	obj.SetLabels(labels)

	timeout := hook.TimeoutSeconds
	if timeout <= 0 {
		timeout = DefaultHookTimeoutSeconds
	}
	if _, found, _ := unstructured.NestedFieldNoCopy(obj.Object, "spec", "activeDeadlineSeconds"); !found {
		if err := unstructured.SetNestedField(obj.Object, int64(timeout), "spec", "activeDeadlineSeconds"); err != nil {
			return nil, fmt.Errorf("hook %s: %w", hook.ID, err)
		}
	}
	if stage == lynqv1.HookStagePreDelete || stage == lynqv1.HookStagePostDelete {
		if _, found, _ := unstructured.NestedFieldNoCopy(obj.Object, "spec", "ttlSecondsAfterFinished"); !found {
			if err := unstructured.SetNestedField(obj.Object, defaultDeleteHookTTLSeconds, "spec", "ttlSecondsAfterFinished"); err != nil {
				return nil, fmt.Errorf("hook %s: %w", hook.ID, err)
			}
		}
	}
	return obj, nil
}
