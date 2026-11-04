package xiaohongshu

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/launcher"
	"github.com/go-rod/rod/lib/proto"
)

const (
	testRednoteOrigin = "https://www.rednote.com"
	testOwnProfile    = "/user/profile/111111111111111111111111"
	testOtherProfile  = "/user/profile/222222222222222222222222"
)

func isolatedRednotePage(t *testing.T, respond func(context.Context, *rod.Hijack)) (*rod.Page, context.Context) {
	t.Helper()
	chrome := os.Getenv("XHS_SESSION_TEST_CHROME_BIN")
	if chrome == "" {
		t.Skip("set XHS_SESSION_TEST_CHROME_BIN to run the offline Chromium regression")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	path := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", path)
	if err := os.WriteFile(path+".site", []byte("rednote"), 0600); err != nil {
		t.Fatal(err)
	}
	launch := launcher.New().Context(ctx).Bin(chrome).UserDataDir(t.TempDir()).Headless(true).
		Set("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE localhost").
		Set("no-proxy-server").Set("disable-background-networking")
	control, err := launch.Launch()
	if err != nil {
		if launch.PID() != 0 {
			launch.Kill()
		}
		t.Fatal(err)
	}
	t.Cleanup(launch.Cleanup)
	t.Cleanup(launch.Kill)
	browser := rod.New().Context(ctx).ControlURL(control)
	if err := browser.Connect(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = browser.Close() })
	page := browser.MustPage()
	router := page.HijackRequests()
	if err := router.Add("*", "", func(h *rod.Hijack) {
		h.Response.SetHeader("Content-Type", "text/html;charset=utf-8", "Cache-Control", "no-store")
		respond(ctx, h)
	}); err != nil {
		t.Fatal(err)
	}
	go router.Run()
	t.Cleanup(func() { _ = router.Stop() })
	return page, ctx
}

func TestIsolatedChromeRednoteProfileNavigation(t *testing.T) {
	for _, tc := range []struct {
		name, notes, wantNote string
		holdHomeAsset         bool
	}{
		{"held home image with populated notes", `[{id:"own-note",modelType:"note"}]`, "own-note", true},
		{"hydrated profile with zero notes", `[]`, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var assetRequested, profileRequested atomic.Bool
			releaseAsset := make(chan struct{})
			page, ctx := isolatedRednotePage(t, func(ctx context.Context, h *rod.Hijack) {
				switch h.Request.URL().String() {
				case testRednoteOrigin + "/":
					html := `<!doctype html><meta charset="utf-8"><a href="` + testOtherProfile + `">作者</a><a href="` + testOwnProfile + `">我</a>`
					if tc.holdHomeAsset {
						html += `<img src="/held.png">`
					}
					h.Response.SetBody(html)
				case testRednoteOrigin + "/held.png":
					assetRequested.Store(true)
					select {
					case <-releaseAsset:
					case <-ctx.Done():
					}
					h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
				case testRednoteOrigin + testOwnProfile:
					profileRequested.Store(true)
					h.Response.SetBody(`<!doctype html><meta charset="utf-8"><a href="` + testOwnProfile + `">我</a><script defer src="/hydrate.js"></script>`)
				case testRednoteOrigin + "/hydrate.js":
					select {
					case <-time.After(300 * time.Millisecond):
					case <-ctx.Done():
					}
					h.Response.SetHeader("Content-Type", "text/javascript").SetBody(fmt.Sprintf(`
window.__INITIAL_STATE__ = {user: {
  userPageData: {value: {basicInfo: {nickname: "Hydrated profile"}}},
  notes: {value: [%s, [{id:"different-tab",modelType:"note"}]]},
  activeTab: {value: {index: 0, query: "note"}}
}};`, tc.notes))
				default:
					h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
				}
			})
			defer close(releaseAsset)

			profileCtx, cancel := context.WithTimeout(ctx, 7*time.Second)
			defer cancel()
			start := time.Now()
			got, err := NewUserProfileAction(page).GetMyProfileViaSidebar(profileCtx, TabNotes)
			t.Logf("elapsed=%s held home image requested=%t own profile requested=%t", time.Since(start).Round(time.Millisecond), assetRequested.Load(), profileRequested.Load())
			if err != nil {
				t.Fatalf("read own profile: %v", err)
			}
			if !profileRequested.Load() || assetRequested.Load() != tc.holdHomeAsset || profileCtx.Err() != nil {
				t.Fatal("did not navigate to the own profile within the budget with the expected home asset state")
			}
			info, err := page.Info()
			if err != nil || info.URL != testRednoteOrigin+testOwnProfile {
				t.Fatalf("did not finish on the exact own profile route: %v, %v", info, err)
			}
			if got == nil || got.UserBasicInfo.Nickname != "Hydrated profile" {
				t.Fatalf("did not read the hydrated profile: %+v", got)
			}
			if tc.wantNote == "" {
				if len(got.Feeds) != 0 {
					t.Fatalf("the empty notes tab picked up notes from another tab: %+v", got.Feeds)
				}
			} else if len(got.Feeds) != 1 || got.Feeds[0].ID != tc.wantNote {
				t.Fatalf("did not read the hydrated own notes: %+v", got.Feeds)
			}
		})
	}
}

func TestIsolatedChromeRednoteOwnProfileLinkGuard(t *testing.T) {
	for _, tc := range []struct {
		name, pageURL, href, text string
	}{
		{"public profile link", testRednoteOrigin + "/", testOtherProfile, "作者"},
		{"non-profile own link", testRednoteOrigin + "/", testOwnProfile + "/extra", "我"},
		{"cross-site own link", testRednoteOrigin + "/", "https://www.xiaohongshu.com" + testOwnProfile, "我"},
		{"lookalike page", "https://www.rednote.com.example.test/", testOwnProfile, "我"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			page, _ := isolatedRednotePage(t, func(_ context.Context, h *rod.Hijack) {
				if h.Request.URL().String() != tc.pageURL {
					h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
					return
				}
				h.Response.SetBody(fmt.Sprintf(`<!doctype html><meta charset="utf-8"><a href="%s">%s</a>`, tc.href, tc.text))
			})
			page.MustNavigate(tc.pageURL).MustWaitLoad()
			link, err := page.Eval(OwnProfileScript)
			if err != nil || link.Value.String() != "" {
				t.Fatalf("expected invalid own link to be rejected: %v, %v", link, err)
			}
		})
	}
}
