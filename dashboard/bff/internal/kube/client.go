package kube

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
	"k8s.io/client-go/tools/clientcmd"
)

var ErrSecretAccess = errors.New("Secret access is forbidden")

// Lynq CRD GVRs
var (
	LynqHubGVR = schema.GroupVersionResource{
		Group:    "operator.lynq.sh",
		Version:  "v1",
		Resource: "lynqhubs",
	}
	LynqFormGVR = schema.GroupVersionResource{
		Group:    "operator.lynq.sh",
		Version:  "v1",
		Resource: "lynqforms",
	}
	LynqNodeGVR = schema.GroupVersionResource{
		Group:    "operator.lynq.sh",
		Version:  "v1",
		Resource: "lynqnodes",
	}
	// Kubernetes core Events GVR
	EventsGVR = schema.GroupVersionResource{
		Group:    "",
		Version:  "v1",
		Resource: "events",
	}
)

// Client wraps the Kubernetes dynamic client
type Client struct {
	appMode        string
	kubeconfigPath string
	mu             sync.RWMutex
	active         *clusterContext
}

// A context owns its clients and caches for the lifetime of in-flight lookups.
type clusterContext struct {
	dynamic      dynamic.Interface
	discovery    discovery.DiscoveryInterface
	configLoader clientcmd.ClientConfig
	name         string
	gvrCache     map[resourceLookup]gvrCacheEntry
	gvrCacheMu   sync.RWMutex
	orphanMu     sync.Mutex
	orphans      *unstructured.UnstructuredList
	orphansUntil time.Time
}

type resourceLookup struct {
	kind       string
	group      string
	matchGroup bool
}

// gvrCacheEntry holds cached GVR info
type gvrCacheEntry struct {
	GVR        schema.GroupVersionResource
	Namespaced bool
}

// NewClient creates a new Kubernetes client
func NewClient(appMode, kubeconfigPath, contextName string) (*Client, error) {
	var config *rest.Config
	var configLoader clientcmd.ClientConfig
	var currentContext string
	var err error

	if appMode == "cluster" {
		// In-cluster config
		config, err = rest.InClusterConfig()
		if err != nil {
			return nil, fmt.Errorf("failed to get in-cluster config: %w", err)
		}
		currentContext = "in-cluster"
	} else {
		// Local mode - use kubeconfig
		// Priority: flag > KUBECONFIG env > default path
		loadingRules := &clientcmd.ClientConfigLoadingRules{ExplicitPath: kubeconfigPath}
		if kubeconfigPath == "" {
			env := os.Getenv("KUBECONFIG")
			if files := filepath.SplitList(env); len(files) > 1 {
				loadingRules.Precedence = files
			} else if env != "" {
				loadingRules.ExplicitPath = env
			} else {
				loadingRules.ExplicitPath = filepath.Join(os.Getenv("HOME"), ".kube", "config")
			}
		}

		// Load raw config first
		configOverrides := &clientcmd.ConfigOverrides{}
		tempLoader := clientcmd.NewNonInteractiveDeferredLoadingClientConfig(loadingRules, configOverrides)

		rawConfig, err := tempLoader.RawConfig()
		if err != nil {
			return nil, fmt.Errorf("failed to load kubeconfig: %w", err)
		}

		// Determine which context to use
		if contextName != "" {
			// Validate that the specified context exists
			if _, exists := rawConfig.Contexts[contextName]; !exists {
				return nil, fmt.Errorf("context %q not found in kubeconfig", contextName)
			}
			currentContext = contextName
		} else if rawConfig.CurrentContext != "" {
			currentContext = rawConfig.CurrentContext
		}

		// If still no context, return client that can list contexts but not make API calls
		if currentContext == "" {
			return &Client{
				kubeconfigPath: kubeconfigPath,
				appMode:        appMode,
				active:         &clusterContext{configLoader: tempLoader},
			}, nil
		}

		// IMPORTANT: Modify raw config's current-context directly before creating client
		// This ensures the context is used even when kubeconfig has no current-context set
		rawConfig.CurrentContext = currentContext

		// Create client config from the modified raw config
		config, err = clientcmd.NewDefaultClientConfig(rawConfig, &clientcmd.ConfigOverrides{}).ClientConfig()
		if err != nil {
			return nil, fmt.Errorf("failed to get kubeconfig for context %s: %w", currentContext, err)
		}

		// Create config loader for future operations (like listing contexts)
		configOverrides.CurrentContext = currentContext
		configLoader = clientcmd.NewNonInteractiveDeferredLoadingClientConfig(loadingRules, configOverrides)
	}

	// All users share this client, and a LynqNode page reads every resource of the node one by one.
	// client-go's default of 5 requests a second does not finish that within the server's WriteTimeout.
	config.QPS, config.Burst = 50, 100

	dynamicClient, err := dynamic.NewForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create dynamic client: %w", err)
	}

	discoveryClient, err := discovery.NewDiscoveryClientForConfig(config)
	if err != nil {
		return nil, fmt.Errorf("failed to create discovery client: %w", err)
	}

	return &Client{
		kubeconfigPath: kubeconfigPath,
		appMode:        appMode,
		active: &clusterContext{
			dynamic:      dynamicClient,
			discovery:    discoveryClient,
			configLoader: configLoader,
			name:         currentContext,
			gvrCache:     make(map[resourceLookup]gvrCacheEntry),
		},
	}, nil
}

