package main

import (
	"context"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

// os.Exit bypasses deferred browser close. Only the outer main trampoline may
// exit; all code owning page/browser lifetimes must return through its defers.
func TestProcessExitCannotBypassBrowserCleanup(t *testing.T) {
	f, err := parser.ParseFile(token.NewFileSet(), "main.go", nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, decl := range f.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if !ok {
			continue
		}
		hasDefer, hasExit := false, false
		ast.Inspect(fn.Body, func(n ast.Node) bool {
			if _, ok := n.(*ast.DeferStmt); ok {
				hasDefer = true
			}
			if call, ok := n.(*ast.CallExpr); ok {
				if sel, ok := call.Fun.(*ast.SelectorExpr); ok {
					if ident, ok := sel.X.(*ast.Ident); ok && ident.Name == "os" && sel.Sel.Name == "Exit" {
						hasExit = true
					}
				}
			}
			return true
		})
		if hasExit && (fn.Name.Name != "main" || hasDefer) {
			t.Fatalf("%s exits before deferred browser cleanup", fn.Name.Name)
		}
	}
}

func TestBrowserLifetimeChild(t *testing.T) {
	path := os.Getenv("DM_LIFETIME_TEST_PATH")
	if path == "" {
		return
	}
	lease, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		os.Exit(99)
	}
	status, err := strconv.Atoi(os.Getenv("DM_LIFETIME_TEST_STATUS"))
	if err != nil {
		os.Exit(98)
	}
	os.Exit(withBrowserLifetime(func() {
		if e := lease.Release(); e != nil {
			panic(e)
		}
	}, func() int { return status }))
}

func TestNormalAndReconciliationExitReleaseAccountLease(t *testing.T) {
	for _, tc := range []struct {
		name string
		code int
	}{{"send-confirmed", 0}, {"dry-run", 0}, {"preflight-failed", 1}, {"reconciliation-unknown", 3}} {
		t.Run(tc.name, func(t *testing.T) {
			path := filepath.Join(t.TempDir(), "cookies.json")
			child := exec.Command(os.Args[0], "-test.run=^TestBrowserLifetimeChild$")
			child.Env = append(os.Environ(), "DM_LIFETIME_TEST_PATH="+path, "DM_LIFETIME_TEST_STATUS="+strconv.Itoa(tc.code))
			err := child.Run()
			if tc.code == 0 && err != nil {
				t.Fatal(err)
			}
			if tc.code != 0 {
				if e, ok := err.(*exec.ExitError); !ok || e.ExitCode() != tc.code {
					t.Fatalf("unexpected exit %v", err)
				}
			}
			ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
			defer cancel()
			lease, err := accountlock.Acquire(ctx, path)
			if err != nil {
				t.Fatalf("normal completion stranded account: %v", err)
			}
			_ = lease.Release()
		})
	}
}
