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

package status

import (
	"context"
	"fmt"
	"slices"
	"sync"
	"time"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/util/retry"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/log"
)

// DefaultFlushInterval is the default interval between status flushes.
const DefaultFlushInterval = time.Second

const maxFlushRetries = 3

// Manager coalesces status events by node before writing them to the API server.
type Manager struct {
	client         client.Client
	shutdownReader client.Reader
	flushInterval  time.Duration
	stopCh         chan struct{}
	wg             sync.WaitGroup

	mu       sync.Mutex
	pending  map[client.ObjectKey]*StatusUpdate
	inFlight map[client.ObjectKey]*StatusUpdate

	syncMode  bool
	syncMutex sync.Mutex
}

// ManagerOption is a function that configures a Manager
type ManagerOption func(*Manager)

// WithFlushInterval sets the flush interval for the manager
func WithFlushInterval(interval time.Duration) ManagerOption {
	return func(m *Manager) {
		m.flushInterval = interval
	}
}

// WithShutdownReader provides an uncached reader for the final flush after the manager stops.
func WithShutdownReader(reader client.Reader) ManagerOption {
	return func(m *Manager) {
		m.shutdownReader = reader
	}
}

// WithSyncMode enables synchronous mode (for testing)
func WithSyncMode() ManagerOption {
	return func(m *Manager) {
		m.syncMode = true
	}
}

// NewManager creates a new status manager
func NewManager(c client.Client, opts ...ManagerOption) *Manager {
	m := &Manager{
		client:         c,
		shutdownReader: c,
		flushInterval:  DefaultFlushInterval,
		stopCh:         make(chan struct{}),
		pending:        make(map[client.ObjectKey]*StatusUpdate),
	}

	// Apply options
	for _, opt := range opts {
		opt(m)
	}

	// Start background aggregator only in async mode
	if !m.syncMode {
		m.wg.Add(1)
		go m.run()
	}

	return m
}

// Publish merges the latest value for each field without waiting for API writes.
func (m *Manager) Publish(event StatusEvent) {
	if event.Timestamp.IsZero() {
		event.Timestamp = time.Now()
	}
	if m.syncMode {
		m.syncMutex.Lock()
		defer m.syncMutex.Unlock()
	}

	m.mu.Lock()
	select {
	case <-m.stopCh:
		m.mu.Unlock()
		return
	default:
	}
	update := m.pending[event.NodeKey]
	if update == nil {
		update = NewStatusUpdate(event.NodeKey)
		m.pending[event.NodeKey] = update
	}
	update.Apply(event)
	update.flushRetries = 0
	m.mu.Unlock()

	if m.syncMode {
		m.flush(m.client, false)
	}
}

// Discard drops queued updates and prevents in-flight updates from retrying or restoring metrics.
func (m *Manager) Discard(key client.ObjectKey) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.pending, key)
	if update := m.inFlight[key]; update != nil {
		update.discarded = true
	}
}

// Stop flushes updates accepted before shutdown and waits for the worker to exit.
func (m *Manager) Stop() {
	m.mu.Lock()
	select {
	case <-m.stopCh:
	default:
		close(m.stopCh)
	}
	m.mu.Unlock()
	m.wg.Wait()
}

func (m *Manager) run() {
	defer m.wg.Done()

	ticker := time.NewTicker(m.flushInterval)
	defer ticker.Stop()

	for {
		select {
		case <-m.stopCh:
			m.flush(m.shutdownReader, true)
			return
		case <-ticker.C:
			m.flush(m.client, false)
		}
	}
}