func (c *Client) snapshot() *clusterContext {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.active
}

// ListContexts returns available kubeconfig contexts (local mode only)
func (c *Client) ListContexts() ([]KubeContext, error) {
	if c.appMode == "cluster" {
		return []KubeContext{{Name: "in-cluster", Current: true}}, nil
	}

	active := c.snapshot()
	if active.configLoader == nil {
		return nil, fmt.Errorf("config loader not available")
	}

	rawConfig, err := active.configLoader.RawConfig()
	if err != nil {
		return nil, err
	}

	var contexts []KubeContext
	for name, ctx := range rawConfig.Contexts {
		contexts = append(contexts, KubeContext{
			Name:      name,
			Cluster:   ctx.Cluster,
			User:      ctx.AuthInfo,
			Namespace: ctx.Namespace,
			Current:   name == active.name, // Use our tracked current context
		})
	}
	slices.SortFunc(contexts, func(a, b KubeContext) int { return strings.Compare(a.Name, b.Name) })
	return contexts, nil
}

// SwitchContext changes the active kubeconfig context (local mode only)
func (c *Client) SwitchContext(contextName string) error {
	if c.appMode == "cluster" {
		return fmt.Errorf("context switching not supported in cluster mode")
	}

	if contextName == "" {
		return fmt.Errorf("context %q not found in kubeconfig", contextName)
	}
	next, err := NewClient(c.appMode, c.kubeconfigPath, contextName)
	if err != nil {
		return err
	}

	c.mu.Lock()
	c.active = next.active
	c.mu.Unlock()
	return nil
}

// GetCurrentContext returns the current context name
func (c *Client) GetCurrentContext() string {
	return c.snapshot().name
}

// ListHubs lists all LynqHub resources
func (c *Client) ListHubs(ctx context.Context, namespace string) (*unstructured.UnstructuredList, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return active.dynamic.Resource(LynqHubGVR).List(ctx, metav1.ListOptions{})
	}
	return active.dynamic.Resource(LynqHubGVR).Namespace(namespace).List(ctx, metav1.ListOptions{})
}

// GetHub gets a single LynqHub
func (c *Client) GetHub(ctx context.Context, name, namespace string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return nil, fmt.Errorf("namespace is required")
	}
	return active.dynamic.Resource(LynqHubGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
}

// FindHubByName finds a LynqHub by name across all namespaces
func (c *Client) FindHubByName(ctx context.Context, name string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	list, err := active.dynamic.Resource(LynqHubGVR).List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, err
	}
	for _, item := range list.Items {
		if item.GetName() == name {
			return &item, nil
		}
	}
	return nil, fmt.Errorf("hub %q not found", name)
}

// ListForms lists all LynqForm resources
func (c *Client) ListForms(ctx context.Context, namespace string) (*unstructured.UnstructuredList, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return active.dynamic.Resource(LynqFormGVR).List(ctx, metav1.ListOptions{})
	}
	return active.dynamic.Resource(LynqFormGVR).Namespace(namespace).List(ctx, metav1.ListOptions{})
}

// GetForm gets a single LynqForm
func (c *Client) GetForm(ctx context.Context, name, namespace string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return nil, fmt.Errorf("namespace is required")
	}
	return active.dynamic.Resource(LynqFormGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
}

// FindFormByName finds a LynqForm by name across all namespaces
func (c *Client) FindFormByName(ctx context.Context, name string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	list, err := active.dynamic.Resource(LynqFormGVR).List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, err
	}
	for _, item := range list.Items {
		if item.GetName() == name {
			return &item, nil
		}
	}
	return nil, fmt.Errorf("form %q not found", name)
}

// ListNodes lists all LynqNode resources
func (c *Client) ListNodes(ctx context.Context, namespace string) (*unstructured.UnstructuredList, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return active.dynamic.Resource(LynqNodeGVR).List(ctx, metav1.ListOptions{})
	}
	return active.dynamic.Resource(LynqNodeGVR).Namespace(namespace).List(ctx, metav1.ListOptions{})
}

