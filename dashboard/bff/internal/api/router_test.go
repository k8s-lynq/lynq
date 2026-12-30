package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalModeRequiresLoopbackHost(t *testing.T) {
	for _, tt := range []struct {
		host string
		mode string
		want int
	}{
		{"localhost", "local", http.StatusOK},
		{"LOCALHOST:5173", "local", http.StatusOK},
		{"127.0.0.1:8080", "local", http.StatusOK},
		{"[::1]", "local", http.StatusOK},
		{"[::1]:8080", "local", http.StatusOK},
		{"example.test", "local", http.StatusForbidden},
		{"localhost.example.test:8080", "local", http.StatusForbidden},
		{"dashboard.example.test", "cluster", http.StatusOK},
	} {
		t.Run(tt.mode+"/"+tt.host, func(t *testing.T) {
			response := httptest.NewRecorder()
			NewRouter(nil, tt.mode).ServeHTTP(response, httptest.NewRequest(http.MethodGet,
				"http://"+tt.host+"/healthz", nil))
			if response.Code != tt.want {
				t.Fatalf("got HTTP %d, want %d: %s", response.Code, tt.want, response.Body.String())
			}
		})
	}
}

func TestLocalContextSwitchRequiresJSONAndSameOrigin(t *testing.T) {
	router := testRouter(t, func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("unexpected Kubernetes request: %s %s", r.Method, r.URL.Path)
		w.WriteHeader(http.StatusInternalServerError)
	})
	for _, tt := range []struct {
		name        string
		url         string
		contentType string
		origin      string
		want        int
	}{
		{"proxied same origin", "http://localhost:5173", "application/json; charset=utf-8", "http://localhost:5173", http.StatusOK},
		{"ipv6 same origin", "http://[::1]:8080", "application/json", "http://[::1]:8080", http.StatusOK},
		{"https default port", "https://localhost:443", "application/json", "https://localhost", http.StatusOK},
		{"absent origin", "http://127.0.0.1:8080", "application/json", "", http.StatusOK},
		{"missing content type", "http://localhost:8080", "", "", http.StatusUnsupportedMediaType},
		{"plain text", "http://localhost:8080", "text/plain", "", http.StatusUnsupportedMediaType},
		{"foreign origin", "http://localhost:8080", "application/json", "http://example.test", http.StatusForbidden},
		{"different port", "http://localhost:8080", "application/json", "http://localhost:5173", http.StatusForbidden},
		{"different scheme", "http://localhost:8080", "application/json", "https://localhost:8080", http.StatusForbidden},
		{"opaque origin", "http://localhost:8080", "application/json", "null", http.StatusForbidden},
	} {
		t.Run(tt.name, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodPost, tt.url+"/api/v1/contexts/switch", strings.NewReader(`{"context":"fake"}`))
			request.Header.Set("Content-Type", tt.contentType)
			if tt.origin != "" {
				request.Header.Set("Origin", tt.origin)
			}
			response := httptest.NewRecorder()
			router.ServeHTTP(response, request)
			if response.Code != tt.want {
				t.Fatalf("got HTTP %d, want %d: %s", response.Code, tt.want, response.Body.String())
			}
		})
	}
}

func TestRouterDoesNotGrantCrossOriginReads(t *testing.T) {
	for _, mode := range []string{"local", "cluster"} {
		t.Run(mode, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodGet, "http://localhost:8080/healthz", nil)
			request.Header.Set("Origin", "http://localhost:5173")
			response := httptest.NewRecorder()
			NewRouter(nil, mode).ServeHTTP(response, request)
			if value := response.Header().Get("Access-Control-Allow-Origin"); value != "" {
				t.Errorf("Access-Control-Allow-Origin = %q, want no CORS permission", value)
			}
		})
	}
}

// Without it a browser guesses how long to keep the page, and shows the previous UI after an upgrade.
func TestStaticFilesAreRevalidated(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<html></html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("STATIC_DIR", dir)
	router := NewRouter(nil, "cluster")
	for _, path := range []string{"/", "/topology"} {
		response := httptest.NewRecorder()
		router.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-cache" {
			t.Errorf("%s: got HTTP %d with Cache-Control %q, want 200 with no-cache", path, response.Code, response.Header().Get("Cache-Control"))
		}
	}
}
