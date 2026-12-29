package kube

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/discovery"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/rest"
)

type resourceDiscovery struct {
	discovery.DiscoveryInterface
	resources []*metav1.APIResourceList
}

func (d resourceDiscovery) ServerGroupsAndResources() ([]*metav1.APIGroup, []*metav1.APIResourceList, error) {
	return nil, d.resources, nil
}

func TestListOrphanedResourcesReusesOnlyClusterWideResults(t *testing.T) {
	var lists atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lists.Add(1)
		if got := r.URL.Query().Get("labelSelector"); got != "lynq.sh/orphaned=true" {
			t.Errorf("label selector = %q", got)
		}
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "/networkpolicies") { // a role that does not grant this kind
			w.WriteHeader(http.StatusForbidden)
			_, _ = fmt.Fprint(w, `{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"Forbidden","code":403}`)
			return
		}
		_, _ = fmt.Fprint(w, `{"apiVersion":"v1","kind":"List","items":[]}`)
	}))
	t.Cleanup(server.Close)
	dynamicClient, err := dynamic.NewForConfig(&rest.Config{Host: server.URL, QPS: 100, Burst: 100})
	if err != nil {
		t.Fatal(err)
	}
	client := &Client{active: &clusterContext{dynamic: dynamicClient}}

	steps := []struct {
		namespace string
		wantLists int32
	}{
		{wantLists: 14},
		{wantLists: 14},
		{namespace: "apps", wantLists: 27}, // a Namespace belongs to no namespace
		{wantLists: 27},
	}
	for _, step := range steps {
		if _, err := client.ListOrphanedResources(t.Context(), step.namespace); err != nil {
			t.Fatal(err)
		}
		if got := lists.Load(); got != step.wantLists {
			t.Fatalf("after listing %q: %d LISTs, want %d", step.namespace, got, step.wantLists)
		}
	}
}

func TestNewClientReadsEveryKubeconfigFile(t *testing.T) {
	dir := t.TempDir()
	var files []string
	for _, name := range []string{"second", "first"} {
		file := filepath.Join(dir, name)
		if err := os.WriteFile(file, []byte(fmt.Sprintf(`apiVersion: v1
kind: Config
clusters:
- name: %[1]s
  cluster:
    server: https://%[1]s.invalid
contexts:
- name: %[1]s
  context:
    cluster: %[1]s
current-context: %[1]s
`, name)), 0600); err != nil {
			t.Fatal(err)
		}
		files = append(files, file)
	}
	t.Setenv("KUBECONFIG", strings.Join(files, string(filepath.ListSeparator)))

	client, err := NewClient("local", "", "")
	if err != nil {
		t.Fatal(err)
	}
	contexts, err := client.ListContexts()
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, c := range contexts {
		names = append(names, c.Name)
	}
	if want := []string{"first", "second"}; !slices.Equal(names, want) {
		t.Fatalf("contexts = %v, want %v", names, want)
	}
	if err := client.SwitchContext("first"); err != nil {
		t.Fatal(err)
	}
	if got := client.GetCurrentContext(); got != "first" {
		t.Errorf("current context = %q, want first", got)
	}
}