// GetNode gets a single LynqNode
func (c *Client) GetNode(ctx context.Context, name, namespace string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	if namespace == "" {
		return nil, fmt.Errorf("namespace is required")
	}
	return active.dynamic.Resource(LynqNodeGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
}

// FindNodeByName finds a LynqNode by name across all namespaces
func (c *Client) FindNodeByName(ctx context.Context, name string) (*unstructured.Unstructured, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	list, err := active.dynamic.Resource(LynqNodeGVR).List(ctx, metav1.ListOptions{})
	if err != nil {
		return nil, err
	}
	for _, item := range list.Items {
		if item.GetName() == name {
			return &item, nil
		}
	}
	return nil, fmt.Errorf("node %q not found", name)
}

// ListNodesByHub lists nodes belonging to a specific hub
func (c *Client) ListNodesByHub(ctx context.Context, hubName, namespace string) (*unstructured.UnstructuredList, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}
	labelSelector := fmt.Sprintf("lynq.sh/hub=%s", hubName)
	if namespace == "" {
		return active.dynamic.Resource(LynqNodeGVR).List(ctx, metav1.ListOptions{LabelSelector: labelSelector})
	}
	return active.dynamic.Resource(LynqNodeGVR).Namespace(namespace).List(ctx, metav1.ListOptions{LabelSelector: labelSelector})
}

// KubeContext represents a kubeconfig context
type KubeContext struct {
	Name      string `json:"name"`
	Cluster   string `json:"cluster"`
	User      string `json:"user"`
	Namespace string `json:"namespace,omitempty"`
	Current   bool   `json:"current"`
}

// expectedAPIGroup covers the resource kinds managed by Lynq and read by the Dashboard.
func expectedAPIGroup(kind string) (string, bool) {
	switch kind {
	case "Namespace", "ServiceAccount", "Service", "ConfigMap", "PersistentVolumeClaim", "Event", "Pod":
		return "", true
	case "Deployment", "StatefulSet", "DaemonSet", "ReplicaSet":
		return "apps", true
	case "Job", "CronJob":
		return "batch", true
	case "Ingress", "NetworkPolicy":
		return "networking.k8s.io", true
	case "PodDisruptionBudget":
		return "policy", true
	case "HorizontalPodAutoscaler":
		return "autoscaling", true
	case "LynqHub", "LynqForm", "LynqNode":
		return LynqHubGVR.Group, true
	default:
		return "", false
	}
}

// discoverGVR discovers the GVR for a kind, constrained to its group when known.
func (c *clusterContext) discoverGVR(lookup resourceLookup) (gvrCacheEntry, error) {
	// Check cache first
	c.gvrCacheMu.RLock()
	if entry, ok := c.gvrCache[lookup]; ok {
		c.gvrCacheMu.RUnlock()
		return entry, nil
	}
	c.gvrCacheMu.RUnlock()

	if c.discovery == nil {
		return gvrCacheEntry{}, fmt.Errorf("discovery client not initialized")
	}

	// Get all API resources
	_, apiResourceLists, err := c.discovery.ServerGroupsAndResources()
	if err != nil {
		// Partial results are still useful
		if apiResourceLists == nil {
			return gvrCacheEntry{}, fmt.Errorf("failed to discover API resources: %w", err)
		}
	}

	// Search for the kind
	for _, apiResourceList := range apiResourceLists {
		if apiResourceList == nil {
			continue
		}
		gv, err := schema.ParseGroupVersion(apiResourceList.GroupVersion)
		if err != nil || (lookup.matchGroup && gv.Group != lookup.group) {
			continue
		}

		for _, apiResource := range apiResourceList.APIResources {
			// Skip subresources (e.g., pods/status)
			if strings.Contains(apiResource.Name, "/") {
				continue
			}

			if apiResource.Kind == lookup.kind {
				entry := gvrCacheEntry{
					GVR: schema.GroupVersionResource{
						Group:    gv.Group,
						Version:  gv.Version,
						Resource: apiResource.Name,
					},
					Namespaced: apiResource.Namespaced,
				}

				// Cache the result
				c.gvrCacheMu.Lock()
				c.gvrCache[lookup] = entry
				c.gvrCacheMu.Unlock()

				return entry, nil
			}
		}
	}

	return gvrCacheEntry{}, fmt.Errorf("unknown resource kind: %s", lookup.kind)
}

