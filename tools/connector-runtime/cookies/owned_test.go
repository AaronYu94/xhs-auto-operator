package cookies

import (
	"context"
	"os"

	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"path/filepath"
	"testing"
	"time"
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

func TestVerifiedSnapshotRejectsMismatchAndInterruptedRename(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	lease, err := accountlock.Acquire(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer lease.Release()
	store := NewLoadCookie(path, lease)
	own := Binding{UID: "111111111111111111111111", Site: "mainland"}
	if err = store.SaveVerified([]byte(`[{"name":"old"}]`), own); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err = store.SaveVerified([]byte(`[{"name":"new"}]`), Binding{UID: "222222222222222222222222", Site: "rednote"}); err == nil {
		t.Fatal("wrong account replaced saved credentials")
	}
	if err = writeAtomic(path, []byte("unpublished"), func(string, string) error { return os.ErrPermission }); err == nil {
		t.Fatal("interrupted publish reported success")
	}
	if after, err := os.ReadFile(path); err != nil || string(after) != string(before) || AccountSite(path) != "mainland" {
		t.Fatal("old snapshot changed before commit")
	}
	if mode, err := os.Stat(path); err != nil || mode.Mode().Perm() != 0600 {
		t.Fatal("credentials not private")
	}
}

func TestLogoutClearsBoundCookiesAndRejectsClosedOwnerRefresh(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	lease, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	owned := NewLoadCookie(path, lease)
	binding := Binding{UID: "111111111111111111111111", Site: "rednote"}
	if err = owned.SaveVerified([]byte(`[{"name":"session"}]`), binding, 123); err != nil {
		t.Fatal(err)
	}
	if err = lease.Release(); err != nil {
		t.Fatal(err)
	}
	fresh := NewLoadCookie(path)
	if err = fresh.DeleteCookies(); err != nil {
		t.Fatal(err)
	}
	if err = owned.SaveVerified([]byte(`[{"name":"stale"}]`), binding); err == nil {
		t.Fatal("closed browser resurrected logout")
	}
	raw, err := fresh.LoadCookies()
	if err != nil || string(raw) != "[]" || fresh.Binding().UID != "" || AccountSite(path) != "rednote" || fresh.LoadSeed() != 123 {
		t.Fatal("logout did not atomically clear cookies and retain site policy")
	}
}
