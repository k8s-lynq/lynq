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
	"encoding/json"
	"fmt"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	apiequality "k8s.io/apimachinery/pkg/api/equality"
	"k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/api/meta"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/tools/record"
	"k8s.io/client-go/util/retry"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/builder"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller"
	"sigs.k8s.io/controller-runtime/pkg/event"
	"sigs.k8s.io/controller-runtime/pkg/handler"
	"sigs.k8s.io/controller-runtime/pkg/log"
	"sigs.k8s.io/controller-runtime/pkg/predicate"
	"sigs.k8s.io/controller-runtime/pkg/reconcile"

	lynqv1 "github.com/k8s-lynq/lynq/api/v1"
	"github.com/k8s-lynq/lynq/internal/datasource"
	"github.com/k8s-lynq/lynq/internal/metrics"
	"github.com/k8s-lynq/lynq/internal/readiness"
	"github.com/k8s-lynq/lynq/internal/render"
	"github.com/k8s-lynq/lynq/internal/template"
)

const (
	// Finalizer for LynqHub
	FinalizerLynqHub = "lynq.sh/hub-finalizer"

	// minQueryTimeout and maxQueryTimeout bound the per-sync datasource query deadline derived
	// from syncInterval. See queryTimeoutFor.
	minQueryTimeout = 10 * time.Second
	maxQueryTimeout = 2 * time.Minute
)

// LynqHubReconciler reconciles a LynqHub object
type LynqHubReconciler struct {
	client.Client
	Scheme   *runtime.Scheme
	Recorder record.EventRecorder

	// DatasourcePool holds one live datasource per hub so connections survive across syncs.
	// Production wiring injects one whose lifetime it owns (see cmd/main.go). When nil, this
	// reconciler lazily creates its own so reconcilers constructed directly in tests keep
	// working; that fallback is per-reconciler rather than package-wide so tests cannot hand
	// each other datasources, or close one another's, through a shared global.
	DatasourcePool *datasource.Pool

	// APIReader reads straight from the API server, bypassing the informer cache. Required for
	// the rollout-skew decision, which must not be made on a cache that has yet to observe this
	// controller's own writes — see rolloutSkewCounter. Optional: falls back to the cached
	// client when nil, so reconcilers constructed directly in tests keep working.
	APIReader client.Reader

	fallbackPoolOnce sync.Once
	fallbackPool     *datasource.Pool
}

func (r *LynqHubReconciler) getDatasourcePool() *datasource.Pool {
	if r.DatasourcePool != nil {
		return r.DatasourcePool
	}
	r.fallbackPoolOnce.Do(func() { r.fallbackPool = datasource.NewPool() })
	return r.fallbackPool
}

// uncachedReader returns a reader guaranteed to reflect writes that have already completed.
func (r *LynqHubReconciler) uncachedReader() client.Reader {
	if r.APIReader != nil {
		return r.APIReader
	}
	return r.Client
}

// datasourceKey identifies this hub's entry in the datasource pool.
func datasourceKey(namespace, name string) datasource.PoolKey {
	return datasource.PoolKey{Namespace: namespace, Name: name}
}

// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqhubs,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqhubs/status,verbs=get;update;patch
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqhubs/finalizers,verbs=update
// +kubebuilder:rbac:groups=operator.lynq.sh,resources=lynqnodes,verbs=get;list;watch;create;update;patch;delete
// +kubebuilder:rbac:groups="",resources=secrets,verbs=get;list;watch
// +kubebuilder:rbac:groups="",resources=events,verbs=create;patch

// Reconcile syncs nodes from external data source to Kubernetes
func (r *LynqHubReconciler) Reconcile(ctx context.Context, req ctrl.Request) (ctrl.Result, error) {
	logger := log.FromContext(ctx)

	// Fetch LynqHub
	registry := &lynqv1.LynqHub{}
	if err := r.Get(ctx, req.NamespacedName, registry); err != nil {
		if errors.IsNotFound(err) {
			// The hub is gone — drop its pooled connection so it does not outlive the CR.
			// Covers hubs removed without the finalizer path ever running.
			r.getDatasourcePool().Release(datasourceKey(req.Namespace, req.Name))
			return ctrl.Result{}, nil
		}
		logger.Error(err, "Failed to get LynqHub")
		return ctrl.Result{}, err
	}

	// Parse syncInterval
	syncInterval, err := time.ParseDuration(registry.Spec.Source.SyncInterval)
	if err != nil || syncInterval <= 0 {
		logger.Info("Using default for invalid syncInterval", "syncInterval", registry.Spec.Source.SyncInterval)
		syncInterval = 30 * time.Second // Default
	}

	// Handle finalizer logic
	if !registry.DeletionTimestamp.IsZero() {
		// Release the pooled connection as soon as we know the hub is terminating, before any
		// cleanup that can fail. A hub with a DeletionTimestamp will never query again, and
		// cleanupRetainResources does not touch the datasource — so waiting until after cleanup
		// (which can fail permanently on e.g. an RBAC error and return early) would hold the
		// connection open for the life of the process.
		r.getDatasourcePool().Release(datasourceKey(registry.Namespace, registry.Name))

		// Hub is being deleted
		if containsString(registry.Finalizers, FinalizerLynqHub) {
			// Run cleanup logic for DeletionPolicy.Retain resources
			if err := r.cleanupRetainResources(ctx, registry); err != nil {
				logger.Error(err, "Failed to cleanup retain resources")
				r.Recorder.Eventf(registry, corev1.EventTypeWarning, "CleanupFailed",
					"Failed to cleanup retain resources: %v", err)
				return ctrl.Result{RequeueAfter: 10 * time.Second}, err
			}

			// Remove finalizer
			registry.Finalizers = removeString(registry.Finalizers, FinalizerLynqHub)
			if err := r.Update(ctx, registry); err != nil {
				logger.Error(err, "Failed to remove finalizer")
				return ctrl.Result{}, err
			}
			logger.Info("Finalizer removed, registry cleanup complete")
		}
		return ctrl.Result{}, nil
	}

	// Ensure finalizer is present
	if !containsString(registry.Finalizers, FinalizerLynqHub) {
		registry.Finalizers = append(registry.Finalizers, FinalizerLynqHub)
		if err := r.Update(ctx, registry); err != nil {
			logger.Error(err, "Failed to add finalizer")
			return ctrl.Result{}, err
		}
		logger.Info("Finalizer added to registry")
		return ctrl.Result{Requeue: true}, nil
	}

	// Get all templates that reference this registry
	templates, err := r.getTemplatesForRegistry(ctx, registry)
	if err != nil {
		logger.Error(err, "Failed to get templates for registry")
		r.updateStatus(ctx, registry, 0, 0, 0, 0, false)
		return ctrl.Result{RequeueAfter: syncInterval}, err
	}

	// Connect to database and query nodes
	queryResult, err := r.queryDatabase(ctx, registry)
	nodeRows := queryResult.Active
	if err != nil {
		logger.Error(err, "Failed to query database")
		r.Recorder.Eventf(registry, corev1.EventTypeWarning, "DatabaseQueryFailed",
			"Failed to query database: %v", err)
		r.updateStatus(ctx, registry, 0, 0, 0, 0, false)
		return ctrl.Result{RequeueAfter: syncInterval}, nil
	}

	// Get existing LynqNode CRs
	existingNodes, err := r.getExistingLynqNodes(ctx, registry)
	if err != nil {
		logger.Error(err, "Failed to list existing nodes")
		return ctrl.Result{RequeueAfter: syncInterval}, err
	}

	desired, activeUIDs := r.desiredNodes(registry, templates, nodeRows)

	// Build template lookup map for shouldUpdateLynqNode (avoids per-node API calls)
	templateMap := make(map[string]*lynqv1.LynqForm, len(templates))
	for _, tmpl := range templates {
		templateMap[tmpl.Name] = tmpl
	}

	// Build existing node map: key = {template-name}-{uid}
	existing := make(map[hubNodeKey]*lynqv1.LynqNode)
	for i := range existingNodes.Items {
		node := &existingNodes.Items[i]
		key := hubNodeKey{
			TemplateName: node.Spec.TemplateRef,
			UID:          node.Spec.UID,
		}
		existing[key] = node
	}

	// Track throttled updates for events
	throttledByTemplate := make(map[string]int)

	// The uncached snapshot cannot see slots acquired later in this sync.
	updatedInThisIteration := make(map[string]int32)

	// Share one uncached node snapshot across forms for the duration of this sync.
	skew := newRolloutSkewCounter(r, registry)

	// Create/update nodes for each template-row combination
	for key, desired := range desired {
		tmpl := desired.Template

		if existingLynqNode, exists := existing[key]; !exists {
			// Create new LynqNode - check maxSkew before creating
			if canUpdateNodeWithPrecount(tmpl, skew.count(ctx, tmpl), updatedInThisIteration[tmpl.Name]) {
				if err := r.createLynqNode(ctx, registry, tmpl, desired.Row); err != nil {
					// AlreadyExists means the node is present in the API server but absent from the
					// list we planned against — a stale read, not a real failure. It still consumed
					// a rollout slot, so count it: treating it as a no-op would let this pass admit
					// one more node than maxSkew allows, which is the create-side twin of the
					// stale-read race that rolloutSkewCounter guards the update side against.
					if errors.IsAlreadyExists(err) {
						updatedInThisIteration[tmpl.Name]++
					} else {
						logger.Error(err, "Failed to create LynqNode", "template", key.TemplateName, "uid", key.UID)
					}
				} else {
					// Successfully created - track it
					updatedInThisIteration[tmpl.Name]++
				}
			} else {
				// Throttled by maxSkew
				throttledByTemplate[tmpl.Name]++
			}
		} else {
			// Update existing LynqNode if data or template changed, gated by maxSkew
			reusesSlot := false
			admit := func() bool {
				count, holders := skew.slots(ctx, tmpl)
				uid, held := holders[existingLynqNode.Name]
				reusesSlot = held && uid == existingLynqNode.UID
				return reusesSlot || canUpdateNodeWithPrecount(tmpl, count, updatedInThisIteration[tmpl.Name])
			}
			switch r.syncExistingNode(ctx, registry, tmpl, existingLynqNode, desired.Row, templateMap, admit) {
			case existingNodeUpdated:
				if !reusesSlot {
					updatedInThisIteration[tmpl.Name]++
				}
			case existingNodeThrottled:
				throttledByTemplate[tmpl.Name]++
			}
		}
	}

	// Emit events for throttled updates
	for tmplName, throttledCount := range throttledByTemplate {
		// Find the template to get maxSkew value
		for _, tmpl := range templates {
			if tmpl.Name == tmplName && tmpl.Spec.Rollout != nil {
				r.Recorder.Eventf(registry, corev1.EventTypeNormal, "RolloutThrottled",
					"LynqForm '%s': %d node updates throttled (maxSkew=%d, currently updating=%d)",
					tmplName, throttledCount, tmpl.Spec.Rollout.MaxSkew,
					skew.count(ctx, tmpl))
				break
			}
		}
	}

	r.deleteObsoleteNodes(ctx, registry, existing, activeUIDs, templateMap, queryResult.InactiveUIDs)

	// Update status (reuse already-fetched node list instead of a separate LIST call)
	readyCount, failedCount := countNodeStatusFromList(existingNodes)
	totalDesired := int32(len(desired))
	r.updateStatus(ctx, registry, int32(len(templates)), totalDesired, readyCount, failedCount, true)

	return ctrl.Result{RequeueAfter: syncInterval}, nil
}

