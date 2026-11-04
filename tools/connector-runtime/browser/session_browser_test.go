package browser

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/proto"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"github.com/xpzouying/xiaohongshu-mcp/sessionidentity"
)

const (
	fixtureOwnUID   = "111111111111111111111111"
	fixtureOtherUID = "222222222222222222222222"
	fixtureOldJar   = `[{"domain":".rednote.com","path":"/","name":"test_session","value":"old"}]`
)

type sessionBrowserCase struct {
	name, secondUID          string
	action, expected, site   string
	legacy, skipRefresh      bool
	lateOwnLink              bool
	wantSave, wantIncomplete bool
	wantDocuments            int32
	wantError                string
}

// The first navigation stalls in "interactive" and the second hydrates a
// synthetic own profile. Every request is fulfilled locally or blocked.
func TestIsolatedChromeSessionRenewalRetry(t *testing.T) {
	testIsolatedChromeSession(t, []sessionBrowserCase{
		{name: "delayed same account", secondUID: fixtureOwnUID, wantSave: true, wantDocuments: 2},
		{name: "second page verifies a different account", secondUID: fixtureOtherUID, wantDocuments: 2},
	})
}

func TestIsolatedChromeBoundIdentityRetry(t *testing.T) {
	testIsolatedChromeSession(t, []sessionBrowserCase{
		{name: "bound direct response", action: "identity", expected: fixtureOwnUID, secondUID: fixtureOwnUID, wantSave: true, wantDocuments: 2},
		{name: "bound without explicit UID", action: "identity", secondUID: fixtureOwnUID, wantSave: true, wantDocuments: 2},
		{name: "second document is a different account", action: "identity", expected: fixtureOwnUID, secondUID: fixtureOtherUID, skipRefresh: true, wantDocuments: 2, wantError: "verified login is for a different account"},
		{name: "conflicting explicit UID", action: "identity", expected: fixtureOtherUID, wantError: "configured account does not match the saved session"},
		{name: "conflicting site", action: "identity", expected: fixtureOwnUID, site: "mainland", wantError: "configured site does not match the saved session"},
		{name: "unbound read", action: "identity", legacy: true, wantIncomplete: true, wantDocuments: 1},
		{name: "legacy adoption", action: "identity", expected: fixtureOwnUID, legacy: true, wantIncomplete: true, wantDocuments: 1},
		{name: "visible login publication", action: "login", expected: fixtureOwnUID, skipRefresh: true, wantIncomplete: true, wantDocuments: 1},
	})
}

func TestIsolatedChromeLateOwnLink(t *testing.T) {
	testIsolatedChromeSession(t, []sessionBrowserCase{
		{name: "late direct response", action: "identity", expected: fixtureOwnUID, secondUID: fixtureOwnUID, lateOwnLink: true, wantSave: true, wantDocuments: 1},
	})
}

