package browser

import (
	"bytes"
	"context"
	"encoding/json"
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
)

// The real close-time refresh must open a second page when the first
// navigation stalls in "interactive". Nothing can reach a live site.
func TestIsolatedChromeSessionRenewalRetry(t *testing.T) {
	chrome := os.Getenv("XHS_SESSION_TEST_CHROME_BIN")
	if chrome == "" {
		t.Skip("set XHS_SESSION_TEST_CHROME_BIN to run the offline Chromium regression")
	}
	const own = "111111111111111111111111"
	const oldJar = `[{"domain":".rednote.com","path":"/","name":"test_session","value":"old"}]`
	for _, tc := range []struct {
		name, secondUID string
		wantSave        bool
	}{
		{"delayed same account", own, true},
		{"second page verifies a different account", "222222222222222222222222", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
			defer cancel()
			path := filepath.Join(t.TempDir(), "cookies.json")
			t.Setenv("COOKIES_PATH", path)
			lease, err := accountlock.Acquire(ctx, path)
			if err != nil {
				t.Fatal(err)
			}
			binding := cookies.Binding{UID: own, Site: "rednote"}
			store := cookies.NewLoadCookie(path, lease)
			if err := store.SaveVerified([]byte(oldJar), binding, 142); err != nil {
				t.Fatal(err)
			}
			before, err := os.ReadFile(path)
			if err != nil {
				t.Fatal(err)
			}
			opts := []headless_browser.Option{
				headless_browser.WithHeadless(true),
				headless_browser.WithChromeBinPath(chrome),
				headless_browser.WithCookies(oldJar),
				headless_browser.WithExtraFlags(map[string]string{
					"host-resolver-rules":           "MAP * ~NOTFOUND, EXCLUDE localhost",
					"no-proxy-server":               "",
					"disable-background-networking": "",
				}),
			}
			b := openOwned(opts, lease, store, &browserConfig{cleanupContext: ctx, fingerprintSeed: 142}, chrome)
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
				case "www.rednote.com/":
					n := documents.Add(1)
					h.Response.SetHeader("Content-Type", "text/html;charset=utf-8")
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
			if err := page.Browser().Context(ctx).SetCookies([]*proto.NetworkCookieParam{
				{Name: "test_session", Value: "rotation_started", Domain: ".rednote.com", Path: "/", Secure: true},
			}); err != nil {
				t.Fatal(err)
			}
			b.Close()

			if documents.Load() != 2 || !sawUnchanged.Load() {
				t.Fatalf("renewal documents=%d, original snapshot held under lease during retry=%t", documents.Load(), sawUnchanged.Load())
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
					t.Fatal("renewal did not publish the verified jar with its original binding and seed")
				}
			} else if !bytes.Equal(before, after) {
				t.Fatal("failed second verification replaced the snapshot")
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