type hubNodeKey struct {
	TemplateName string
	UID          string
}

type hubDesiredNode struct {
	Template *lynqv1.LynqForm
	Row      datasource.NodeRow
}

func (r *LynqHubReconciler) desiredNodes(registry *lynqv1.LynqHub, templates []*lynqv1.LynqForm, nodeRows []datasource.NodeRow) (map[hubNodeKey]hubDesiredNode, map[string]int) {
	desired := make(map[hubNodeKey]hubDesiredNode)
	uidCounts := make(map[string]int, len(nodeRows))
	for _, row := range nodeRows {
		uidCounts[row.UID]++
	}
	rejected := make(map[string]struct{})
	for _, row := range nodeRows {
		if uidCounts[row.UID] > 1 || len(row.UID) > validation.DNS1123LabelMaxLength || len(validation.IsDNS1123Subdomain(row.UID)) != 0 {
			rejected[fmt.Sprintf("UID %q", row.UID)] = struct{}{}
			continue
		}
		for _, tmpl := range templates {
			name := render.NodeName(row.UID, tmpl.Name)
			if len(name) > validation.DNS1123LabelMaxLength || len(validation.IsDNS1123Subdomain(name)) != 0 {
				rejected[fmt.Sprintf("UID %q for LynqForm %q", row.UID, tmpl.Name)] = struct{}{}
				continue
			}
			key := hubNodeKey{
				TemplateName: tmpl.Name,
				UID:          row.UID,
			}
			desired[key] = hubDesiredNode{
				Template: tmpl,
				Row:      row,
			}
		}
	}
	if len(rejected) > 0 {
		entries := make([]string, 0, len(rejected))
		for entry := range rejected {
			entries = append(entries, entry)
		}
		slices.Sort(entries)
		r.Recorder.Eventf(registry, corev1.EventTypeWarning, "InvalidDatasourceRows",
			"Skipped invalid or duplicate datasource entries: %s", strings.Join(entries, ", "))
	}
	return desired, uidCounts
}

// nodeDeleteReason says why a LynqNode is being deleted: its LynqForm no longer references
// the hub, its row is still there but inactive, or its row is gone.
func nodeDeleteReason(formName, uid string, forms map[string]*lynqv1.LynqForm, inactiveUIDs map[string]struct{}) string {
	if _, linked := forms[formName]; !linked {
		return lynqv1.DeleteReasonFormUnlinked
	}
	if _, inactive := inactiveUIDs[uid]; inactive {
		return lynqv1.DeleteReasonDeactivated
	}
	return lynqv1.DeleteReasonRowDeleted
}