func (m *Manager) flush(reader client.Reader, final bool) {
	m.mu.Lock()
	batch := m.pending
	if len(batch) == 0 {
		m.mu.Unlock()
		return
	}
	m.pending = make(map[client.ObjectKey]*StatusUpdate)
	m.inFlight = batch
	m.mu.Unlock()

	logger := log.Log.WithName("status-manager")
	for key, update := range batch {
		if !update.HasChanges() {
			continue
		}

		// Bound each write independently so a large batch does not exhaust one shared deadline.
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err := m.applyUpdate(ctx, reader, update)
		cancel()
		if err != nil {
			logger.Error(err, "Failed to apply status update", "node", key.Name, "namespace", key.Namespace)
			m.mu.Lock()
			if !final && !update.discarded {
				if newer := m.pending[key]; newer != nil {
					update.merge(newer)
					m.pending[key] = update
				} else if update.flushRetries < maxFlushRetries {
					update.flushRetries++
					m.pending[key] = update
				}
			}
			m.mu.Unlock()
		}
	}

	m.mu.Lock()
	m.inFlight = nil
	m.mu.Unlock()
}

// applyUpdate applies a single status update to a node
func (m *Manager) applyUpdate(ctx context.Context, reader client.Reader, update *StatusUpdate) error {
	logger := log.Log.WithName("status-manager")

	err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		m.mu.Lock()
		discarded := update.discarded
		m.mu.Unlock()
		if discarded {
			return nil
		}

		// Get latest version
		node := &lynqv1.LynqNode{}
		if err := reader.Get(ctx, update.Key, node); err != nil {
			return err
		}

		// Apply changes to status.
		//
		// Every field below is compared against the value already on the object before
		// being marked as changed. A published field is a *candidate* value, not proof
		// that anything differs: reconcileSpec republish the full set on
		// every pass, so treating "published" as "changed" issues a Status().Update() on
		// every reconcile. Each such write bumps resourceVersion, fires a LynqNode watch
		// event, and re-enqueues the node — a self-sustaining reconcile loop. Comparing
		// values keeps the write (and the event) for genuine transitions only.
		statusChanged := false

		if update.ObservedGeneration != nil && node.Status.ObservedGeneration != *update.ObservedGeneration {
			node.Status.ObservedGeneration = *update.ObservedGeneration
			statusChanged = true
		}

		if update.ReadyResources != nil && node.Status.ReadyResources != *update.ReadyResources {
			node.Status.ReadyResources = *update.ReadyResources
			statusChanged = true
		}

		if update.FailedResources != nil && node.Status.FailedResources != *update.FailedResources {
			node.Status.FailedResources = *update.FailedResources
			statusChanged = true
		}

		if update.DesiredResources != nil && node.Status.DesiredResources != *update.DesiredResources {
			node.Status.DesiredResources = *update.DesiredResources
			statusChanged = true
		}

		if update.AppliedResources != nil && !slices.Equal(node.Status.AppliedResources, update.AppliedResources) {
			node.Status.AppliedResources = update.AppliedResources
			statusChanged = true
		}

		if update.SkippedResources != nil && node.Status.SkippedResources != *update.SkippedResources {
			node.Status.SkippedResources = *update.SkippedResources
			statusChanged = true
		}

		if update.SkippedResourceIds != nil && !slices.Equal(node.Status.SkippedResourceIds, update.SkippedResourceIds) {
			node.Status.SkippedResourceIds = update.SkippedResourceIds
			statusChanged = true
		}

		if update.LastFullReconcileAt != nil && !node.Status.LastFullReconcileAt.Equal(update.LastFullReconcileAt) {
			node.Status.LastFullReconcileAt = update.LastFullReconcileAt
			statusChanged = true
		}

		// Update conditions
		for _, cond := range update.Conditions {
			if m.updateCondition(&node.Status, cond) {
				statusChanged = true
			}
		}

		// Only call Update if something changed
		if !statusChanged {
			// Even if status didn't change, we still need to update metrics
			// Return nil to skip the K8s API call, but continue to metrics update
			return nil
		}

		// Update status subresource
		return m.client.Status().Update(ctx, node)
	})

	if errors.IsNotFound(err) {
		logger.V(1).Info("LynqNode not found, skipping status update", "node", update.Key.Name, "namespace", update.Key.Namespace)
		return nil
	}

	if update.Metrics != nil {
		m.mu.Lock()
		if !update.discarded {
			m.updateMetrics(update.Key, update.Metrics)
		}
		m.mu.Unlock()
	}

	if err != nil {
		return fmt.Errorf("failed to update node status: %w", err)
	}

	return nil
}

