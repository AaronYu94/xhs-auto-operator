package main

import (
	"context"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestDualGuardRejectsBeforeHandler(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	called := false
	handler := withPanicRecovery("publish_content", func(context.Context, *mcp.CallToolRequest, any) (*mcp.CallToolResult, any, error) {
		called = true
		return nil, nil, nil
	})
	_, _, err := handler(context.Background(), nil, nil)
	if err != nil || !called {
		t.Fatal("mainland behavior changed")
	}
	called = false
	os.WriteFile(p+".site", []byte("rednote"), 0600)
	_, _, err = handler(context.Background(), nil, nil)
	if err == nil || called {
		t.Fatal("Rednote reached write handler")
	}
}
func TestDualRestRejectsRednoteWrites(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	os.WriteFile(p+".site", []byte("rednote"), 0600)
	router := setupRoutes(&AppServer{authToken: "test-token"})
	r := httptest.NewRequest("POST", "/api/v1/publish", nil)
	r.Header.Set("Authorization", "Bearer test-token")
	w := httptest.NewRecorder()
	router.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatalf("got %d, want 403", w.Code)
	}
}