// GetResource gets a resource by kind, name, namespace, and its API version when known.
func (c *Client) GetResource(ctx context.Context, kind, name, namespace, apiVersion string) (*unstructured.Unstructured, error) {
	if strings.EqualFold(kind, "Secret") {
		return nil, ErrSecretAccess
	}
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}

	group, matchGroup := expectedAPIGroup(kind)
	if apiVersion != "" {
		gv, err := schema.ParseGroupVersion(apiVersion)
		if err != nil {
			return nil, err
		}
		group, matchGroup = gv.Group, true
	}
	entry, err := active.discoverGVR(resourceLookup{kind: kind, group: group, matchGroup: matchGroup})
	if err != nil {
		return nil, err
	}

	// Handle cluster-scoped resources
	if !entry.Namespaced {
		return active.dynamic.Resource(entry.GVR).Get(ctx, name, metav1.GetOptions{})
	}

	if namespace == "" {
		return nil, fmt.Errorf("namespace is required for %s", kind)
	}
	return active.dynamic.Resource(entry.GVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
}

// ListOrphanedResources lists resources with lynq.sh/orphaned=true label.
func (c *Client) ListOrphanedResources(ctx context.Context, namespace string) (*unstructured.UnstructuredList, error) {
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}

	// Topology polling shares one short-lived cluster-wide list per kubeconfig context.
	started := time.Now()
	if namespace == "" {
		active.orphanMu.Lock()
		list, until := active.orphans, active.orphansUntil
		active.orphanMu.Unlock()
		if started.Before(until) {
			return list.DeepCopy(), nil
		}
	}

	// Every kind a LynqForm has a field for, except Secret, which the Dashboard never reads
	resourceTypes := []schema.GroupVersionResource{
		{Group: "apps", Version: "v1", Resource: "deployments"},
		{Group: "apps", Version: "v1", Resource: "statefulsets"},
		{Group: "apps", Version: "v1", Resource: "daemonsets"},
		{Group: "", Version: "v1", Resource: "services"},
		{Group: "", Version: "v1", Resource: "configmaps"},
		{Group: "", Version: "v1", Resource: "serviceaccounts"},
		{Group: "", Version: "v1", Resource: "persistentvolumeclaims"},
		{Group: "batch", Version: "v1", Resource: "jobs"},
		{Group: "batch", Version: "v1", Resource: "cronjobs"},
		{Group: "networking.k8s.io", Version: "v1", Resource: "ingresses"},
		{Group: "networking.k8s.io", Version: "v1", Resource: "networkpolicies"},
		{Group: "policy", Version: "v1", Resource: "poddisruptionbudgets"},
		{Group: "autoscaling", Version: "v2", Resource: "horizontalpodautoscalers"},
	}
	if namespace == "" {
		resourceTypes = append(resourceTypes, schema.GroupVersionResource{Version: "v1", Resource: "namespaces"})
	}

	labelSelector := "lynq.sh/orphaned=true"
	result := &unstructured.UnstructuredList{
		Items: []unstructured.Unstructured{},
	}

	complete := true
	for _, gvr := range resourceTypes {
		var list *unstructured.UnstructuredList
		var err error
		if namespace == "" {
			list, err = active.dynamic.Resource(gvr).List(ctx, metav1.ListOptions{LabelSelector: labelSelector})
		} else {
			list, err = active.dynamic.Resource(gvr).Namespace(namespace).List(ctx, metav1.ListOptions{LabelSelector: labelSelector})
		}
		if err != nil {
			// Skip resources that don't exist or can't be accessed. Asking again does not help while
			// the role lacks a kind, so that does not keep the result from being reused.
			complete = complete && apierrors.IsForbidden(err)
			continue
		}
		result.Items = append(result.Items, list.Items...)
	}

	if namespace == "" && complete {
		snapshot := result.DeepCopy()
		until := started.Add(time.Minute)
		active.orphanMu.Lock()
		if until.After(active.orphansUntil) {
			active.orphans, active.orphansUntil = snapshot, until
		}
		active.orphanMu.Unlock()
	}
	return result, nil
}

// ListEvents lists Kubernetes events for a specific object
func (c *Client) ListEvents(ctx context.Context, namespace, involvedObjectName string) (*unstructured.UnstructuredList, error) {
	if namespace == "" {
		return nil, fmt.Errorf("namespace is required for events")
	}
	active := c.snapshot()
	if active.dynamic == nil {
		return nil, fmt.Errorf("kubernetes client not initialized - no context selected")
	}

	opts := metav1.ListOptions{}
	if involvedObjectName != "" {
		opts.FieldSelector = fmt.Sprintf("involvedObject.name=%s", involvedObjectName)
	}

	return active.dynamic.Resource(EventsGVR).Namespace(namespace).List(ctx, opts)
}
