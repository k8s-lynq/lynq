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
	"slices"
	"sync"
	"time"

	"k8s.io/apimachinery/pkg/types"
)

// readinessTracker remembers, per LynqNode child resource, what this process has observed
// about its readiness. It is the input that separates the two meanings of "not ready":
//
//   - The resource never reached Ready after Lynq applied it. That is what timeoutSeconds
//     measures, and exceeding it marks the resource failed.
//   - The resource reached Ready after the current apply and later regressed (a pod lost to a
//     node drain, an external `kubectl rollout restart`). Lynq did not cause that and the
//     workload controller is already recovering it, so it is reported as not-ready, never
//     timed out.
//
// The state is deliberately in-memory only. Persisting it would need a write to the child or
// to the LynqNode on every readiness transition, which breaks the "a reconcile that changes
// nothing MUST NOT write" and "exactly one API write per apply" invariants. Losing it on
// restart is safe: without history a not-ready resource gets one full timeoutSeconds of grace
// from the moment it is first seen, so a restart can delay failure detection but never cause
// a false one.
type readinessTracker struct {
	nodes sync.Map // key: LynqNode UID → *nodeReadiness
	// byName maps a LynqNode's namespaced name to the UID currently tracked for it. A LynqNode
	// deleted and recreated under the same name while no reconcile observed the gap (no
	// NotFound, no finalizer cleanup) would otherwise leave the old UID's entry behind forever.
	byName sync.Map // key: types.NamespacedName → types.UID
}

// nodeReadiness holds the tracked resources of one LynqNode.
type nodeReadiness struct {
	key       types.NamespacedName
	mu        sync.Mutex
	resources map[string]*resourceReadiness // key: TResource.ID
	// appliedKeys is the status.appliedResources this process last published. The status write is
	// batched, so the stored list can lag behind it.
	appliedKeys []string
}

// resourceReadiness is the observation history of one child resource.
type resourceReadiness struct {
	// readyApplyStamp is the lynq.sh/apply-start-time value the resource carried when it was
	// last observed Ready. It only matters for kinds that give no rollout signal (see
	// observeNotReady); for the rest, startRollout is what ends a Ready history.
	readyApplyStamp string
	observedReady   bool
	// notReadySince is when the resource was first observed not ready in its current
	// not-ready stretch. Zero while the resource is Ready.
	notReadySince time.Time
	// rolloutGeneration is the metadata.generation the write that started our last rollout left
	// the resource at. A Ready observation of an older generation is a stale read from before
	// that write and does not count.
	rolloutGeneration int64
	// applyFailure is how the last attempted apply of the resource failed (at the API server or
	// before the write, e.g. a failed pre-apply read), until one succeeds. While set,
	// applyResources retries even when the applied-hash matches. Without the retry, a failure
	// found during a periodic force-reapply would be overwritten as healthy by the next skip.
	applyFailure applyFailure
	// failureGeneration is the LynqNode generation applyFailure was recorded under. A resource
	// not applied this pass is only judged by a failure of the spec it still has.
	failureGeneration int64
}

// applyFailure is how an attempted apply failed: at the API server or before the write (a failed
// pre-apply read, an ignoreFields error). The zero value, applyOK, means it succeeded or that
// nothing is recorded.
type applyFailure int

const (
	applyOK applyFailure = iota
	applyConflicted
	applyErrored
)

// node returns the tracked state for a LynqNode, creating it on first use. Creating the
// state for a new UID drops whatever was tracked for an earlier LynqNode of the same name.
func (t *readinessTracker) node(uid types.UID, key types.NamespacedName) *nodeReadiness {
	if v, ok := t.nodes.Load(uid); ok {
		return v.(*nodeReadiness)
	}
	v, loaded := t.nodes.LoadOrStore(uid, &nodeReadiness{key: key, resources: map[string]*resourceReadiness{}})
	if !loaded {
		if prev, ok := t.byName.Swap(key, uid); ok && prev.(types.UID) != uid {
			t.nodes.Delete(prev)
		}
	}
	return v.(*nodeReadiness)
}

// startRollout records that an apply of ours just started a rollout (apply.ApplyResult's
// StartedRollout), at the given instant, leaving the resource at the given generation. Any
// earlier Ready observation no longer says anything about it: the resource is once again "never Ready since Lynq changed it", and
// its timeout clock starts no earlier than this apply.
func (t *readinessTracker) startRollout(uid types.UID, key types.NamespacedName, resourceID string, at time.Time, generation int64) {
	n := t.node(uid, key)
	n.mu.Lock()
	defer n.mu.Unlock()
	prev := n.resources[resourceID]
	n.resources[resourceID] = &resourceReadiness{notReadySince: at, rolloutGeneration: generation}
	if prev != nil {
		// Apply outcomes are not readiness history: a rollout does not reset them.
		n.resources[resourceID].applyFailure = prev.applyFailure
		n.resources[resourceID].failureGeneration = prev.failureGeneration
	}
}