func testIsolatedChromeSession(t *testing.T, cases []sessionBrowserCase) {
	t.Helper()
	chrome := os.Getenv("XHS_SESSION_TEST_CHROME_BIN")
	if chrome == "" {
		t.Skip("set XHS_SESSION_TEST_CHROME_BIN to run the offline Chromium regression")
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
			defer cancel()
			path := filepath.Join(t.TempDir(), "cookies.json")
			t.Setenv("COOKIES_PATH", path)
			lease, err := accountlock.Acquire(ctx, path)
			if err != nil {
				t.Fatal(err)
			}
			binding := cookies.Binding{UID: fixtureOwnUID, Site: "rednote"}
			store := cookies.NewLoadCookie(path, lease)
			if tc.legacy {
				if err := os.WriteFile(path, []byte(fixtureOldJar), 0600); err != nil {
					t.Fatal(err)
				}
			} else if err := store.SaveVerified([]byte(fixtureOldJar), binding, 142); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			opts := []headless_browser.Option{
				headless_browser.WithHeadless(true),
				headless_browser.WithChromeBinPath(chrome),
				headless_browser.WithCookies(fixtureOldJar),
				headless_browser.WithExtraFlags(map[string]string{
					"host-resolver-rules":           "MAP * ~NOTFOUND, EXCLUDE localhost",
					"no-proxy-server":               "",
					"disable-background-networking": "",
				}),
			}
			b := openOwned(opts, lease, store, &browserConfig{cleanupContext: ctx, fingerprintSeed: 142, skipRefresh: tc.skipRefresh}, chrome)
			defer b.Close()
			page, err := b.Browser.NewPageContext(ctx)
			if err != nil {
				t.Fatal(err)
			}
			router := page.Browser().Context(ctx).HijackRequests()
			var documents atomic.Int32
			var sawUnchanged atomic.Bool
			releaseAsset := make(chan struct{})
			defer close(releaseAsset)
			if err := router.Add("*", "", func(h *rod.Hijack) {
				u := h.Request.URL()
				h.Response.SetHeader("Cache-Control", "no-store")
				switch u.Host + u.Path {
				case "www.xiaohongshu.com/explore":
					documents.Add(1)
					h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
				case "www.rednote.com/":
					n := documents.Add(1)
					h.Response.SetHeader("Content-Type", "text/html;charset=utf-8")
					if n == 1 && tc.lateOwnLink {
						h.Response.SetHeader("Set-Cookie", "test_session=renewed; Domain=rednote.com; Path=/; Secure")
						// Hydrate during the wait that followed the old final sample.
						h.Response.SetBody(fmt.Sprintf(`<!doctype html><meta charset="utf-8">
<script defer src="/slow.js"></script><body><script>
const query = document.querySelectorAll;
let reads = 0;
document.querySelectorAll = function(selector) {
 const result = query.call(document, selector);
 if (selector === '.main-container .user a[href]' && ++reads === 40) {
  setTimeout(() => {
   document.body.innerHTML = '<main class="main-container"><div class="user"><a href="/user/profile/%[1]s">我</a></div></main>';
   window.__INITIAL_STATE__ = {user:{userInfo:{userId:"%[1]s",nickname:"Fixture"}}};
  }, 40);
 }
 return result;
};
</script></body>`, tc.secondUID))
						return
					}
					if n == 1 {
						h.Response.SetHeader("Set-Cookie", "test_session=unverified; Domain=rednote.com; Path=/; Secure")
						h.Response.SetBody(`<!doctype html><script defer src="/slow.js"></script>`)
						return
					}
					during, err := os.ReadFile(path)
					sawUnchanged.Store(err == nil && bytes.Equal(before, during) && lease.ValidFor(path))
					h.Response.SetHeader("Set-Cookie", "test_session=renewed; Domain=rednote.com; Path=/; Secure")
					h.Response.SetBody(fmt.Sprintf(`<!doctype html><meta charset="utf-8"><body><script>
setTimeout(() => {
 document.body.innerHTML = '<main class="main-container"><div class="user"><a href="/user/profile/%[1]s">我</a></div></main>';
 window.__INITIAL_STATE__ = {user:{userInfo:{userId:"%[1]s",nickname:"Fixture"}}};
}, 500);
</script></body>`, tc.secondUID))
				case "www.rednote.com/slow.js":
					select {
					case <-releaseAsset:
					case <-ctx.Done():
					}
					h.Response.SetHeader("Content-Type", "text/javascript").SetBody("")
				default:
					h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
				}
			}); err != nil {
				t.Fatal(err)
			}
			go router.Run()
			if tc.action == "" {
				if err := page.Browser().Context(ctx).SetCookies([]*proto.NetworkCookieParam{
					{Name: "test_session", Value: "rotation_started", Domain: ".rednote.com", Path: "/", Secure: true},
				}); err != nil {
					t.Fatal(err)
				}
				b.Close()
			} else {
				site := tc.site
				if site == "" {
					site = "rednote"
				}
				readCtx, stopRead := context.WithTimeout(ctx, SessionEvidenceBudget)
				defer stopRead()
				var data map[string]any
				var err error
				if tc.action == "identity" {
					data, err = b.ReadIdentity(readCtx, tc.expected, site)
				} else {
					err = b.PublishSession(readCtx, tc.expected, site)
				}
				switch {
				case tc.wantIncomplete:
					if !errors.Is(err, sessionidentity.ErrIncompletePage) {
						t.Fatalf("expected incomplete evidence, got %v", err)
					}
				case tc.wantError != "":
					if err == nil || err.Error() != tc.wantError {
						t.Fatalf("expected %q, got %v", tc.wantError, err)
					}
				case err != nil || data["userId"] != fixtureOwnUID:
					t.Fatalf("direct response did not recover: documents=%d typedIncomplete=%t error=%v", documents.Load(), errors.Is(err, sessionidentity.ErrIncompletePage), err)
				}
				if !tc.wantSave && data != nil {
					t.Fatal("failed identity read returned identity data")
				}
				if !lease.ValidFor(path) {
					t.Fatal("direct evidence released ownership before browser close")
				}
			}
			if documents.Load() != tc.wantDocuments || tc.wantDocuments == 2 && !sawUnchanged.Load() {
				t.Fatalf("verification documents=%d, original snapshot held under lease during retry=%t", documents.Load(), sawUnchanged.Load())
			}
			after, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			if tc.wantSave {
				raw, err := store.LoadCookies()
				var jar []*proto.NetworkCookie
				if err != nil || json.Unmarshal(raw, &jar) != nil || len(jar) != 1 ||
					jar[0].Name != "test_session" || jar[0].Value != "renewed" ||
					store.Binding() != binding || store.LoadSeed() != 142 {
					t.Fatal("verification did not publish the verified jar with its original binding and seed")
				}
			} else if !bytes.Equal(before, after) {
				t.Fatal("failed verification replaced the snapshot")
			}
			b.Close()
			if documents.Load() != tc.wantDocuments {
				t.Fatalf("browser close opened another verification document: %d", documents.Load())
			}
			nextCtx, stop := context.WithTimeout(ctx, 100*time.Millisecond)
			defer stop()
			next, err := accountlock.Acquire(nextCtx, path)
			if err != nil {
				t.Fatalf("acknowledged browser cleanup did not release ownership: %v", err)
			}
			if err := next.Release(); err != nil {
				t.Fatal(err)
			}
		})
	}
}
