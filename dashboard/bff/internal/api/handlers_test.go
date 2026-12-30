package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/k8s-lynq/lynq/dashboard/bff/internal/kube"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func testRouter(t *testing.T, handler http.HandlerFunc) http.Handler {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	config := filepath.Join(t.TempDir(), "config")
	if err := os.WriteFile(config, []byte(fmt.Sprintf(`apiVersion: v1
kind: Config
clusters:
- name: fake
  cluster:
    server: %s
contexts:
- name: fake
  context:
    cluster: fake
current-context: fake
`, server.URL)), 0600); err != nil {
		t.Fatal(err)
	}
	client, err := kube.NewClient("local", config, "")
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(client, "local")
}

func TestGenericResourceRouteIsRemoved(t *testing.T) {
	for _, mode := range []string{"local", "cluster"} {
		t.Run(mode, func(t *testing.T) {
			response := httptest.NewRecorder()
			NewRouter(nil, mode).ServeHTTP(response, httptest.NewRequest(http.MethodGet,
				"http://localhost/api/v1/resources?kind=ConfigMap&name=settings&namespace=default", nil))
			if response.Code != http.StatusNotFound {
				t.Fatalf("got HTTP %d, want 404: %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestNodeResourcesRejectsSecretsBeforeKubernetesLookup(t *testing.T) {
	router := testRouter(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/apis/operator.lynq.sh/v1/namespaces/default/lynqnodes/tenant" {
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"apiVersion":"operator.lynq.sh/v1","kind":"LynqNode","status":{"appliedResources":["Secret/default/example@password","secret/default/example@token"]}}`)
			return
		}
		t.Errorf("unexpected Kubernetes request: %s %s", r.Method, r.URL.Path)
		w.WriteHeader(http.StatusInternalServerError)
	})

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet,
		"http://localhost/api/v1/nodes/tenant/resources?namespace=default", nil))
	if response.Code != http.StatusOK || strings.Count(response.Body.String(), kube.ErrSecretAccess.Error()) != 2 {
		t.Fatalf("expected two blocked Secret lookups, got HTTP %d: %s", response.Code, response.Body.String())
	}
}

func TestEventsRequireNamespace(t *testing.T) {
	router := testRouter(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/namespaces/default/events" || r.URL.Query().Get("fieldSelector") != "involvedObject.name=example" {
			t.Errorf("unexpected Kubernetes request: %s", r.URL)
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"apiVersion":"v1","kind":"EventList","items":[]}`)
	})
	for _, tt := range []struct {
		name  string
		query string
		want  int
	}{
		{"missing namespace", "", http.StatusBadRequest},
		{"empty namespace", "&namespace=", http.StatusBadRequest},
		{"namespaced lookup", "&namespace=default", http.StatusOK},
	} {
		t.Run(tt.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet,
				"http://localhost/api/v1/events?name=example"+tt.query, nil))
			if response.Code != tt.want {
				t.Fatalf("got HTTP %d, want %d: %s", response.Code, tt.want, response.Body.String())
			}
		})
	}
}

func TestJSONResponseRedactsSecretTemplates(t *testing.T) {
	var form unstructured.Unstructured
	if err := form.UnmarshalJSON([]byte(`{
        "apiVersion": "operator.lynq.sh/v1",
        "kind": "LynqForm",
        "metadata": {"annotations": {"kubectl.kubernetes.io/last-applied-configuration": "sensitive"}},
        "spec": {
            "secrets": [{"id": "password", "spec": {"stringData": {"password": "sensitive"}}}],
            "manifests": [
                {"id": "token", "spec": {"kind": "Secret", "data": {"token": "sensitive"}}},
                {"id": "settings", "spec": {"apiVersion": "v1", "kind": "ConfigMap", "data": {"mode": "visible"}}}
            ]
        }
    }`)); err != nil {
		t.Fatal(err)
	}
	response := httptest.NewRecorder()
	writeJSON(response, http.StatusOK, &unstructured.UnstructuredList{Items: []unstructured.Unstructured{form}})
	body := response.Body.String()
	if strings.Contains(body, "sensitive") || !strings.Contains(body, `"mode":"visible"`) || !strings.Contains(body, `"id":"password"`) {
		t.Fatalf("unexpected redacted response: %s", body)
	}
}