// observeReady records that the resource is Ready under the given apply stamp and ends any
// not-ready stretch. It returns false, recording nothing, when the observed generation is
// older than the rollout we last started: that read predates our own apply.
func (t *readinessTracker) observeReady(uid types.UID, key types.NamespacedName, resourceID, applyStamp string, generation int64) bool {
	n := t.node(uid, key)
	n.mu.Lock()
	defer n.mu.Unlock()
	var rolloutGeneration int64
	var failure applyFailure
	var failureGeneration int64
	if st, ok := n.resources[resourceID]; ok {
		rolloutGeneration = st.rolloutGeneration
		failure = st.applyFailure
		failureGeneration = st.failureGeneration
	}
	if generation < rolloutGeneration {
		return false
	}
	n.resources[resourceID] = &resourceReadiness{readyApplyStamp: applyStamp, observedReady: true, rolloutGeneration: rolloutGeneration, applyFailure: failure, failureGeneration: failureGeneration}
	return true
}

// observeNotReady records that the resource is not ready and reports how to judge it.
//
// regressed is true when the resource was observed Ready since Lynq last changed it, i.e. it
// is a steady-state disruption rather than a rollout that never finished. notReadySince is the
// start of the current not-ready stretch, which bounds the readiness-timeout clock for
// resources this process has no Ready history for.
//
// For a resource whose kind gives a rollout signal (tracksRollouts: it has a .spec or a
// metadata.generation), only an apply of ours that started a rollout ends its Ready
// history, and startRollout already records that. The apply stamp is deliberately not
// compared: it also moves on a metadata-only apply (a label or annotation added to the
// template), which starts no rollout, so a disruption in progress at that moment would
// otherwise be re-timed from the new stamp and falsely fail. A kind with no such signal leaves
// a changed stamp as the only evidence that Lynq applied something new, so it still ends the
// Ready history there.
func (t *readinessTracker) observeNotReady(uid types.UID, key types.NamespacedName, resourceID, applyStamp string, tracksRollouts bool, now time.Time) (regressed bool, notReadySince time.Time) {
	n := t.node(uid, key)
	n.mu.Lock()
	defer n.mu.Unlock()
	st, ok := n.resources[resourceID]
	if !ok {
		st = &resourceReadiness{}
		n.resources[resourceID] = st
	}
	if st.notReadySince.IsZero() {
		st.notReadySince = now
	}
	if tracksRollouts {
		return st.observedReady, st.notReadySince
	}
	return st.observedReady && st.readyApplyStamp == applyStamp, st.notReadySince
}

// recordApply records the outcome of an apply that was attempted (not skipped). A success clears
// a failure recorded earlier.
func (t *readinessTracker) recordApply(uid types.UID, key types.NamespacedName, resourceID string, outcome applyFailure, generation int64) {
	n := t.node(uid, key)
	n.mu.Lock()
	defer n.mu.Unlock()
	st, ok := n.resources[resourceID]
	if !ok {
		if outcome == applyOK {
			return
		}
		st = &resourceReadiness{}
		n.resources[resourceID] = st
	}
	st.applyFailure = outcome
	st.failureGeneration = generation
}

// lastApplyFailure returns how the last attempted apply of the resource failed, or applyOK when it
// succeeded or none is recorded (a restart forgets it until the next attempt, at worst the next
// force-reapply).
func (t *readinessTracker) lastApplyFailure(uid types.UID, resourceID string) (applyFailure, int64) {
	v, ok := t.nodes.Load(uid)
	if !ok {
		return applyOK, 0
	}
	n := v.(*nodeReadiness)
	n.mu.Lock()
	defer n.mu.Unlock()
	if st, ok := n.resources[resourceID]; ok {
		return st.applyFailure, st.failureGeneration
	}
	return applyOK, 0
}

// recordAppliedKeys remembers the status.appliedResources a reconcile publishes.
func (t *readinessTracker) recordAppliedKeys(uid types.UID, key types.NamespacedName, keys []string) {
	n := t.node(uid, key)
	n.mu.Lock()
	defer n.mu.Unlock()
	n.appliedKeys = keys
}

// withAppliedKeys adds the keys last recorded for the LynqNode to stored, its
// status.appliedResources, sorted and without duplicates.
func (t *readinessTracker) withAppliedKeys(uid types.UID, stored []string) []string {
	keys := slices.Clone(stored)
	if v, ok := t.nodes.Load(uid); ok {
		n := v.(*nodeReadiness)
		n.mu.Lock()
		keys = append(keys, n.appliedKeys...)
		n.mu.Unlock()
	}
	slices.Sort(keys)
	return slices.Compact(keys)
}

// retain drops tracked resources that are no longer part of the LynqNode's template.
func (t *readinessTracker) retain(uid types.UID, liveIDs map[string]struct{}) {
	v, ok := t.nodes.Load(uid)
	if !ok {
		return
	}
	n := v.(*nodeReadiness)
	n.mu.Lock()
	defer n.mu.Unlock()
	for id := range n.resources {
		if _, ok := liveIDs[id]; !ok {
			delete(n.resources, id)
		}
	}
}

// forgetNode drops all state for a LynqNode that is being deleted.
func (t *readinessTracker) forgetNode(uid types.UID) {
	if v, ok := t.nodes.LoadAndDelete(uid); ok {
		t.byName.CompareAndDelete(v.(*nodeReadiness).key, uid)
	}
}

// forgetByName drops all state for a LynqNode that is gone from the API server. Used when a
// reconcile finds the node NotFound and therefore has no UID to key on.
func (t *readinessTracker) forgetByName(key types.NamespacedName) {
	if uid, ok := t.byName.LoadAndDelete(key); ok {
		t.nodes.Delete(uid)
	}
}