func (r *LynqHubReconciler) deleteObsoleteNodes(
	ctx context.Context,
	registry *lynqv1.LynqHub,
	existing map[hubNodeKey]*lynqv1.LynqNode,
	activeUIDs map[string]int,
	templateMap map[string]*lynqv1.LynqForm,
	inactiveRows []string,
) {
	logger := log.FromContext(ctx)
	// An active row keeps its existing node even when validation skips the pair.
	inactiveUIDs := make(map[string]struct{}, len(inactiveRows))
	for _, uid := range inactiveRows {
		inactiveUIDs[uid] = struct{}{}
	}
	deletionRequests, deletionFailures := 0, 0
	for key, node := range existing {
		if !node.DeletionTimestamp.IsZero() {
			continue
		}
		if activeUIDs[key.UID] == 0 || templateMap[key.TemplateName] == nil {
			reason := nodeDeleteReason(key.TemplateName, key.UID, templateMap, inactiveUIDs)

			logger.Info("Deleting LynqNode",
				"node", node.Name,
				"template", key.TemplateName,
				"uid", key.UID,
				"reason", reason)

			// Emit detailed deletion event
			r.Recorder.Eventf(registry, corev1.EventTypeNormal, "NodeDeleting",
				"Requesting deletion of LynqNode '%s' (template: %s, uid: %s, reason: %s)",
				node.Name, key.TemplateName, key.UID, reason)

			if err := r.deleteLynqNodeWithReason(ctx, node, reason); err != nil {
				if !errors.IsNotFound(err) {
					logger.Error(err, "Failed to delete LynqNode", "node", node.Name, "template", key.TemplateName, "uid", key.UID)
					deletionFailures++
				}
			} else {
				deletionRequests++
				r.Recorder.Eventf(registry, corev1.EventTypeNormal, "NodeDeleted",
					"Requested deletion of LynqNode '%s' (template: %s, uid: %s, reason: %s)",
					node.Name, key.TemplateName, key.UID, reason)
			}
		}
	}

	if deletionRequests > 0 {
		logger.Info("Requested LynqNode deletions", "requests", deletionRequests)
	}
	if deletionFailures > 0 {
		r.Recorder.Eventf(registry, corev1.EventTypeWarning, "NodeDeletionFailed",
			"Failed to request deletion of %d LynqNodes. See the hub controller logs for details.", deletionFailures)
	}
}

// deleteLynqNodeWithReason records why the hub deletes a LynqNode in lynq.sh/delete-reason, where
// its delete hooks read it, then deletes it. A Delete request cannot carry an object change, so
// this is an annotation patch followed by a Delete preconditioned on the resourceVersion the patch
// returned: the node deleted is the one that carries this reason. If the patch fails, the node is
// not deleted in this sync; the next sync tries again.
func (r *LynqHubReconciler) deleteLynqNodeWithReason(ctx context.Context, node *lynqv1.LynqNode, reason string) error {
	if !node.DeletionTimestamp.IsZero() {
		return nil
	}
	target := node
	if node.Annotations[lynqv1.AnnotationDeleteReason] != reason {
		patched := node.DeepCopy()
		if patched.Annotations == nil {
			patched.Annotations = map[string]string{}
		}
		patched.Annotations[lynqv1.AnnotationDeleteReason] = reason
		if err := r.Patch(ctx, patched, client.MergeFrom(node)); err != nil {
			return fmt.Errorf("failed to record delete reason: %w", err)
		}
		target = patched
	}
	uid := target.UID
	resourceVersion := target.ResourceVersion
	return r.Delete(ctx, target, client.Preconditions{UID: &uid, ResourceVersion: &resourceVersion})
}

// queryDatabase connects to database and retrieves node rows
func (r *LynqHubReconciler) queryDatabase(ctx context.Context, registry *lynqv1.LynqHub) (datasource.QueryResult, error) {
	// Determine datasource type
	sourceType := datasource.SourceType(registry.Spec.Source.Type)

	// Get password from Secret (MySQL/PostgreSQL specific)
	password := ""
	var ref *lynqv1.SecretRef
	source := registry.Spec.Source
	if source.Type == lynqv1.SourceTypeMySQL && source.MySQL != nil {
		ref = source.MySQL.PasswordRef
	}
	if source.Type == lynqv1.SourceTypePostgreSQL && source.PostgreSQL != nil {
		ref = source.PostgreSQL.PasswordRef
	}
	if ref != nil {
		secret := &corev1.Secret{}
		if err := r.Get(ctx, types.NamespacedName{
			Name:      ref.Name,
			Namespace: registry.Namespace,
		}, secret); err != nil {
			return datasource.QueryResult{}, fmt.Errorf("failed to get password secret: %w", err)
		}
		value, ok := secret.Data[ref.Key]
		if !ok {
			return datasource.QueryResult{}, fmt.Errorf("password key %q missing from Secret %q", ref.Key, ref.Name)
		}
		password = string(value)
	}

	// Build datasource config
	config, table, err := r.buildDatasourceConfig(registry, password)
	if err != nil {
		return datasource.QueryResult{}, err
	}

	// Acquire this hub's datasource. The pool reuses the connection across syncs and rebuilds
	// it only when the connection settings above change, so the adapter's pool sizing and
	// ConnMaxLifetime finally apply beyond a single sync. The returned datasource is owned by
	// the pool and must not be closed here — Release handles that when the hub goes away.
	ds, err := r.getDatasourcePool().Acquire(
		datasourceKey(registry.Namespace, registry.Name), sourceType, config)
	if err != nil {
		return datasource.QueryResult{}, fmt.Errorf("failed to create datasource: %w", err)
	}

	// Query nodes
	queryConfig := datasource.QueryConfig{
		Table: table,
		ValueMappings: datasource.ValueMappings{
			UID:       registry.Spec.ValueMappings.UID,
			HostOrURL: registry.Spec.ValueMappings.HostOrURL,
			Activate:  registry.Spec.ValueMappings.Activate,
		},
		ExtraMappings: registry.Spec.ExtraValueMappings,
	}

	// Bound the query.
	//
	// Reusing connections removed the per-sync Ping that used to put a 5s ceiling on detecting
	// an unreachable database. Without a deadline here, a connection whose peer has silently
	// stopped responding — packets blackholed by a security-group change, a NAT timeout, a
	// partition — blocks until the OS TCP timeout, which can be many minutes. database/sql
	// retries connections it can tell are broken, but a blackholed socket looks alive to it.
	// Meanwhile Reconcile never reaches updateStatus(..., synced=false), so the hub keeps
	// reporting Ready while it has silently stopped syncing.
	//
	// The deadline covers the whole query including row iteration. There is deliberately no
	// readTimeout on the connection itself: that would also kill legitimately slow queries over
	// large tables, whereas this ceiling is per-sync and scales with how often the user asked
	// us to sync.
	if source.PostgreSQL != nil {
		queryConfig.Schema = source.PostgreSQL.Schema
	}
	queryCtx, cancel := context.WithTimeout(ctx, queryTimeoutFor(registry))
	defer cancel()

	return ds.QueryRows(queryCtx, queryConfig)
}

// queryTimeoutFor returns how long a single datasource query may take before the hub is
// treated as unable to reach its datasource.
//
// It tracks syncInterval so a query can never outlive the cadence the user configured — an
// unreachable database then surfaces as a failed sync within roughly one interval instead of
// hanging indefinitely. The bounds keep very short intervals from failing healthy-but-slow
// queries, and very long ones from delaying outage detection for hours.
func queryTimeoutFor(registry *lynqv1.LynqHub) time.Duration {
	interval, err := time.ParseDuration(registry.Spec.Source.SyncInterval)
	if err != nil {
		interval = 30 * time.Second // Matches Reconcile's fallback for an unparseable interval
	}
	if interval < minQueryTimeout {
		return minQueryTimeout
	}
	if interval > maxQueryTimeout {
		return maxQueryTimeout
	}
	return interval
}

