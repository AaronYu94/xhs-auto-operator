package main

import (
	"strings"
	"testing"
)

func TestRednoteRestReadOnly(t *testing.T) {
	router := setupRoutes(&AppServer{})
	for _, route := range router.Routes() {
		if !strings.HasPrefix(route.Path, "/api/") { continue }
		if route.Method != "GET" || (route.Path != "/api/v1/login/status" && route.Path != "/api/v1/user/me") {
			t.Fatalf("unexpected API route %s %s", route.Method, route.Path)
		}
	}
}