func TestDiscoverGVRUsesExpectedGroup(t *testing.T) {
	resources := []*metav1.APIResourceList{
		{GroupVersion: "example.io/v1", APIResources: []metav1.APIResource{
			{Name: "deployments/status", Kind: "Deployment"},
			{Name: "deployments", Kind: "Deployment", Namespaced: true},
			{Name: "namespaces", Kind: "Namespace", Namespaced: true},
			{Name: "lynqnodes", Kind: "LynqNode", Namespaced: true},
			{Name: "widgets", Kind: "Widget"},
			{Name: "jobs", Kind: "Job", Namespaced: true},
		}},
		{GroupVersion: "apps/v1", APIResources: []metav1.APIResource{{Name: "deployments", Kind: "Deployment", Namespaced: true}}},
		{GroupVersion: "v1", APIResources: []metav1.APIResource{{Name: "namespaces", Kind: "Namespace"}}},
		{GroupVersion: "operator.lynq.sh/v1", APIResources: []metav1.APIResource{{Name: "lynqnodes", Kind: "LynqNode", Namespaced: true}}},
	}
	active := &clusterContext{discovery: resourceDiscovery{resources: resources}, gvrCache: make(map[resourceLookup]gvrCacheEntry)}

	tests := []struct {
		name  string
		kind  string
		group string
		want  string
	}{
		{name: "built-in apps group", kind: "Deployment", want: "apps/v1"},
		{name: "built-in core group", kind: "Namespace", want: "v1"},
		{name: "Lynq group", kind: "LynqNode", want: "operator.lynq.sh/v1"},
		{name: "explicit group gets its own cache entry", kind: "Deployment", group: "example.io", want: "example.io/v1"},
		{name: "custom kind without a group hint", kind: "Widget", want: "example.io/v1"},
		{name: "missing built-in group", kind: "Job"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			group, matchGroup := expectedAPIGroup(tt.kind)
			if tt.group != "" {
				group, matchGroup = tt.group, true
			}
			entry, err := active.discoverGVR(resourceLookup{kind: tt.kind, group: group, matchGroup: matchGroup})
			if tt.want == "" {
				if err == nil {
					t.Fatalf("resolved unrelated resource: %+v", entry)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if got := entry.GVR.GroupVersion().String(); got != tt.want {
				t.Errorf("discovered %s, want API group/version %s", entry.GVR, tt.want)
			}
			if tt.kind == "Deployment" && entry.GVR.Resource != "deployments" {
				t.Errorf("discovered a subresource: %s", entry.GVR)
			}
		})
	}
}

func TestSwitchContextDuringResourceReads(t *testing.T) {
	first := widgetServer(t, "widgets")
	second := widgetServer(t, "otherwidgets")
	config := filepath.Join(t.TempDir(), "kubeconfig")
	if err := os.WriteFile(config, []byte(fmt.Sprintf(`apiVersion: v1
kind: Config
clusters:
- name: first
  cluster:
    server: %s
- name: second
  cluster:
    server: %s
contexts:
- name: first
  context:
    cluster: first
- name: second
  context:
    cluster: second
current-context: first
`, first.URL, second.URL)), 0600); err != nil {
		t.Fatal(err)
	}
	client, err := NewClient("local", config, "")
	if err != nil {
		t.Fatal(err)
	}
	read := func() (string, error) {
		widget, err := client.GetResource(t.Context(), "Widget", "demo", "", "example.io/v1")
		if err != nil {
			return "", err
		}
		return widget.GetName(), nil
	}
	if got, err := read(); err != nil || got != "widgets" {
		t.Fatalf("initial lookup = %q, %v", got, err)
	}

	var readers sync.WaitGroup
	readers.Go(func() {
		for range 16 {
			if got, err := read(); err != nil || (got != "widgets" && got != "otherwidgets") {
				t.Errorf("lookup during switch = %q, %v", got, err)
				return
			}
			contexts, err := client.ListContexts()
			if err != nil || len(contexts) != 2 {
				t.Errorf("contexts during switch = %v, %v", contexts, err)
				return
			}
			if name := client.GetCurrentContext(); name != "first" && name != "second" {
				t.Errorf("unexpected context during switch: %q", name)
			}
		}
	})
	for range 8 {
		for _, name := range []string{"first", "second"} {
			if err := client.SwitchContext(name); err != nil {
				t.Error(err)
			}
		}
	}
	readers.Wait()

	if got, err := read(); err != nil || got != "otherwidgets" {
		t.Fatalf("lookup after switch = %q, %v", got, err)
	}
}

// A LynqNode page reads each of the node's resources in turn.
func TestResourceReadsAreNotThrottledToTheClientDefault(t *testing.T) {
	config := filepath.Join(t.TempDir(), "kubeconfig")
	if err := os.WriteFile(config, []byte(fmt.Sprintf(`apiVersion: v1
kind: Config
clusters:
- name: test
  cluster:
    server: %s
contexts:
- name: test
  context:
    cluster: test
current-context: test
`, widgetServer(t, "widgets").URL)), 0600); err != nil {
		t.Fatal(err)
	}
	client, err := NewClient("local", config, "")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second) // the default rate needs 18 seconds
	defer cancel()
	for i := range 100 {
		if _, err := client.GetResource(ctx, "Widget", "demo", "", "example.io/v1"); err != nil {
			t.Fatalf("read %d: %v", i+1, err)
		}
	}
}

func widgetServer(t *testing.T, plural string) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api":
			fmt.Fprint(w, `{"kind":"APIVersions","versions":["v1"]}`)
		case "/api/v1":
			fmt.Fprint(w, `{"kind":"APIResourceList","groupVersion":"v1","resources":[]}`)
		case "/apis":
			fmt.Fprint(w, `{"kind":"APIGroupList","groups":[{"name":"example.io","versions":[{"groupVersion":"example.io/v1","version":"v1"}]}]}`)
		case "/apis/example.io/v1":
			fmt.Fprintf(w, `{"kind":"APIResourceList","groupVersion":"example.io/v1","resources":[{"name":%q,"kind":"Widget"}]}`, plural)
		case "/apis/example.io/v1/" + plural + "/demo":
			fmt.Fprintf(w, `{"apiVersion":"example.io/v1","kind":"Widget","metadata":{"name":%q}}`, plural)
		default:
			t.Errorf("unexpected Kubernetes request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(server.Close)
	return server
}