var sqliteFilename = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.-]*$`)

// buildDatasourceConfig builds datasource configuration from LynqHub spec
func (r *LynqHubReconciler) buildDatasourceConfig(registry *lynqv1.LynqHub, password string) (datasource.Config, string, error) {
	switch registry.Spec.Source.Type {
	case lynqv1.SourceTypeMySQL:
		mysql := registry.Spec.Source.MySQL
		if mysql == nil {
			return datasource.Config{}, "", fmt.Errorf("MySQL configuration is nil")
		}

		config := datasource.Config{
			Host:     mysql.Host,
			Port:     mysql.Port,
			Username: mysql.Username,
			Password: password,
			Database: mysql.Database,
		}

		return config, mysql.Table, nil
	case lynqv1.SourceTypePostgreSQL:
		pg := registry.Spec.Source.PostgreSQL
		if pg == nil || pg.Host == "" || pg.Database == "" || pg.Username == "" || pg.Table == "" {
			return datasource.Config{}, "", fmt.Errorf("incomplete PostgreSQL configuration")
		}
		return datasource.Config{Host: pg.Host, Port: pg.Port, Database: pg.Database, Username: pg.Username, Password: password, SSLMode: pg.SSLMode}, pg.Table, nil
	case lynqv1.SourceTypeSQLite:
		src := registry.Spec.Source.SQLite
		if src == nil || src.Table == "" || !sqliteFilename.MatchString(src.File) || registry.Namespace == "" {
			return datasource.Config{}, "", fmt.Errorf("invalid SQLite file or table")
		}
		return datasource.Config{Database: filepath.Join("/var/lib/lynq/sqlite", registry.Namespace, src.File)}, src.Table, nil

	default:
		return datasource.Config{}, "", fmt.Errorf("unsupported source type: %s", registry.Spec.Source.Type)
	}
}

// getTemplatesForRegistry retrieves all LynqForms that reference this registry
func (r *LynqHubReconciler) getTemplatesForRegistry(ctx context.Context, registry *lynqv1.LynqHub) ([]*lynqv1.LynqForm, error) {
	// List all templates in the same namespace
	templateList := &lynqv1.LynqFormList{}
	if err := r.List(ctx, templateList, client.InNamespace(registry.Namespace)); err != nil {
		return nil, fmt.Errorf("failed to list templates: %w", err)
	}

	// Find all templates with matching hubId
	var templates []*lynqv1.LynqForm
	for i := range templateList.Items {
		tmpl := &templateList.Items[i]
		if tmpl.Spec.HubID == registry.Name {
			templates = append(templates, tmpl)
		}
	}

	return templates, nil
}

// renderAllTemplateResources resolves the metadata templates of every resource in a LynqForm
// (render.ResolveForm, shared with the CLI and the website playground).
func (r *LynqHubReconciler) renderAllTemplateResources(
	tmpl *lynqv1.LynqForm,
	vars template.Variables,
) (*lynqv1.LynqNodeSpec, error) {
	return render.ResolveForm(template.SharedEngine(), tmpl, vars)
}

// createLynqNode creates a new LynqNode CR
func (r *LynqHubReconciler) createLynqNode(ctx context.Context, registry *lynqv1.LynqHub, tmpl *lynqv1.LynqForm, row datasource.NodeRow) error {
	logger := log.FromContext(ctx)

	// 1. Build template variables
	vars := render.HubVariables(row.UID, row.HostOrURL, row.Activate, row.Extra, registry.Name, tmpl.Name)

	// 2. Render all template resources
	renderedSpec, err := r.renderAllTemplateResources(tmpl, vars)
	if err != nil {
		logger.Error(err, "Failed to render template resources", "node", row.UID)
		r.Recorder.Eventf(registry, corev1.EventTypeWarning, "TemplateRenderFailed",
			"Failed to render template for node %s: %v", row.UID, err)
		return fmt.Errorf("failed to render template: %w", err)
	}

	// 4. Marshal extra values to JSON for annotation
	extraJSON, err := json.Marshal(row.Extra)
	if err != nil {
		logger.Error(err, "Failed to marshal extra values", "node", row.UID)
		extraJSON = []byte("{}")
	}

	// 3. Create LynqNode CR with rendered resources
	// Name format: {uid}-{template-name} to support multiple templates per registry
	node := &lynqv1.LynqNode{
		ObjectMeta: metav1.ObjectMeta{
			Name:      render.NodeName(row.UID, tmpl.Name),
			Namespace: registry.Namespace,
			Labels: map[string]string{
				"lynq.sh/hub": registry.Name,
				"lynq.sh/uid": row.UID,
			},
			Annotations: map[string]string{
				"lynq.sh/hostOrUrl":                     row.HostOrURL,
				"lynq.sh/activate":                      row.Activate,
				"lynq.sh/extra":                         string(extraJSON),
				lynqv1.AnnotationTemplateGeneration:     fmt.Sprintf("%d", tmpl.Generation),
				"lynq.sh/hubId":                         registry.Name,
				lynqv1.AnnotationRolloutUpdateStartTime: time.Now().Format(time.RFC3339Nano),
				// Pending until recordRolloutCompletion sees the node Ready for this spec.
				lynqv1.AnnotationRolloutCompletedGeneration: "",
			},
		},
		Spec: *renderedSpec,
	}

	// Set UID and TemplateRef
	node.Spec.UID = row.UID
	node.Spec.TemplateRef = tmpl.Name

	// Set owner reference
	if err := ctrl.SetControllerReference(registry, node, r.Scheme); err != nil {
		return fmt.Errorf("failed to set owner reference: %w", err)
	}

	logger.Info("Creating LynqNode", "node", node.Name, "uid", row.UID, "template", tmpl.Name)
	return r.Create(ctx, node)
}

// shouldUpdateLynqNode checks if a node needs to be updated based on data changes or template changes.
// templateMap is a pre-built cache of templates keyed by name, avoiding per-node API calls.
func (r *LynqHubReconciler) shouldUpdateLynqNode(_ context.Context, _ *lynqv1.LynqHub, node *lynqv1.LynqNode, row datasource.NodeRow, templateMap map[string]*lynqv1.LynqForm) bool {
	// Check if stored data differs from current row data
	storedHostOrURL := node.Annotations["lynq.sh/hostOrUrl"]
	storedActivate := node.Annotations["lynq.sh/activate"]
	storedExtraJSON := node.Annotations["lynq.sh/extra"]

	if storedHostOrURL != row.HostOrURL || storedActivate != row.Activate {
		return true
	}

	// Compare extra values
	currentExtraJSON, err := json.Marshal(row.Extra)
	if err != nil {
		// If can't marshal, assume changed
		return true
	}

	if storedExtraJSON != string(currentExtraJSON) {
		return true
	}

	// Check if template has been updated using pre-cached template map
	tmpl, ok := templateMap[node.Spec.TemplateRef]
	if !ok {
		// Template not found in cache, assume update is needed
		return true
	}

	// Compare template generation
	storedTemplateGeneration := node.Annotations["lynq.sh/template-generation"]
	currentTemplateGeneration := fmt.Sprintf("%d", tmpl.Generation)

	return storedTemplateGeneration != currentTemplateGeneration
}

// staleTargetNamespaces returns, by resource ID, the namespace each resource's object was applied
// to, for each resource whose stored targetNamespace is still a template. LynqNodes written before
// ResolveResource rendered targetNamespace store the template, and the LynqNode controller looks
// their objects up there.
//
// The stored template is rendered with the node's own stored variables, exactly as the LynqNode
// controller rendered metadata.namespace when it applied the object. So the repair names where the
// object already is: it neither moves it nor brings in a LynqForm or row change ahead of maxSkew
// (those reach the node through the admitted update). A stored value is eligible only if it
// matches the form's template, since row values can also contain template delimiters.
func staleTargetNamespaces(node *lynqv1.LynqNode, form *lynqv1.LynqForm) map[string]string {
	var candidates []lynqv1.TResource
	for _, res := range render.Resources(&node.Spec) {
		if strings.Contains(res.TargetNamespace, "{{") {
			candidates = append(candidates, res)
		}
	}
	if len(candidates) == 0 {
		return nil
	}
	namespaces := make(map[string]string, len(candidates))
	for _, res := range formResources(form) {
		namespaces[res.ID] = res.TargetNamespace
	}
	vars, err := nodeTemplateVariables(node)
	if err != nil {
		return nil
	}
	stale := make(map[string]string)
	for _, res := range candidates {
		source := namespaces[res.ID]
		if source != res.TargetNamespace {
			continue
		}
		ns, ok := render.TargetNamespace(template.SharedEngine(), source, vars)
		if !ok || ns == res.TargetNamespace || strings.Contains(ns, "{{") {
			continue
		}
		stale[res.ID] = ns
	}
	return stale
}

// repairTargetNamespaces writes the rendered targetNamespace into the LynqNode spec, and nothing
// else. It is not an update of the node (same row, same template generation), so it takes no
// maxSkew slot and leaves the rollout annotations alone. The nodes it repairs are not Ready
// because of the stale namespace, and they would hold every slot a repair needed.
func (r *LynqHubReconciler) repairTargetNamespaces(ctx context.Context, node *lynqv1.LynqNode, form *lynqv1.LynqForm) (bool, error) {
	wrote := false
	err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		// Uncached, like the hub's other node writes: a retry after a conflict must see the new
		// resourceVersion.
		latest := &lynqv1.LynqNode{}
		if err := r.uncachedReader().Get(ctx, client.ObjectKeyFromObject(node), latest); err != nil {
			return err
		}
		if !latest.DeletionTimestamp.IsZero() {
			// Being deleted: its finalizer cleanup reads this spec, and the write would be wasted.
			return nil
		}
		// Computed from the node as read now: its stored values may have moved since this pass's copy.
		stale := staleTargetNamespaces(latest, form)
		changed := false
		for _, list := range resourceLists(&latest.Spec) {
			for i := range *list {
				res := &(*list)[i]
				if ns, ok := stale[res.ID]; ok {
					res.TargetNamespace = ns
					changed = true
				}
			}
		}
		if !changed {
			return nil
		}
		if err := r.Update(ctx, latest); err != nil {
			return err
		}
		wrote = true
		return nil
	})
	return wrote, err
}

// resourceLists are the resource slices of a LynqNode spec, to change resources in place.
func resourceLists(spec *lynqv1.LynqNodeSpec) []*[]lynqv1.TResource {
	return []*[]lynqv1.TResource{
		&spec.ServiceAccounts, &spec.Deployments, &spec.StatefulSets, &spec.DaemonSets,
		&spec.Services, &spec.Ingresses, &spec.ConfigMaps, &spec.Secrets,
		&spec.PersistentVolumeClaims, &spec.Jobs, &spec.CronJobs, &spec.PodDisruptionBudgets,
		&spec.NetworkPolicies, &spec.HorizontalPodAutoscalers, &spec.Namespaces, &spec.Manifests,
	}
}

// updateLynqNode updates an existing LynqNode CR with new data from database
func (r *LynqHubReconciler) updateLynqNode(ctx context.Context, registry *lynqv1.LynqHub, tmpl *lynqv1.LynqForm, node *lynqv1.LynqNode, row datasource.NodeRow) error {
	logger := log.FromContext(ctx)

	// Check what triggered the update
	oldTemplateGeneration := node.Annotations["lynq.sh/template-generation"]
	newTemplateGeneration := fmt.Sprintf("%d", tmpl.Generation)
	templateChanged := oldTemplateGeneration != newTemplateGeneration
	dataChanged := node.Annotations["lynq.sh/hostOrUrl"] != row.HostOrURL ||
		node.Annotations["lynq.sh/activate"] != row.Activate

	// 1. Build template variables with new data
	vars := render.HubVariables(row.UID, row.HostOrURL, row.Activate, row.Extra, registry.Name, tmpl.Name)

	// 2. Render all template resources
	renderedSpec, err := r.renderAllTemplateResources(tmpl, vars)
	if err != nil {
		logger.Error(err, "Failed to render template resources", "node", row.UID)
		r.Recorder.Eventf(registry, corev1.EventTypeWarning, "TemplateRenderFailed",
			"Failed to render template for node %s: %v", row.UID, err)
		return fmt.Errorf("failed to render template: %w", err)
	}

	// 4. Marshal extra values to JSON for annotation
	extraJSON, err := json.Marshal(row.Extra)
	if err != nil {
		logger.Error(err, "Failed to marshal extra values", "node", row.UID)
		extraJSON = []byte("{}")
	}

	totalResources, details := resourceEventSummary(renderedSpec)

	// 6. Retry update on conflict (handles concurrent modifications by LynqNode controller)
	if err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		// Get the latest version of the LynqNode
		latest := &lynqv1.LynqNode{}
		if err := r.uncachedReader().Get(ctx, client.ObjectKeyFromObject(node), latest); err != nil {
			return err
		}

		// Update LynqNode annotations and spec with latest version
		if latest.Annotations == nil {
			latest.Annotations = make(map[string]string)
		}
		// Judged on the uncached read, so a cache that has not seen an earlier update cannot
		// reset the marker of a rollout that update already started.
		startsRollout := latest.Annotations[lynqv1.AnnotationTemplateGeneration] != newTemplateGeneration
		latest.Annotations["lynq.sh/hostOrUrl"] = row.HostOrURL
		latest.Annotations["lynq.sh/activate"] = row.Activate
		latest.Annotations["lynq.sh/extra"] = string(extraJSON)
		latest.Annotations[lynqv1.AnnotationTemplateGeneration] = newTemplateGeneration
		latest.Annotations["lynq.sh/hubId"] = registry.Name
		// Update rollout start time for progress deadline tracking. Every update moves it, data-only
		// ones included: the maxSkew count's safety margin reads it.
		latest.Annotations[lynqv1.AnnotationRolloutUpdateStartTime] = time.Now().Format(time.RFC3339Nano)
		// A new template generation is a LynqForm rollout, which has not completed yet whatever the
		// previous one did. Reset in the same write so an earlier completion can never exempt it
		// from the deadline. A data-only update (row values, same generation) is not a rollout:
		// it leaves the marker alone, and its failures surface as a failed LynqNode instead.
		if startsRollout {
			latest.Annotations[lynqv1.AnnotationRolloutCompletedGeneration] = ""
		}

		// Update spec with newly rendered resources
		latest.Spec = *renderedSpec
		latest.Spec.UID = row.UID
		latest.Spec.TemplateRef = tmpl.Name

		// Perform the update with the latest version
		return r.Update(ctx, latest)
	}); err != nil {
		return err
	}

	// 7. Emit detailed events based on what changed (only after successful update)
	if templateChanged {
		// Template changed - emit detailed Applied event
		resourceDetails := strings.Join(details, " ")
		if totalResources > 0 {
			resourceDetails = fmt.Sprint(details)
		}
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "TemplateApplied",
			"Applying LynqForm '%s' changes (generation: %s -> %s). "+
				"Total %d resources will be reconciled: %s. "+
				"Hub: %s, UID: %s",
			tmpl.Name, oldTemplateGeneration, newTemplateGeneration,
			totalResources, resourceDetails,
			registry.Name, row.UID)

		logger.V(1).Info("Applying template changes to LynqNode",
			"node", node.Name,
			"template", tmpl.Name,
			"oldGeneration", oldTemplateGeneration,
			"newGeneration", newTemplateGeneration,
			"totalResources", totalResources)
	} else if dataChanged {
		// Only data changed
		r.Recorder.Eventf(node, corev1.EventTypeNormal, "DataUpdated",
			"LynqNode data updated from registry '%s'. "+
				"Total %d resources may be affected. "+
				"Template: %s (generation: %s)",
			registry.Name, totalResources,
			tmpl.Name, newTemplateGeneration)

		logger.V(1).Info("Updating LynqNode data",
			"node", node.Name,
			"template", tmpl.Name,
			"totalResources", totalResources)
	}
	// Note: Extra value changes don't need an event - the update is sufficient
	// and logging at DEBUG level to reduce noise

	return nil
}

// existingNodeOutcome is what syncExistingNode did with a node that already exists.
type existingNodeOutcome int

const (
	existingNodeUnchanged existingNodeOutcome = iota
	existingNodeUpdated
	existingNodeThrottled
)

// syncExistingNode brings an existing LynqNode up to date with its row and template. An update
// is made only when admit allows it (maxSkew); a node that needs no update gets its completed
// update recorded, once. A failed update is logged and reported as unchanged.
func (r *LynqHubReconciler) syncExistingNode(
	ctx context.Context,
	registry *lynqv1.LynqHub,
	tmpl *lynqv1.LynqForm,
	node *lynqv1.LynqNode,
	row datasource.NodeRow,
	templateMap map[string]*lynqv1.LynqForm,
	admit func() bool,
) existingNodeOutcome {
	logger := log.FromContext(ctx)

	needsUpdate := r.shouldUpdateLynqNode(ctx, registry, node, row, templateMap)
	updateFailed := false
	if needsUpdate && admit() {
		// The update rewrites the whole spec, a stale targetNamespace included.
		err := r.updateLynqNode(ctx, registry, tmpl, node, row)
		if err == nil {
			return existingNodeUpdated
		}
		logger.Error(err, "Failed to update LynqNode", "template", tmpl.Name, "uid", row.UID)
		updateFailed = true
	}

	// No update this pass: not needed, throttled, or failed. A stale targetNamespace is repaired
	// regardless: stale nodes hold the maxSkew slots their own updates would wait for.
	repaired := false
	if len(staleTargetNamespaces(node, tmpl)) > 0 {
		wrote, err := r.repairTargetNamespaces(ctx, node, tmpl)
		if err != nil {
			logger.Error(err, "Failed to repair targetNamespace", "node", node.Name)
		}
		repaired = wrote
	}
	if updateFailed {
		return existingNodeUnchanged
	}
	if needsUpdate {
		return existingNodeThrottled
	}
	// The completion mark reads the node; after a repair this pass's copy is out of date.
	if !repaired && needsRolloutCompletionMark(node, tmpl) {
		if err := r.recordRolloutCompletion(ctx, node); err != nil {
			logger.Error(err, "Failed to record rollout completion", "node", node.Name)
		}
	}
	return existingNodeUnchanged
}

// needsRolloutCompletionMark reports whether the node completed its current update and the
// completion is not recorded yet. True at most once per update: the mark it leads to makes it
// false, and only the next update (which resets the mark) makes it true again.
func needsRolloutCompletionMark(node *lynqv1.LynqNode, tmpl *lynqv1.LynqForm) bool {
	if !node.DeletionTimestamp.IsZero() {
		// Being deleted: there is no rollout left to complete, and the write would be wasted.
		return false
	}
	completed, pending := node.Annotations[lynqv1.AnnotationRolloutCompletedGeneration]
	if !pending {
		// Created before the marker existed; updateCompleted already treats it as completed.
		return false
	}
	generation := node.Annotations[lynqv1.AnnotationTemplateGeneration]
	return generation == fmt.Sprintf("%d", tmpl.Generation) &&
		completed != generation &&
		reachedReadyForCurrentSpec(node)
}

// recordRolloutCompletion records on the node that its current update completed, so
// rollout.progressDeadlineSeconds never times a later regression of it — durably, so a restart
// or leader change cannot either.
//
// observed is the (cached) node seen Ready for its current spec. The mark is written only if the
// node still carries that same update — same spec generation, update stamp and template
// generation — and is not being deleted, so a completion is never recorded against an update it
// did not observe. The write
// touches metadata only: it does not move the LynqNode's generation, and the hub's own
// GenerationChangedPredicate filters the watch event it causes.
func (r *LynqHubReconciler) recordRolloutCompletion(ctx context.Context, observed *lynqv1.LynqNode) error {
	generation := observed.Annotations[lynqv1.AnnotationTemplateGeneration]
	return retry.RetryOnConflict(retry.DefaultRetry, func() error {
		latest := &lynqv1.LynqNode{}
		if err := r.uncachedReader().Get(ctx, client.ObjectKeyFromObject(observed), latest); err != nil {
			return err
		}
		if !latest.DeletionTimestamp.IsZero() {
			return nil
		}
		if latest.Generation != observed.Generation ||
			latest.Annotations[lynqv1.AnnotationTemplateGeneration] != generation ||
			latest.Annotations[lynqv1.AnnotationRolloutUpdateStartTime] != observed.Annotations[lynqv1.AnnotationRolloutUpdateStartTime] {
			return nil // updated since the observation; the next sync judges the new update
		}
		if latest.Annotations[lynqv1.AnnotationRolloutCompletedGeneration] == generation {
			return nil
		}
		latest.Annotations[lynqv1.AnnotationRolloutCompletedGeneration] = generation
		return r.Update(ctx, latest)
	})
}

// getExistingLynqNodes lists LynqNode CRs managed by this registry
func (r *LynqHubReconciler) getExistingLynqNodes(ctx context.Context, registry *lynqv1.LynqHub) (*lynqv1.LynqNodeList, error) {
	nodeList := &lynqv1.LynqNodeList{}
	if err := r.List(ctx, nodeList, client.InNamespace(registry.Namespace), client.MatchingLabels{
		"lynq.sh/hub": registry.Name,
	}); err != nil {
		return nil, err
	}
	return nodeList, nil
}

// countNodeStatusFromList counts ready/failed from an already-fetched node list (no API call).
//
// Nodes are classified by classifyNode. A progressing node — rolling out, recovering from a
// regression, or not reconciled yet — is in neither count: status.failed (and hub_failed) must
// only move when a node needs an operator, or every spot drain pages through HubNodesFailure.
func countNodeStatusFromList(nodes *lynqv1.LynqNodeList) (int32, int32) {
	var ready, failed int32
	for i := range nodes.Items {
		switch classifyNode(&nodes.Items[i]) {
		case nodeHealthReady:
			ready++
		case nodeHealthFailed:
			failed++
		}
	}
	return ready, failed
}

// updateStatus updates LynqHub status with retry on conflict
func (r *LynqHubReconciler) updateStatus(ctx context.Context, registry *lynqv1.LynqHub, referencingTemplates, desired, ready, failed int32, synced bool) {
	logger := log.FromContext(ctx)

	// Retry status update on conflict
	err := retry.RetryOnConflict(retry.DefaultRetry, func() error {
		// Get the latest version of the registry
		key := client.ObjectKeyFromObject(registry)
		latest := &lynqv1.LynqHub{}
		if err := r.Get(ctx, key, latest); err != nil {
			return err
		}

		// Snapshot status before modifications to detect no-op writes
		statusBefore := latest.Status.DeepCopy()

		// Update status fields
		if synced {
			latest.Status.ReferencingTemplates = referencingTemplates
			latest.Status.Desired = desired
			latest.Status.Ready = ready
			latest.Status.Failed = failed
			latest.Status.ObservedGeneration = latest.Generation
		}
		metrics.HubDesired.WithLabelValues(registry.Name, registry.Namespace).Set(float64(latest.Status.Desired))
		metrics.HubReady.WithLabelValues(registry.Name, registry.Namespace).Set(float64(latest.Status.Ready))
		metrics.HubFailed.WithLabelValues(registry.Name, registry.Namespace).Set(float64(latest.Status.Failed))

		// Prepare condition — use meta.SetStatusCondition to preserve LastTransitionTime
		conditionStatus := metav1.ConditionTrue
		if !synced {
			conditionStatus = metav1.ConditionFalse
		}
		condition := metav1.Condition{
			Type:    "Ready",
			Status:  conditionStatus,
			Reason:  "DatabaseConnected",
			Message: "Successfully connected to database and queried node data",
		}
		if !synced {
			condition.Reason = "DatabaseConnectionFailed"
			condition.Message = "Failed to connect to database or query node data"
		}

		// Use meta.SetStatusCondition which correctly preserves LastTransitionTime
		// when the condition status hasn't changed (per K8s API conventions)
		meta.SetStatusCondition(&latest.Status.Conditions, condition)

		// Skip write if status is unchanged (compare full status struct)
		if apiequality.Semantic.DeepEqual(statusBefore, &latest.Status) {
			return nil
		}

		// Update status subresource
		return r.Status().Update(ctx, latest)
	})

	if err != nil {
		logger.Error(err, "Failed to update LynqHub status after retries")
	}
}

// cleanupRetainResources handles DeletionPolicy.Retain resources when Hub is deleted
func (r *LynqHubReconciler) cleanupRetainResources(ctx context.Context, registry *lynqv1.LynqHub) error {
	logger := log.FromContext(ctx)

	// Get all nodes managed by this registry
	nodes, err := r.getExistingLynqNodes(ctx, registry)
	if err != nil {
		return fmt.Errorf("failed to list nodes: %w", err)
	}

	logger.Info("Cleaning up retain resources", "hub", registry.Name, "nodeCount", len(nodes.Items))

	// For each node, process Retain resources
	for _, node := range nodes.Items {
		if err := r.processRetainResourcesForLynqNode(ctx, &node); err != nil {
			logger.Error(err, "Failed to process retain resources for node", "node", node.Name)
			// Continue with other nodes even if one fails
			r.Recorder.Eventf(registry, corev1.EventTypeWarning, "RetainResourceProcessFailed",
				"Failed to process retain resources for node %s: %v", node.Name, err)
		}
	}

	logger.Info("Cleanup complete for retain resources", "hub", registry.Name)
	return nil
}

// processRetainResourcesForLynqNode removes ownerReferences from Retain resources
//
//nolint:unparam // error return kept for future resource cleanup error handling
func (r *LynqHubReconciler) processRetainResourcesForLynqNode(ctx context.Context, node *lynqv1.LynqNode) error {
	logger := log.FromContext(ctx)

	// Collect all resources with DeletionPolicy.Retain
	allResources := []lynqv1.TResource{}
	allResources = append(allResources, node.Spec.ServiceAccounts...)
	allResources = append(allResources, node.Spec.Deployments...)
	allResources = append(allResources, node.Spec.StatefulSets...)
	allResources = append(allResources, node.Spec.DaemonSets...)
	allResources = append(allResources, node.Spec.Services...)
	allResources = append(allResources, node.Spec.Ingresses...)
	allResources = append(allResources, node.Spec.ConfigMaps...)
	allResources = append(allResources, node.Spec.Secrets...)
	allResources = append(allResources, node.Spec.PersistentVolumeClaims...)
	allResources = append(allResources, node.Spec.Jobs...)
	allResources = append(allResources, node.Spec.CronJobs...)
	allResources = append(allResources, node.Spec.PodDisruptionBudgets...)
	allResources = append(allResources, node.Spec.NetworkPolicies...)
	allResources = append(allResources, node.Spec.HorizontalPodAutoscalers...)
	allResources = append(allResources, node.Spec.Namespaces...)
	allResources = append(allResources, node.Spec.Manifests...)

	// Process each resource with Retain policy
	for _, resource := range allResources {
		if resource.DeletionPolicy != lynqv1.DeletionPolicyRetain {
			continue
		}

		logger.Info("Processing retain resource", "node", node.Name, "resourceId", resource.ID, "name", resource.NameTemplate)

		// Get the resource from cluster
		obj := resource.Spec.DeepCopy()
		obj.SetName(resource.NameTemplate)
		// All resources are in the same namespace as the LynqNode CR
		obj.SetNamespace(node.Namespace)

		key := client.ObjectKey{
			Name:      obj.GetName(),
			Namespace: obj.GetNamespace(),
		}

		if err := r.Get(ctx, key, obj); err != nil {
			if errors.IsNotFound(err) {
				logger.Info("Retain resource not found, skipping", "name", key.Name, "namespace", key.Namespace)
				continue
			}
			logger.Error(err, "Failed to get retain resource", "name", key.Name, "namespace", key.Namespace)
			continue
		}

		// Remove ownerReferences that point to this node
		ownerRefs := obj.GetOwnerReferences()
		newOwnerRefs := []metav1.OwnerReference{}
		for _, ref := range ownerRefs {
			if ref.UID != node.UID {
				newOwnerRefs = append(newOwnerRefs, ref)
			}
		}

		if len(newOwnerRefs) != len(ownerRefs) {
			obj.SetOwnerReferences(newOwnerRefs)
			if err := r.Update(ctx, obj); err != nil {
				logger.Error(err, "Failed to remove ownerReference from retain resource", "name", key.Name, "namespace", key.Namespace)
				continue
			}
			logger.Info("Removed ownerReference from retain resource", "name", key.Name, "namespace", key.Namespace)
			r.Recorder.Eventf(node, corev1.EventTypeNormal, "RetainResourcePreserved",
				"Removed ownerReference from resource %s (policy=Retain)", resource.ID)
		}
	}

	return nil
}

// containsString checks if a string is in a slice
func containsString(slice []string, str string) bool {
	for _, item := range slice {
		if item == str {
			return true
		}
	}
	return false
}

// removeString removes a string from a slice
func removeString(slice []string, str string) []string {
	result := []string{}
	for _, item := range slice {
		if item != str {
			result = append(result, item)
		}
	}
	return result
}

// safetyMarginDuration is the minimum time we consider a node as "updating" after it starts updating.
// This covers the StatusManager batch delay (up to 1 second) plus a small safety buffer.
const safetyMarginDuration = 2 * time.Second

// updatingNodes returns the nodes holding a slot for this template generation.
func (r *LynqHubReconciler) updatingNodes(ctx context.Context, nodes []*lynqv1.LynqNode, targetGen int64) map[string]types.UID {
	holders := make(map[string]types.UID)
	targetGeneration := fmt.Sprintf("%d", targetGen)

	for _, node := range nodes {
		nodeGeneration := node.Annotations[lynqv1.AnnotationTemplateGeneration]
		if nodeGeneration != targetGeneration {
			continue
		}

		// Failed and recovering nodes hold slots, as do nodes whose status could still lag the write.
		if classifyNode(node) != nodeHealthReady || node.Status.ObservedGeneration != node.Generation {
			holders[node.Name] = node.UID
			continue
		}
		if start, err := time.Parse(time.RFC3339, node.Annotations[lynqv1.AnnotationRolloutUpdateStartTime]); err == nil &&
			time.Since(start) < safetyMarginDuration {
			holders[node.Name] = node.UID
			continue
		}

		// Only an unfinished rollout needs a live workload check to confirm the Ready status.
		if node.Annotations[lynqv1.AnnotationRolloutCompletedGeneration] != nodeGeneration &&
			!r.isNodeResourcesActuallyReady(ctx, node) {
			holders[node.Name] = node.UID
		}
	}
	return holders
}

// isNodeResourcesActuallyReady confirms workload readiness uncached, since an informer could
// still show the Ready workload from before the current update.
func (r *LynqHubReconciler) isNodeResourcesActuallyReady(ctx context.Context, node *lynqv1.LynqNode) bool {
	checker := readiness.NewChecker()
	for _, appliedResource := range node.Status.AppliedResources {
		kind, namespace, name := parseAppliedResource(appliedResource)
		switch kind {
		case resourceKindDeployment, "StatefulSet", "DaemonSet":
			if name == "" {
				continue
			}
			if namespace == "" {
				namespace = node.Namespace
			}
			workload := &unstructured.Unstructured{}
			workload.SetGroupVersionKind(appsv1.SchemeGroupVersion.WithKind(kind))
			if err := r.uncachedReader().Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, workload); err != nil {
				return false
			}
			if !checker.IsReady(workload) {
				return false
			}
		}
	}
	return true
}

// parseAppliedResource parses the applied resource key format: "kind/namespace/name@id"
// Returns kind, namespace, name
func parseAppliedResource(key string) (kind, namespace, name string) {
	// Format: "kind/namespace/name@id"
	// Example: "Deployment/default/myapp@app-deployment"

	// Remove the @id suffix if present
	atIdx := strings.LastIndex(key, "@")
	if atIdx != -1 {
		key = key[:atIdx]
	}

	parts := strings.SplitN(key, "/", 3)
	if len(parts) < 2 {
		return "", "", ""
	}

	kind = parts[0]
	if len(parts) == 2 {
		// Format: "kind/name" (namespace is empty)
		name = parts[1]
		return kind, "", name
	}
	// Format: "kind/namespace/name"
	namespace = parts[1]
	name = parts[2]
	return kind, namespace, name
}

// rolloutSkewCounter lazily reads one hub-wide APIReader snapshot per sync. A timed requeue
// or form watch can run before the informer sees the previous sync's writes. The caller tracks
// new slots acquired after the snapshot, which enforces the limit for one active reconciler.
type rolloutSkewCounter struct {
	reconciler  *LynqHubReconciler
	hub         *lynqv1.LynqHub
	nodesByForm map[string][]*lynqv1.LynqNode
	listErr     error
	updating    map[string]map[string]types.UID
}

func newRolloutSkewCounter(r *LynqHubReconciler, hub *lynqv1.LynqHub) *rolloutSkewCounter {
	return &rolloutSkewCounter{
		reconciler: r,
		hub:        hub,
		updating:   make(map[string]map[string]types.UID),
	}
}

func (c *rolloutSkewCounter) count(ctx context.Context, tmpl *lynqv1.LynqForm) int32 {
	count, _ := c.slots(ctx, tmpl)
	return count
}

// slots returns the count and slot holders for a form. A failed snapshot denies admission for
// all limited forms, including slot reuse.
func (c *rolloutSkewCounter) slots(ctx context.Context, tmpl *lynqv1.LynqForm) (int32, map[string]types.UID) {
	if tmpl.Spec.Rollout == nil || tmpl.Spec.Rollout.MaxSkew == 0 {
		return 0, nil
	}
	if c.nodesByForm == nil {
		c.loadNodes(ctx)
	}
	if c.listErr != nil {
		return tmpl.Spec.Rollout.MaxSkew, nil
	}
	holders, ok := c.updating[tmpl.Name]
	if !ok {
		holders = c.reconciler.updatingNodes(ctx, c.nodesByForm[tmpl.Name], tmpl.Generation)
		c.updating[tmpl.Name] = holders
	}
	return int32(len(holders)), holders
}

func (c *rolloutSkewCounter) loadNodes(ctx context.Context) {
	c.nodesByForm = make(map[string][]*lynqv1.LynqNode)
	nodeList := &lynqv1.LynqNodeList{}
	c.listErr = c.reconciler.uncachedReader().List(ctx, nodeList,
		client.InNamespace(c.hub.Namespace),
		client.MatchingLabels{"lynq.sh/hub": c.hub.Name},
	)
	if c.listErr != nil {
		log.FromContext(ctx).Error(c.listErr, "Failed to read nodes for rollout skew check, denying further updates this sync")
		return
	}
	for i := range nodeList.Items {
		node := &nodeList.Items[i]
		c.nodesByForm[node.Spec.TemplateRef] = append(c.nodesByForm[node.Spec.TemplateRef], node)
	}
}

// canUpdateNodeWithPrecount uses the count from rolloutSkewCounter, obtained once per template
// per Reconcile.
//
// Recomputing it per desired node was both wasteful and, now that the count comes from the API
// server, would issue one LIST per desired node: in production that shape was 360 desired x 120
// nodes = 43,200 scans plus a workload GET each, on every 30s sync.
//
// Memoizing is safe because the count is a point-in-time admission snapshot. Updates made later
// in the same loop are tracked by the caller's additionalUpdates counter, so the pair still
// enforces maxSkew exactly.
func canUpdateNodeWithPrecount(tmpl *lynqv1.LynqForm, updatingCount, additionalUpdates int32) bool {
	if tmpl.Spec.Rollout == nil || tmpl.Spec.Rollout.MaxSkew == 0 {
		return true
	}

	// Add the nodes we've updated in THIS pass, which the snapshot above cannot include
	totalUpdating := updatingCount + additionalUpdates

	return totalUpdating < tmpl.Spec.Rollout.MaxSkew
}

// SetupWithManager sets up the controller with the Manager.
func (r *LynqHubReconciler) SetupWithManager(mgr ctrl.Manager, concurrency int) error {
	return ctrl.NewControllerManagedBy(mgr).
		For(&lynqv1.LynqHub{}, builder.WithPredicates(hubPredicate())).
		Owns(&lynqv1.LynqNode{}, builder.WithPredicates(predicate.GenerationChangedPredicate{})).
		// Watch LynqForms to re-sync nodes when template changes
		Watches(&lynqv1.LynqForm{}, handler.EnqueueRequestsFromMapFunc(r.findRegistryForTemplate),
			builder.WithPredicates(hubFormPredicate())).
		Named("lynqhub").
		WithOptions(controller.Options{
			MaxConcurrentReconciles: concurrency,
		}).
		Complete(r)
}

func hubPredicate() predicate.Funcs {
	return predicate.Funcs{
		UpdateFunc: func(e event.UpdateEvent) bool {
			oldHub := e.ObjectOld
			newHub := e.ObjectNew
			return oldHub.GetGeneration() != newHub.GetGeneration() ||
				(oldHub.GetDeletionTimestamp().IsZero() && !newHub.GetDeletionTimestamp().IsZero()) ||
				containsString(oldHub.GetFinalizers(), FinalizerLynqHub) != containsString(newHub.GetFinalizers(), FinalizerLynqHub)
		},
		GenericFunc: func(event.GenericEvent) bool { return false },
	}
}

func hubFormPredicate() predicate.Funcs {
	return predicate.Funcs{
		UpdateFunc:  predicate.GenerationChangedPredicate{}.Update,
		GenericFunc: func(event.GenericEvent) bool { return false },
	}
}

// findRegistryForTemplate maps a LynqForm to its LynqHub for watch events
func (r *LynqHubReconciler) findRegistryForTemplate(ctx context.Context, obj client.Object) []reconcile.Request {
	tmpl := obj.(*lynqv1.LynqForm)

	// Return a reconcile request for the hub referenced by this template
	return []reconcile.Request{
		{
			NamespacedName: types.NamespacedName{
				Name:      tmpl.Spec.HubID,
				Namespace: tmpl.Namespace,
			},
		},
	}
}
