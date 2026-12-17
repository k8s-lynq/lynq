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
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/tools/record"
	"k8s.io/client-go/util/retry"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/builder"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller"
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

	desired := r.desiredNodes(registry, templates, nodeRows)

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

	// Track nodes updated in THIS reconcile iteration per template
	// This is critical for maxSkew enforcement because templateNodes snapshot doesn't reflect
	// updates made within this loop iteration
	updatedInThisIteration := make(map[string]int32)

	// Memoize the per-template "currently updating" count for the duration of this Reconcile.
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
			admit := func() bool {
				return canUpdateNodeWithPrecount(tmpl, skew.count(ctx, tmpl), updatedInThisIteration[tmpl.Name])
			}
			switch r.syncExistingNode(ctx, registry, tmpl, existingLynqNode, desired.Row, templateMap, admit) {
			case existingNodeUpdated:
				updatedInThisIteration[tmpl.Name]++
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

	// Delete nodes no longer in desired set
	// This handles:
	// 1. Rows deleted from database
	// 2. Rows with activate=false
	// 3. Templates deleted/changed
	inactiveUIDs := make(map[string]struct{}, len(queryResult.InactiveUIDs))
	for _, uid := range queryResult.InactiveUIDs {
		inactiveUIDs[uid] = struct{}{}
	}
	deletedCount := 0
	for key, node := range existing {
		if _, stillExists := desired[key]; !stillExists {
			reason := nodeDeleteReason(key.TemplateName, key.UID, templateMap, inactiveUIDs)

			logger.Info("Deleting LynqNode (no longer in desired set)",
				"node", node.Name,
				"template", key.TemplateName,
				"uid", key.UID,
				"reason", reason)

			// Emit detailed deletion event
			r.Recorder.Eventf(registry, corev1.EventTypeNormal, "NodeDeleting",
				"Deleting LynqNode '%s' (template: %s, uid: %s, reason: %s)",
				node.Name, key.TemplateName, key.UID, reason)

			if err := r.deleteLynqNodeWithReason(ctx, node, reason); err != nil {
				if !errors.IsNotFound(err) {
					logger.Error(err, "Failed to delete LynqNode", "node", node.Name, "template", key.TemplateName, "uid", key.UID)
					r.Recorder.Eventf(registry, corev1.EventTypeWarning, "NodeDeletionFailed",
						"Failed to delete LynqNode '%s': %v", node.Name, err)
				}
			} else {
				deletedCount++
				r.Recorder.Eventf(registry, corev1.EventTypeNormal, "NodeDeleted",
					"Successfully deleted LynqNode '%s' (template: %s, uid: %s, reason: %s)",
					node.Name, key.TemplateName, key.UID, reason)
			}
		}
	}

	if deletedCount > 0 {
		logger.Info("Garbage collection completed", "deletedNodes", deletedCount)
	}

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

func (r *LynqHubReconciler) desiredNodes(registry *lynqv1.LynqHub, templates []*lynqv1.LynqForm, nodeRows []datasource.NodeRow) map[hubNodeKey]hubDesiredNode {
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
	return desired
}

// nodeDeleteReason says why a LynqNode left the desired set: its LynqForm no longer references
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

	// 5. Count resources by type for detailed event
	resourceCounts := r.countResourcesByType(renderedSpec)
	totalResources := resourceCounts["total"]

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
		resourceDetails := r.formatResourceDetails(resourceCounts)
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

// countResourcesByType counts resources by type in a LynqNodeSpec
func (r *LynqHubReconciler) countResourcesByType(spec *lynqv1.LynqNodeSpec) map[string]int {
	counts := make(map[string]int)
	total := 0

	if len(spec.ServiceAccounts) > 0 {
		counts["ServiceAccounts"] = len(spec.ServiceAccounts)
		total += len(spec.ServiceAccounts)
	}
	if len(spec.Deployments) > 0 {
		counts["Deployments"] = len(spec.Deployments)
		total += len(spec.Deployments)
	}
	if len(spec.StatefulSets) > 0 {
		counts["StatefulSets"] = len(spec.StatefulSets)
		total += len(spec.StatefulSets)
	}
	if len(spec.Services) > 0 {
		counts["Services"] = len(spec.Services)
		total += len(spec.Services)
	}
	if len(spec.Ingresses) > 0 {
		counts["Ingresses"] = len(spec.Ingresses)
		total += len(spec.Ingresses)
	}
	if len(spec.ConfigMaps) > 0 {
		counts["ConfigMaps"] = len(spec.ConfigMaps)
		total += len(spec.ConfigMaps)
	}
	if len(spec.Secrets) > 0 {
		counts["Secrets"] = len(spec.Secrets)
		total += len(spec.Secrets)
	}
	if len(spec.PersistentVolumeClaims) > 0 {
		counts["PVCs"] = len(spec.PersistentVolumeClaims)
		total += len(spec.PersistentVolumeClaims)
	}
	if len(spec.Jobs) > 0 {
		counts["Jobs"] = len(spec.Jobs)
		total += len(spec.Jobs)
	}
	if len(spec.CronJobs) > 0 {
		counts["CronJobs"] = len(spec.CronJobs)
		total += len(spec.CronJobs)
	}
	if len(spec.PodDisruptionBudgets) > 0 {
		counts["PodDisruptionBudgets"] = len(spec.PodDisruptionBudgets)
		total += len(spec.PodDisruptionBudgets)
	}
	if len(spec.NetworkPolicies) > 0 {
		counts["NetworkPolicies"] = len(spec.NetworkPolicies)
		total += len(spec.NetworkPolicies)
	}
	if len(spec.HorizontalPodAutoscalers) > 0 {
		counts["HorizontalPodAutoscalers"] = len(spec.HorizontalPodAutoscalers)
		total += len(spec.HorizontalPodAutoscalers)
	}
	if len(spec.Manifests) > 0 {
		counts["Manifests"] = len(spec.Manifests)
		total += len(spec.Manifests)
	}

	counts["total"] = total
	return counts
}

// formatResourceDetails formats resource counts into a readable string
func (r *LynqHubReconciler) formatResourceDetails(counts map[string]int) string {
	if counts["total"] == 0 {
		return NoResourcesMessage
	}

	var details []string
	if count, ok := counts["ServiceAccounts"]; ok {
		details = append(details, fmt.Sprintf("%d ServiceAccount(s)", count))
	}
	if count, ok := counts["Deployments"]; ok {
		details = append(details, fmt.Sprintf("%d Deployment(s)", count))
	}
	if count, ok := counts["StatefulSets"]; ok {
		details = append(details, fmt.Sprintf("%d StatefulSet(s)", count))
	}
	if count, ok := counts["Services"]; ok {
		details = append(details, fmt.Sprintf("%d Service(s)", count))
	}
	if count, ok := counts["Ingresses"]; ok {
		details = append(details, fmt.Sprintf("%d Ingress(es)", count))
	}
	if count, ok := counts["ConfigMaps"]; ok {
		details = append(details, fmt.Sprintf("%d ConfigMap(s)", count))
	}
	if count, ok := counts["Secrets"]; ok {
		details = append(details, fmt.Sprintf("%d Secret(s)", count))
	}
	if count, ok := counts["PVCs"]; ok {
		details = append(details, fmt.Sprintf("%d PVC(s)", count))
	}
	if count, ok := counts["Jobs"]; ok {
		details = append(details, fmt.Sprintf("%d Job(s)", count))
	}
	if count, ok := counts["CronJobs"]; ok {
		details = append(details, fmt.Sprintf("%d CronJob(s)", count))
	}
	if count, ok := counts["PodDisruptionBudgets"]; ok {
		details = append(details, fmt.Sprintf("%d PodDisruptionBudget(s)", count))
	}
	if count, ok := counts["NetworkPolicies"]; ok {
		details = append(details, fmt.Sprintf("%d NetworkPolicy(ies)", count))
	}
	if count, ok := counts["HorizontalPodAutoscalers"]; ok {
		details = append(details, fmt.Sprintf("%d HorizontalPodAutoscaler(s)", count))
	}
	if count, ok := counts["Manifests"]; ok {
		details = append(details, fmt.Sprintf("%d Manifest(s)", count))
	}

	if len(details) == 0 {
		return NoResourcesMessage
	}

	return fmt.Sprintf("%s", details[0:])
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

// countLynqNodeStatus counts ready and failed nodes (performs a LIST call)
func (r *LynqHubReconciler) countLynqNodeStatus(ctx context.Context, registry *lynqv1.LynqHub) (int32, int32) {
	nodes, err := r.getExistingLynqNodes(ctx, registry)
	if err != nil {
		return 0, 0
	}
	return countNodeStatusFromList(nodes)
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

// countUpdatingNodes counts LynqNodes that are currently updating (updated to target generation but not Ready yet)
// This is used to enforce maxSkew - the maximum number of nodes that can be updating simultaneously
//
// A node is considered "updating" if ANY of the following conditions are true:
// 1. Template generation matches AND Ready condition is False
// 2. Template generation matches AND ObservedGeneration != Generation (controller hasn't reconciled yet)
// 3. Template generation matches AND recently updated (within safety margin) - handles async status updates
// 4. Template generation matches AND actual resources (Deployments, etc.) are not ready - direct cluster check
func (r *LynqHubReconciler) countUpdatingNodes(ctx context.Context, nodes []*lynqv1.LynqNode, targetGen int64) int32 {
	var count int32
	targetGenStr := fmt.Sprintf("%d", targetGen)
	logger := log.FromContext(ctx)

	for _, node := range nodes {
		nodeGen := node.Annotations[lynqv1.AnnotationTemplateGeneration]
		if nodeGen != targetGenStr {
			continue
		}

		// Case 1: Node is not Ready. That includes failed nodes and nodes recovering from a
		// regression: both keep their rollout slot, so a node that cannot recover stalls the
		// rollout instead of letting it march past. The stall is surfaced by the LynqForm
		// rollout status (Phase=Failed), not hidden by releasing the slot.
		if classifyNode(node) != nodeHealthReady {
			count++
			continue
		}

		// Case 2: LynqNode controller hasn't reconciled yet (status is stale)
		// This happens when LynqHub updates the spec but LynqNode controller hasn't processed it yet
		if node.Status.ObservedGeneration != node.Generation {
			count++
			continue
		}

		// Case 3: Recently updated - safety margin for async status updates
		// StatusManager batches updates with up to 1 second delay, so we add a 2 second margin
		if startTimeStr := node.Annotations[lynqv1.AnnotationRolloutUpdateStartTime]; startTimeStr != "" {
			if startTime, err := time.Parse(time.RFC3339, startTimeStr); err == nil {
				if time.Since(startTime) < safetyMarginDuration {
					count++
					continue
				}
			}
		}

		// Case 4: Actual resource readiness check (critical for slow-starting Pods)
		// Even if the LynqNode status says Ready and we're past the safety margin,
		// we still check the actual Deployment/StatefulSet/DaemonSet status in the cluster.
		// This ensures we don't start the next node's update before resources are truly ready.
		if !r.isNodeResourcesActuallyReady(ctx, node) {
			logger.V(1).Info("Node resources not actually ready",
				"lynqnode", node.Name, "namespace", node.Namespace)
			count++
			continue
		}
	}
	return count
}

// isNodeResourcesActuallyReady checks if all resources managed by a LynqNode are actually ready
// by querying the API server directly, bypassing both the LynqNode status and the informer cache.
//
// The cache is not usable here for the same reason it is not usable for the skew count: this runs
// moments after the LynqNode controller applied those workloads, so a cached read can still show
// the pre-update, still-Ready Deployment and release a rollout slot that is in fact occupied.
// This is critical for maxSkew enforcement to ensure we don't start updating the next node
// before the current node's resources (especially Deployments with slow-starting Pods) are truly ready.
//
// This function only checks workload resources (Deployment, StatefulSet, DaemonSet) that have
// pods with potential startup delays. Other resources (ConfigMap, Secret, Service, etc.) are
// trusted to be ready based on the LynqNode status.
func (r *LynqHubReconciler) isNodeResourcesActuallyReady(ctx context.Context, node *lynqv1.LynqNode) bool {
	logger := log.FromContext(ctx)

	// If no applied resources tracked, trust the LynqNode status
	// This can happen for newly created nodes or nodes without workload resources
	if len(node.Status.AppliedResources) == 0 {
		return true
	}

	// Check each applied resource for workload types (Deployment, StatefulSet, DaemonSet)
	// Other resource types (ConfigMap, Secret, Service, etc.) are trusted as ready immediately
	for _, appliedResource := range node.Status.AppliedResources {
		kind, namespace, name := parseAppliedResource(appliedResource)
		if kind == "" || name == "" {
			continue
		}

		// Use the node's namespace if the resource namespace is empty
		if namespace == "" {
			namespace = node.Namespace
		}

		switch kind {
		case resourceKindDeployment:
			var deploy appsv1.Deployment
			if err := r.uncachedReader().Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, &deploy); err != nil {
				if errors.IsNotFound(err) {
					logger.V(1).Info("Deployment not found, considering not ready",
						"deployment", name, "namespace", namespace, "lynqnode", node.Name)
				}
				return false
			}
			if !isDeploymentActuallyReady(&deploy) {
				logger.V(1).Info("Deployment not ready",
					"deployment", name, "namespace", namespace, "lynqnode", node.Name,
					"replicas", deploy.Spec.Replicas,
					"statusReplicas", deploy.Status.Replicas,
					"updatedReplicas", deploy.Status.UpdatedReplicas,
					"readyReplicas", deploy.Status.ReadyReplicas,
					"availableReplicas", deploy.Status.AvailableReplicas)
				return false
			}
		case "StatefulSet":
			var sts appsv1.StatefulSet
			if err := r.uncachedReader().Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, &sts); err != nil {
				if errors.IsNotFound(err) {
					logger.V(1).Info("StatefulSet not found, considering not ready",
						"statefulset", name, "namespace", namespace, "lynqnode", node.Name)
				}
				return false
			}
			if !isStatefulSetActuallyReady(&sts) {
				logger.V(1).Info("StatefulSet not ready",
					"statefulset", name, "namespace", namespace, "lynqnode", node.Name,
					"replicas", sts.Spec.Replicas,
					"updatedReplicas", sts.Status.UpdatedReplicas,
					"readyReplicas", sts.Status.ReadyReplicas)
				return false
			}
		case "DaemonSet":
			var ds appsv1.DaemonSet
			if err := r.uncachedReader().Get(ctx, types.NamespacedName{Namespace: namespace, Name: name}, &ds); err != nil {
				if errors.IsNotFound(err) {
					logger.V(1).Info("DaemonSet not found, considering not ready",
						"daemonset", name, "namespace", namespace, "lynqnode", node.Name)
				}
				return false
			}
			if !isDaemonSetActuallyReady(&ds) {
				logger.V(1).Info("DaemonSet not ready",
					"daemonset", name, "namespace", namespace, "lynqnode", node.Name,
					"desiredNumberScheduled", ds.Status.DesiredNumberScheduled,
					"updatedNumberScheduled", ds.Status.UpdatedNumberScheduled,
					"numberReady", ds.Status.NumberReady)
				return false
			}
		}
		// For other resource types (ConfigMap, Secret, Service, etc.), we trust the LynqNode status
		// as they are typically ready immediately after creation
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

// isDeploymentActuallyReady judges a Deployment read uncached (not from the LynqNode's status,
// which may lag) by readiness.DeploymentRolledOut — the same rule the LynqNode controller uses,
// so a slot is never held by a node that controller reports Ready, or released by one it does not.
func isDeploymentActuallyReady(deploy *appsv1.Deployment) bool {
	replicas := int64(1)
	if deploy.Spec.Replicas != nil {
		replicas = int64(*deploy.Spec.Replicas)
	}
	return readiness.DeploymentRolledOut(readiness.DeploymentCounts{
		Generation:         deploy.Generation,
		ObservedGeneration: deploy.Status.ObservedGeneration,
		Replicas:           replicas,
		StatusReplicas:     int64(deploy.Status.Replicas),
		Updated:            int64(deploy.Status.UpdatedReplicas),
		Ready:              int64(deploy.Status.ReadyReplicas),
		Available:          int64(deploy.Status.AvailableReplicas),
	})
}

// isStatefulSetActuallyReady checks if a StatefulSet is truly ready
func isStatefulSetActuallyReady(sts *appsv1.StatefulSet) bool {
	// Check if controller has observed the latest spec
	if sts.Generation != sts.Status.ObservedGeneration {
		return false
	}

	replicas := int32(1)
	if sts.Spec.Replicas != nil {
		replicas = *sts.Spec.Replicas
	}

	// StatefulSet scaled to 0 is considered not ready
	if replicas == 0 {
		return false
	}

	// All conditions must be met
	return sts.Status.UpdatedReplicas == replicas &&
		sts.Status.ReadyReplicas == replicas &&
		sts.Status.CurrentReplicas == replicas
}

// isDaemonSetActuallyReady checks if a DaemonSet is truly ready
func isDaemonSetActuallyReady(ds *appsv1.DaemonSet) bool {
	// Check if controller has observed the latest spec
	if ds.Generation != ds.Status.ObservedGeneration {
		return false
	}

	// DaemonSet with no nodes to schedule is not ready
	if ds.Status.DesiredNumberScheduled == 0 {
		return false
	}

	// All conditions must be met
	return ds.Status.CurrentNumberScheduled == ds.Status.DesiredNumberScheduled &&
		ds.Status.UpdatedNumberScheduled == ds.Status.DesiredNumberScheduled &&
		ds.Status.NumberReady == ds.Status.DesiredNumberScheduled &&
		ds.Status.NumberAvailable == ds.Status.DesiredNumberScheduled
}

// canUpdateNode checks if we can update/create a node based on the template's maxSkew setting
// Returns true if maxSkew is not configured (unlimited) or if we're under the limit
func (r *LynqHubReconciler) canUpdateNode(ctx context.Context, tmpl *lynqv1.LynqForm, templateNodes []*lynqv1.LynqNode) bool {
	return r.canUpdateNodeWithCount(ctx, tmpl, templateNodes, 0)
}

// canUpdateNodeWithCount checks if we can update/create a node based on the template's maxSkew setting,
// taking into account additional updates made in the current reconcile iteration
// Returns true if maxSkew is not configured (unlimited) or if we're under the limit
func (r *LynqHubReconciler) canUpdateNodeWithCount(ctx context.Context, tmpl *lynqv1.LynqForm, templateNodes []*lynqv1.LynqNode, additionalUpdates int32) bool {
	// No rollout config means unlimited updates (current behavior)
	if tmpl.Spec.Rollout == nil || tmpl.Spec.Rollout.MaxSkew == 0 {
		return true
	}

	// Count nodes that are already updating based on their stored state
	updatingCount := r.countUpdatingNodes(ctx, templateNodes, tmpl.Generation)

	return canUpdateNodeWithPrecount(tmpl, updatingCount, additionalUpdates)
}

// rolloutSkewCounter answers "how many of this template's nodes are mid-update?" for the
// duration of one hub Reconcile.
//
// It reads nodes through the API server, not the informer cache. The cache is not safe for this
// decision: the hub is re-enqueued from several independent sources — the LynqNode watch, the
// LynqHub watch fed by our own status writes, the LynqForm watch, and timed requeues — and only
// the LynqNode watch guarantees that the cache already contains the node update that triggered
// it. Any of the others can start a reconcile whose cached node list predates the update we just
// made, so a node we just moved to the new generation still looks old, is not counted as
// updating, and a second node is admitted past maxSkew. That is exactly the flake seen in the
// "maxSkew strict enforcement with slow-starting Pods" E2E test, where two Deployments began
// rolling 0.2s apart under maxSkew=1.
//
// `updatedInThisIteration` covers updates made later in the same pass; the uncached read covers
// updates made by previous passes that the cache has not caught up with. Together they make the
// admission decision correct for a single active reconciler, which is what leader election
// gives us. It does not fence two simultaneously-active leaders — that would need a durable,
// atomically-acquired reservation, which is deliberately out of scope here.
//
// Cost is confined to rollouts: callers only consult this when a node actually needs creating or
// updating, so a steady-state sync performs no extra reads at all.
type rolloutSkewCounter struct {
	reconciler *LynqHubReconciler
	hub        *lynqv1.LynqHub
	counts     map[string]int32
}

func newRolloutSkewCounter(r *LynqHubReconciler, hub *lynqv1.LynqHub) *rolloutSkewCounter {
	return &rolloutSkewCounter{
		reconciler: r,
		hub:        hub,
		counts:     make(map[string]int32),
	}
}

// count returns how many of the template's nodes are currently updating.
//
// Returns 0 without reading anything when the template has no rollout limit: the result is not
// consulted in that case (canUpdateNodeWithPrecount short-circuits), so the read would be pure
// waste — and this is what keeps steady-state syncs free of uncached reads.
//
// A read failure returns maxSkew, which denies admission. Refusing to start another update
// because we could not establish how many are already running is the safe direction; the next
// sync retries.
func (c *rolloutSkewCounter) count(ctx context.Context, tmpl *lynqv1.LynqForm) int32 {
	if tmpl.Spec.Rollout == nil || tmpl.Spec.Rollout.MaxSkew == 0 {
		return 0
	}
	if cached, ok := c.counts[tmpl.Name]; ok {
		return cached
	}

	nodes, err := c.reconciler.listTemplateNodesUncached(ctx, c.hub, tmpl.Name)
	if err != nil {
		log.FromContext(ctx).Error(err, "Failed to read nodes for rollout skew check, denying further updates this sync",
			"template", tmpl.Name)
		c.counts[tmpl.Name] = tmpl.Spec.Rollout.MaxSkew
		return tmpl.Spec.Rollout.MaxSkew
	}

	count := c.reconciler.countUpdatingNodes(ctx, nodes, tmpl.Generation)
	c.counts[tmpl.Name] = count
	return count
}

// listTemplateNodesUncached reads this template's LynqNodes straight from the API server.
//
// See rolloutSkewCounter for why the informer cache cannot be trusted for the skew decision.
func (r *LynqHubReconciler) listTemplateNodesUncached(ctx context.Context, hub *lynqv1.LynqHub, templateName string) ([]*lynqv1.LynqNode, error) {
	nodeList := &lynqv1.LynqNodeList{}
	if err := r.uncachedReader().List(ctx, nodeList,
		client.InNamespace(hub.Namespace),
		client.MatchingLabels{"lynq.sh/hub": hub.Name},
	); err != nil {
		return nil, err
	}

	nodes := make([]*lynqv1.LynqNode, 0, len(nodeList.Items))
	for i := range nodeList.Items {
		node := &nodeList.Items[i]
		if node.Spec.TemplateRef == templateName {
			nodes = append(nodes, node)
		}
	}
	return nodes, nil
}

// canUpdateNodeWithPrecount is canUpdateNodeWithCount with the "currently updating" count
// supplied by the caller, which rolloutSkewCounter obtains once per template per Reconcile.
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
		For(&lynqv1.LynqHub{}).
		Owns(&lynqv1.LynqNode{}, builder.WithPredicates(predicate.GenerationChangedPredicate{})).
		// Watch LynqForms to re-sync nodes when template changes
		Watches(&lynqv1.LynqForm{}, handler.EnqueueRequestsFromMapFunc(r.findRegistryForTemplate)).
		Named("lynqhub").
		WithOptions(controller.Options{
			MaxConcurrentReconciles: concurrency,
		}).
		Complete(r)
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
