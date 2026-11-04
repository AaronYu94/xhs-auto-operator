package xiaohongshu

import (
	"context"
	"errors"
	"os"
	"strings"
	"time"

	"github.com/go-rod/rod"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
)

// A per-instance sidecar chooses the site. Never remap or copy cookie domains.
func RednoteEnabled() bool {
	b, err := os.ReadFile(cookies.GetCookiesFilePath() + ".site")
	return err == nil && strings.TrimSpace(string(b)) == "rednote"
}

func SiteURL(original string) string {
	if !RednoteEnabled() {
		return original
	}
	const base = "https://www.xiaohongshu.com"
	if original != base && !strings.HasPrefix(original, base+"/") {
		return original
	}
	path := strings.TrimPrefix(original, base)
	if path == "/explore" {
		path = "/"
	}
	if strings.HasPrefix(path, "/explore/") {
		path = "/discovery/item/" + strings.TrimPrefix(path, "/explore/")
	}
	return "https://www.rednote.com" + path
}

// Shared by login detection and profile navigation: only the signed-in "我"
// navigation entry counts, never a profile link on a public feed card.
const OwnProfileScript = `() => {
  if (location.origin !== 'https://www.rednote.com') return '';
  const link = [...document.querySelectorAll('a[href]')].find(a =>
    a.textContent.trim() === '我' && /^\/user\/profile\/[a-f0-9]{24}\/?$/.test(new URL(a.href).pathname));
  if (!link) return '';
  const u = new URL(link.href);
  return u.origin === location.origin ? u.href : '';
}`

func WaitOwnProfile(page *rod.Page) string {
	for i := 0; i < 10; i++ {
		link, err := page.Eval(OwnProfileScript)
		if err == nil && link.Value.String() != "" {
			return link.Value.String()
		}
		time.Sleep(time.Second)
	}
	return ""
}

// Checked on every invocation, including already-initialized MCP sessions.
func SiteToolAllowed(tool string) bool {
	if !RednoteEnabled() {
		return true
	}
	return tool == "check_login_status" || tool == "get_my_profile" || tool == "get_my_identity" || tool == "delete_cookies"
}

// Profile navigation waits only for the trusted own link and carries that same
// observation to Navigate. The legacy login/explore probes remain unchanged.
func waitRednoteProfileLink(page *rod.Page) (string, error) {
	ctx, cancel := context.WithTimeoutCause(page.GetContext(), 16*time.Second,
		errors.New("Rednote own-profile link unavailable"))
	defer cancel()
	page = page.Context(ctx)
	poll := time.NewTicker(200 * time.Millisecond)
	defer poll.Stop()
	for {
		if err := context.Cause(ctx); err != nil {
			return "", err
		}
		link, err := page.Eval(OwnProfileScript)
		if cause := context.Cause(ctx); cause != nil {
			return "", cause
		}
		if err != nil {
			return "", err
		}
		if href := link.Value.String(); href != "" {
			return href, nil
		}
		select {
		case <-ctx.Done():
			return "", context.Cause(ctx)
		case <-poll.C:
		}
	}
}