func TestFormDetailsListsHubMappingKeys(t *testing.T) {
	router := testRouter(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/apis/operator.lynq.sh/v1/namespaces/default/lynqforms/web":
			fmt.Fprint(w, `{"apiVersion":"operator.lynq.sh/v1","kind":"LynqForm","metadata":{"name":"web","namespace":"default"},"spec":{"hubId":"customers"}}`)
		case "/apis/operator.lynq.sh/v1/namespaces/default/lynqhubs/customers":
			fmt.Fprint(w, `{"apiVersion":"operator.lynq.sh/v1","kind":"LynqHub","spec":{"extraValueMappings":{"region":"db_region","plan":"db_plan"}}}`)
		default:
			t.Errorf("unexpected Kubernetes request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	})

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://localhost/api/v1/forms/web/details?namespace=default", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("got HTTP %d, want 200: %s", response.Code, response.Body.String())
	}
	var details struct {
		Variables []string `json:"variables"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &details); err != nil {
		t.Fatal(err)
	}
	want := []string{"uid", "activate", "hubId", "templateRef", "plan", "region"}
	if !slices.Equal(details.Variables, want) {
		t.Errorf("variables = %v, want %v", details.Variables, want)
	}
}

func TestNodeResourcesUseManifestAPIGroupWhenKindIsShared(t *testing.T) {
	router := testRouter(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/apis/operator.lynq.sh/v1/namespaces/default/lynqnodes/tenant":
			fmt.Fprint(w, `{
				"apiVersion":"operator.lynq.sh/v1","kind":"LynqNode",
				"spec":{"manifests":[{"id":"custom","spec":{"apiVersion":"example.io/v1","kind":"ConfigMap"}}]},
				"status":{"appliedResources":["ConfigMap/default/settings@standard","ConfigMap/default/settings@custom","example.io/v1|ConfigMap/default/settings@versioned"]}
			}`)
		case "/api":
			fmt.Fprint(w, `{"kind":"APIVersions","versions":["v1"]}`)
		case "/api/v1":
			fmt.Fprint(w, `{"kind":"APIResourceList","groupVersion":"v1","resources":[{"name":"configmaps","kind":"ConfigMap","namespaced":true}]}`)
		case "/apis":
			fmt.Fprint(w, `{"kind":"APIGroupList","groups":[{"name":"example.io","versions":[{"groupVersion":"example.io/v1","version":"v1"}]}]}`)
		case "/apis/example.io/v1":
			fmt.Fprint(w, `{"kind":"APIResourceList","groupVersion":"example.io/v1","resources":[{"name":"configmaps","kind":"ConfigMap","namespaced":true}]}`)
		case "/api/v1/namespaces/default/configmaps/settings":
			fmt.Fprint(w, `{"apiVersion":"v1","kind":"ConfigMap","metadata":{"name":"settings"}}`)
		case "/apis/example.io/v1/namespaces/default/configmaps/settings":
			fmt.Fprint(w, `{"apiVersion":"example.io/v1","kind":"ConfigMap","metadata":{"name":"settings"}}`)
		default:
			t.Errorf("unexpected Kubernetes request: %s", r.URL.Path)
			http.NotFound(w, r)
		}
	})

	response := httptest.NewRecorder()
	router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "http://localhost/api/v1/nodes/tenant/resources?namespace=default", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("got HTTP %d, want 200: %s", response.Code, response.Body.String())
	}
	type resource struct {
		ID         string `json:"_id"`
		APIVersion string `json:"apiVersion"`
	}
	var result struct {
		Items []resource `json:"items"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	want := []resource{{ID: "standard", APIVersion: "v1"}, {ID: "custom", APIVersion: "example.io/v1"}, {ID: "versioned", APIVersion: "example.io/v1"}}
	if !slices.Equal(result.Items, want) {
		t.Errorf("items = %+v, want %+v", result.Items, want)
	}
}
