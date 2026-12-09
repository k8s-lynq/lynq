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

package v1

import (
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// HookFailurePolicy decides what a failed hook does to the lifecycle it belongs to.
// +kubebuilder:validation:Enum=Fail;Ignore
type HookFailurePolicy string

const (
	// HookFailurePolicyFail blocks: an apply hook leaves the LynqNode failed until a new revision
	// or a retry request; a delete hook keeps the finalizer and is retried with backoff.
	HookFailurePolicyFail HookFailurePolicy = "Fail"
	// HookFailurePolicyIgnore records the failure (event, metric) and continues.
	HookFailurePolicyIgnore HookFailurePolicy = "Ignore"
)

// HookStage names when a hook runs.
type HookStage string

const (
	HookStagePreApply   HookStage = "PreApply"
	HookStagePostApply  HookStage = "PostApply"
	HookStagePreDelete  HookStage = "PreDelete"
	HookStagePostDelete HookStage = "PostDelete"
)

// HookPhase is where a LynqNode is in its hook lifecycle.
// +kubebuilder:validation:Enum=PreApply;Applying;PostApply;Synced;Failed;PreDelete;Cleanup;PostDelete
type HookPhase string

const (
	HookPhasePreApply   HookPhase = "PreApply"
	HookPhaseApplying   HookPhase = "Applying"
	HookPhasePostApply  HookPhase = "PostApply"
	HookPhaseSynced     HookPhase = "Synced"
	HookPhaseFailed     HookPhase = "Failed"
	HookPhasePreDelete  HookPhase = "PreDelete"
	HookPhaseCleanup    HookPhase = "Cleanup"
	HookPhasePostDelete HookPhase = "PostDelete"
)

// Hook-related annotation keys
const (
	// AnnotationRetryHooks requests a retry of a failed hook: a value different from
	// status.hooks.retryToken re-runs the failed stage with a new attempt.
	AnnotationRetryHooks = "lynq.sh/retry-hooks"
	// AnnotationSkipHooks set to "true" skips the delete hooks of a LynqNode being deleted.
	AnnotationSkipHooks = "lynq.sh/skip-hooks"
	// AnnotationDeleteReason is written by the LynqHub controller right before it deletes a
	// LynqNode: row-deleted, deactivated or form-unlinked. Hooks read it as .deleteReason.
	AnnotationDeleteReason = "lynq.sh/delete-reason"
)

// Delete reasons recorded in AnnotationDeleteReason.
const (
	DeleteReasonRowDeleted   = "row-deleted"
	DeleteReasonDeactivated  = "deactivated"
	DeleteReasonFormUnlinked = "form-unlinked"
	// DeleteReasonManual is what hooks see when the annotation is absent.
	DeleteReasonManual = "manual"
)

// THook is a Job that runs at one point of a LynqNode's lifecycle.
type THook struct {
	// ID is unique across every hook and resource of the LynqForm.
	// +kubebuilder:validation:Required
	// +kubebuilder:validation:Pattern=`^[a-z0-9]([-a-z0-9]*[a-z0-9])?$`
	// +kubebuilder:validation:MaxLength=40
	ID string `json:"id"`

	// Spec is a batch/v1 Job. Its fields are templates, rendered with the node's variables plus
	// .hook.stage, .hook.revision and .deleteReason. Lynq sets its name, namespace and labels.
	// +kubebuilder:validation:Required
	// +kubebuilder:pruning:PreserveUnknownFields
	Spec unstructured.Unstructured `json:"spec"`

	// TimeoutSeconds bounds one run. It becomes the Job's activeDeadlineSeconds unless the Job
	// sets one.
	// +optional
	// +kubebuilder:default=600
	// +kubebuilder:validation:Minimum=1
	// +kubebuilder:validation:Maximum=86400
	TimeoutSeconds int32 `json:"timeoutSeconds,omitempty"`

	// FailurePolicy decides what a failed run does. Fail (default) blocks; Ignore continues.
	// +optional
	// +kubebuilder:default=Fail
	FailurePolicy HookFailurePolicy `json:"failurePolicy,omitempty"`
}

// LifecycleHooks are Jobs that run around a LynqNode's apply and deletion.
// Hooks of one stage run one at a time, in order.
type LifecycleHooks struct {
	// PreApply hooks run before a new desired revision is applied. Nothing is applied until they
	// succeed.
	// +optional
	// +listType=map
	// +listMapKey=id
	PreApply []THook `json:"preApply,omitempty"`

	// PostApply hooks run once per revision, after every resource of it is Ready. The LynqNode is
	// Ready only once they succeed.
	// +optional
	// +listType=map
	// +listMapKey=id
	PostApply []THook `json:"postApply,omitempty"`

	// PreDelete hooks run when the LynqNode is deleted, before its resources are cleaned up.
	// +optional
	// +listType=map
	// +listMapKey=id
	PreDelete []THook `json:"preDelete,omitempty"`

	// PostDelete hooks run after the resources are cleaned up, before the finalizer is removed.
	// +optional
	// +listType=map
	// +listMapKey=id
	PostDelete []THook `json:"postDelete,omitempty"`
}

// HookRun is the hook run a LynqNode is on, or the last one that failed.
type HookRun struct {
	// Stage is when the hook runs.
	Stage HookStage `json:"stage"`
	// ID is the hook's ID.
	ID string `json:"id"`
	// Job is the name of the Job of this run.
	Job string `json:"job"`
	// Attempt counts runs of this hook for this revision, from 1.
	Attempt int32 `json:"attempt"`
	// StartedAt is when the Job was created.
	// +optional
	StartedAt *metav1.Time `json:"startedAt,omitempty"`
	// FinishedAt is when the Job finished, if it has.
	// +optional
	FinishedAt *metav1.Time `json:"finishedAt,omitempty"`
}

// HookStatus records a LynqNode's hook lifecycle. It is written on transitions only.
type HookStatus struct {
	// Phase is where the node is in its hook lifecycle.
	// +optional
	Phase HookPhase `json:"phase,omitempty"`

	// Revision is the desired revision the apply hooks are working on.
	// +optional
	Revision string `json:"revision,omitempty"`

	// CompletedRevision is the last revision whose apply hooks all succeeded.
	// +optional
	CompletedRevision string `json:"completedRevision,omitempty"`

	// Current is the hook run in progress, or the one that failed.
	// +optional
	Current *HookRun `json:"current,omitempty"`

	// RetryToken is the last lynq.sh/retry-hooks value acted on.
	// +optional
	RetryToken string `json:"retryToken,omitempty"`

	// Message describes the current phase in words.
	// +optional
	Message string `json:"message,omitempty"`
}

// HasApplyHooks reports whether h has preApply or postApply hooks.
func (h *LifecycleHooks) HasApplyHooks() bool {
	return h != nil && (len(h.PreApply) > 0 || len(h.PostApply) > 0)
}

// HasDeleteHooks reports whether h has preDelete or postDelete hooks.
func (h *LifecycleHooks) HasDeleteHooks() bool {
	return h != nil && (len(h.PreDelete) > 0 || len(h.PostDelete) > 0)
}

// ForStage returns the hooks of one stage.
func (h *LifecycleHooks) ForStage(stage HookStage) []THook {
	if h == nil {
		return nil
	}
	switch stage {
	case HookStagePreApply:
		return h.PreApply
	case HookStagePostApply:
		return h.PostApply
	case HookStagePreDelete:
		return h.PreDelete
	case HookStagePostDelete:
		return h.PostDelete
	}
	return nil
}