// updateCondition updates or appends a condition to the status
// Returns true if the condition was changed
func (m *Manager) updateCondition(status *lynqv1.LynqNodeStatus, newCond metav1.Condition) bool {
	// Find existing condition
	for i := range status.Conditions {
		if status.Conditions[i].Type == newCond.Type {
			if status.Conditions[i].Status != newCond.Status ||
				status.Conditions[i].Reason != newCond.Reason ||
				status.Conditions[i].Message != newCond.Message {
				if status.Conditions[i].Status == newCond.Status {
					newCond.LastTransitionTime = status.Conditions[i].LastTransitionTime
				}
				status.Conditions[i] = newCond
				return true
			}
			return false
		}
	}

	// Condition not found, append
	status.Conditions = append(status.Conditions, newCond)
	return true
}

// updateMetrics updates Prometheus metrics for a LynqNode
func (m *Manager) updateMetrics(key client.ObjectKey, metricsPayload *MetricsPayload) {
	lynqnodeName := key.Name
	lynqnodeNamespace := key.Namespace

	// Update resource metrics
	metrics.LynqNodeResourcesReady.WithLabelValues(lynqnodeName, lynqnodeNamespace).Set(float64(metricsPayload.Ready))
	metrics.LynqNodeResourcesDesired.WithLabelValues(lynqnodeName, lynqnodeNamespace).Set(float64(metricsPayload.Desired))
	metrics.LynqNodeResourcesFailed.WithLabelValues(lynqnodeName, lynqnodeNamespace).Set(float64(metricsPayload.Failed))
	metrics.LynqNodeResourcesConflicted.WithLabelValues(lynqnodeName, lynqnodeNamespace).Set(float64(metricsPayload.Conflicted))

	// Update condition metrics
	for _, condition := range metricsPayload.Conditions {
		var statusValue float64
		switch condition.Status {
		case metav1.ConditionTrue:
			statusValue = 1
		case metav1.ConditionFalse:
			statusValue = 0
		case metav1.ConditionUnknown:
			statusValue = 2
		default:
			statusValue = 2 // Unknown
		}

		metrics.LynqNodeConditionStatus.WithLabelValues(
			lynqnodeName,
			lynqnodeNamespace,
			condition.Type,
		).Set(statusValue)
	}

	// Update degraded status metric.
	//
	// Every known reason other than the current one is set to 0, in both directions. Setting
	// only the current reason to 1 would leave a previous reason's series stuck at 1 when a
	// degraded node changes reason (e.g. ResourceFailures → ResourceConflicts), and alerts on
	// that series would keep firing after the original cause is gone.
	currentReason := ""
	if metricsPayload.IsDegraded {
		currentReason = metricsPayload.DegradedReason
		metrics.LynqNodeDegradedStatus.WithLabelValues(lynqnodeName, lynqnodeNamespace, currentReason).Set(1)
	}
	for _, reason := range knownDegradedReasons {
		if reason != currentReason {
			metrics.LynqNodeDegradedStatus.WithLabelValues(lynqnodeName, lynqnodeNamespace, reason).Set(0)
		}
	}
}

// knownDegradedReasons lists every reason a LynqNode has been reported degraded with, so
// updateMetrics can clear the series of reasons that no longer apply. ResourcesNotReady is no
// longer emitted but stays listed so series left behind by earlier versions are cleared.
var knownDegradedReasons = []string{
	"ResourceFailures",
	"ResourceConflicts",
	"ResourceFailuresAndConflicts",
	"ResourcesNotReady",
	"TemplateRenderError",
	"DependencyCycle",
	"InvalidDependencies",
	"VariablesBuildError",
	"HookFailed",
}
