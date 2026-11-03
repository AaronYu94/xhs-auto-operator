package cookies

import (
	"context"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"path/filepath"
	"testing"
)

func TestCredentialMutationRequiresExactOperationOwner(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	lease, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	owned := NewLoadCookie(path, lease)
	if err = owned.SaveCookies([]byte(`[]`)); err != nil {
		t.Fatal(err)
	}
	if err = NewLoadCookie(path).DeleteCookies(); err == nil {
		t.Fatal("credential deletion bypassed active browser")
	}
	if err = lease.Release(); err != nil {
		t.Fatal(err)
	}
	if err = NewLoadCookie(path).DeleteCookies(); err != nil {
		t.Fatal(err)
	}
}
