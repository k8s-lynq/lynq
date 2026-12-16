package api

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/k8s-lynq/lynq/dashboard/bff/internal/kube"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

func TestGetResourceRejectsSecretsBeforeKubernetesLookup(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected Kubernetes request: %s %s", r.Method, r.URL.Path)
		w.WriteHeader(http.StatusInternalServerError)
	}))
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
	router := NewRouter(client, "local")

	for _, kind := range []string{"Secret", "secret"} {
		t.Run(kind, func(t *testing.T) {
			response := httptest.NewRecorder()
			router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/resources?kind="+kind+"&name=example&namespace=default", nil))
			if response.Code != http.StatusForbidden {
				t.Fatalf("got HTTP %d, want 403: %s", response.Code, response.Body.String())
			}
			if got := strings.TrimSpace(response.Body.String()); got != `{"error":"Secret access is forbidden"}` {
				t.Errorf("unexpected response: %s", got)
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
