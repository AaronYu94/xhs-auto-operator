// xhs-visible-login: log a xiaohongshu-mcp instance in through a VISIBLE browser window.
//
// Xiaohongshu rejects QR logins scanned from the instance's headless browser (the phone shows "fail to login" and the
// instance never sees the scan). Upstream's cmd/login opens a visible window but waits on one page element with
// MustElement, which panics ("Session with given id not found") when the page target changes after the scan, before
// the cookies are saved. This helper uses the same browser binary and fingerprint seed as the instance (it is built
// against the local xiaohongshu-mcp source), watches cookies at the browser level, saves them once web_session changes
// and only reports success after a fresh page sees the logged-in session.
//
// Usage: COOKIES_PATH=<instance dir>/cookies.json xhs-visible-login [-timeout 300] [-qr <path>]
// With -qr the helper also copies the login QR code shown in its window to <path> (PNG, rewritten whenever the page
// renews it), so a window on a host nobody can see — a server under a virtual display — can still be scanned: the
// console shows that image. The QR is the real window's, so the scan is the visible browser's, not a headless one's.
// Output contains exactly one of LOGIN_OK / LOGIN_TIMEOUT / LOGIN_FAILED (src/providers/xhs/visible-login.ts parses it).
// Build: scripts/xhs-mcp-fleet.sh build-login-helper (needs Go and XHS_MCP_SRC = the xiaohongshu-mcp source checkout).
package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"flag"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/proto"
	"github.com/sirupsen/logrus"
	"github.com/xpzouying/xiaohongshu-mcp/browser"
	"github.com/xpzouying/xiaohongshu-mcp/configs"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
)

const exploreURL = "https://www.xiaohongshu.com/explore"

var continuedSite string

func rednoteEnabled() bool {
	if continuedSite != "" {
		return continuedSite == "rednote"
	}
	b, err := os.ReadFile(cookies.GetCookiesFilePath() + ".site")
	return err == nil && strings.TrimSpace(string(b)) == "rednote"
}

func loginURL() string {
	if rednoteEnabled() {
		return "https://www.rednote.com/"
	}
	return exploreURL
}

// Rednote's home page does not always open the login modal automatically.
// Keep session checks on the home page; start a new scan at the login route.
func loginEntryURL() string {
	if rednoteEnabled() {
		return "https://www.rednote.com/login"
	}
	return exploreURL
}

const ownProfileScript = `() => {
  if (!['https://www.rednote.com','https://www.xiaohongshu.com'].includes(location.origin)) return '';
  const a = [...document.querySelectorAll('a[href]')].find(a =>
    a.textContent.trim() === '我' && /^\/user\/profile\/[a-f0-9]{24}\/?$/.test(new URL(a.href).pathname));
  if (!a) return '';
  const u = new URL(a.href);
  return u.origin === location.origin ? u.href : '';
}`

func rednoteReady(page *rod.Page) bool {
	r, err := page.Timeout(5 * time.Second).Eval(ownProfileScript)
	return err == nil && strings.HasPrefix(r.Value.String(), "https://www.rednote.com/user/profile/")
}

func continuationAllowed() bool {
	b, err := os.ReadFile(cookies.GetCookiesFilePath() + ".continuation")
	return err == nil && strings.TrimSpace(string(b)) == "enabled"
}

func trustedSite(raw string) string {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.User != nil || u.Port() != "" {
		return ""
	}
	switch u.Host {
	case "www.rednote.com":
		return "rednote"
	case "www.xiaohongshu.com":
		return "mainland"
	}
	return ""
}

func webSession(cks []*proto.NetworkCookie) string {
	for _, c := range cks {
		if c.Name == "web_session" {
			return c.Value
		}
	}
	return ""
}

func isMainlandURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Scheme == "https" && u.Hostname() == "www.xiaohongshu.com"
}

// loggedIn checks the session on a fresh page; upstream's check uses Must* calls, so panics count as "not logged in".
func loggedIn(b interface{ NewPage() *rod.Page }) (ok bool, err error) {
	defer func() {
		if r := recover(); r != nil {
			ok, err = false, fmt.Errorf("login check failed: %v", r)
		}
	}()
	page := b.NewPage()
	defer page.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
	defer cancel()
	page = page.Context(ctx)
	// Select the actual origin explicitly. Adapter sidecars are committed only
	// after this check, so they may still describe the previous site.
	expected := "mainland"
	if rednoteEnabled() {
		expected = "rednote"
	}
	if err := page.Navigate(loginURL()); err != nil {
		return false, err
	}
	for i := 0; i < 10; i++ {
		link, err := page.Eval(ownProfileScript)
		if err == nil && link.Value.String() != "" && trustedSite(link.Value.String()) == expected {
			return true, nil
		}
		time.Sleep(time.Second)
	}
	return false, nil
}

// qrScript finds the QR code the page currently asks for: the identity check Xiaohongshu shows after the scan of a
// login from a new device (「请通过验证 … 扫码验证身份」) first, then the login modal's. An expired code is clicked,
// which is how the page itself renews it.
const qrScript = `() => {
  for (const [stage, box] of [['verify', '.captcha-modal-content'], ['login', '.login-container']]) {
    const root = document.querySelector(box);
    if (!root || root.getClientRects().length === 0) continue;
    const img = root && root.querySelector('img.qrcode-img');
    if (!img || !img.src) continue;
    if (/已过期|已失效/.test(root.innerText)) { img.click(); return { stage, src: '' }; }
    return { stage, src: img.src };
  }
  return { stage: '', src: '' };
}`

// Only report observable states; absence of a QR does not prove login success.
const loginProgressScript = `(rednote) => {
  if (location.hostname === 'www.rednote.com' && !rednote) return 'unsupported_site';
  const visible = el => el && el.getClientRects().length > 0;
  const security = document.querySelector('.captcha-modal-content');
  if (visible(security)) return 'security_check';
  const own = [...document.querySelectorAll('a[href]')].find(a => a.textContent.trim() === '我' && /^\/user\/profile\/[a-f0-9]{24}\/?$/.test(new URL(a.href).pathname));
  if (visible(own)) return 'saving_session';
  const login = document.querySelector('.login-container');
  if (visible(login) && /扫码成功|请在手机.*确认|手机端确认/.test(login.innerText)) return 'waiting_confirmation';
  return visible(login) ? 'waiting_scan' : 'checking_session';
}`

func writeProgress(page *rod.Page, path string) string {
	res, err := page.Timeout(5*time.Second).Eval(loginProgressScript, rednoteEnabled())
	if err != nil {
		return ""
	}
	stage := res.Value.String()
	writeProgressMarker(path, stage)
	return stage
}

func writeProgressMarker(path, stage string) {
	if path != "" {
		tmp := path + ".progress.tmp"
		if os.WriteFile(tmp, []byte(stage), 0o640) == nil {
			_ = os.Rename(tmp, path+".progress")
		}
	}
}

// copyQR writes the QR image the page asks for (a data: URL) to path when it changed, and the step it belongs to
// ("login" / "verify") to path+".stage". A page between states simply has no QR yet. Returns what is on disk now.
func copyQR(page *rod.Page, path string, last []byte) []byte {
	res, err := page.Timeout(5 * time.Second).Eval(qrScript)
	if err != nil {
		return last
	}
	stage, src := res.Value.Get("stage").String(), res.Value.Get("src").String()
	const prefix = "data:image/png;base64,"
	if stage == "" || !strings.HasPrefix(src, prefix) {
		_ = os.Remove(path)
		_ = os.Remove(path + ".stage")
		return nil
	}
	img, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(src, prefix))
	if err != nil || len(img) == 0 || bytes.Equal(img, last) {
		return last
	}
	write := func(p string, data []byte) error {
		tmp := filepath.Join(filepath.Dir(p), "."+filepath.Base(p)+".tmp")
		if err := os.WriteFile(tmp, data, 0o640); err != nil {
			return err
		}
		return os.Rename(tmp, p)
	}
	if write(path+".stage", []byte(stage)) != nil || write(path, img) != nil {
		return last
	}
	logrus.Infof("QR_READY: %s (%s)", path, stage)
	return img
}

func hasSavedSession(store cookies.Cookier) bool {
	data, err := store.LoadCookies()
	if err != nil {
		return false
	}
	var values []json.RawMessage
	return json.Unmarshal(data, &values) == nil && len(values) > 0
}

func run(timeout time.Duration, qrPath string) (code int) {
	if qrPath != "" {
		_ = os.Remove(qrPath)
		_ = os.Remove(qrPath + ".stage")
		_ = os.Remove(qrPath + ".progress")
	}
	path := cookies.GetCookiesFilePath()
	store := cookies.NewLoadCookie(path)
	b := browser.NewBrowser(false, browser.WithFingerprintSeed(configs.ResolveFingerprintSeed(store)))
	defer b.Close()
	store = b.SessionStore()
	defer func() {
		if r := recover(); r != nil {
			logrus.Errorf("LOGIN_FAILED: %v", r)
			code = 1
		}
	}()

	if hasSavedSession(store) {
		if ok, _ := loggedIn(b); ok {
			logrus.Info("LOGIN_OK: already logged in")
			return 0
		}
	}

	page := b.NewPage()
	rb := page.Browser()
	if err := page.Navigate(loginEntryURL()); err != nil {
		logrus.Errorf("LOGIN_FAILED: could not open %s: %v", loginEntryURL(), err)
		return 1
	}
	// QR readiness is polled below; do not delay every fresh login by a fixed sleep.
	initial, err := rb.GetCookies()
	if err != nil {
		logrus.Errorf("LOGIN_FAILED: could not read browser cookies: %v", err)
		return 1
	}
	seen := webSession(initial)
	logrus.Infof("login window open; scan the QR code with the Xiaohongshu app (cookies: %s)", path)

	var qr []byte
	if qrPath != "" {
		// a QR left behind would look scannable after the window is gone
		defer os.Remove(qrPath)
		defer os.Remove(qrPath + ".stage")
		defer os.Remove(qrPath + ".progress")
		defer os.Remove(qrPath + ".site")
		qr = copyQR(page, qrPath, qr)
		site := "mainland"
		if rednoteEnabled() {
			site = "rednote"
		}
		_ = os.WriteFile(qrPath+".site", []byte(site), 0640)
	}
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		time.Sleep(2 * time.Second)
		progress := writeProgress(page, qrPath)
		if info, err := page.Info(); err == nil && continuationAllowed() {
			site := trustedSite(info.URL)
			if site != "" && ((site == "rednote") != rednoteEnabled()) {
				continuedSite = site
				_ = os.Remove(qrPath)
				_ = os.Remove(qrPath + ".stage")
				writeProgressMarker(qrPath, "continuing_session")
				if qrPath != "" {
					_ = os.WriteFile(qrPath+".site", []byte(site), 0640)
				}
				logrus.Info("LOGIN_CONTINUE: preserving browser across trusted site redirect")
				continue
			}
		}
		if progress == "unsupported_site" && !rednoteEnabled() {
			logrus.Error("LOGIN_FAILED: site continuation is not enabled for this instance")
			return 1
		}
		if continuedSite != "" && progress != "saving_session" && progress != "security_check" {
			writeProgressMarker(qrPath, "continuing_session")
		} else if qrPath != "" {
			qr = copyQR(page, qrPath, qr)
		}
		cks, err := rb.GetCookies()
		if err != nil {
			continue // the window may be between pages
		}
		cur := webSession(cks)
		// Rednote uses a different session cookie. Verify the signed-in navigation
		// instead of guessing its name or converting mainland cookie domains.
		if rednoteEnabled() {
			if !rednoteReady(page) {
				continue
			}
		} else if (cur == "" || cur == seen) && progress != "saving_session" {
			continue
		}
		seen = cur
		// Fresh-page identity readiness below replaces a fixed post-login sleep.
		if latest, err := rb.GetCookies(); err == nil {
			cks = latest
		}
		data, err := json.Marshal(cks)
		if err != nil {
			logrus.Errorf("LOGIN_FAILED: encode cookies: %v", err)
			return 1
		}
		if err := store.SaveCookies(data); err != nil {
			logrus.Errorf("LOGIN_FAILED: save cookies to %s: %v", path, err)
			return 1
		}
		_ = os.Chmod(path, 0o600) // the file is a live session
		if ok, err := loggedIn(b); ok {
			site := "mainland"
			if rednoteEnabled() {
				site = "rednote"
			}
			if err := os.WriteFile(path+".site.tmp", []byte(site), 0600); err != nil {
				return 1
			}
			if err := os.Rename(path+".site.tmp", path+".site"); err != nil {
				return 1
			}
			logrus.Infof("LOGIN_OK: logged in; %d cookies saved to %s", len(cks), path)
			return 0
		} else {
			logrus.Warnf("session cookie changed but the login is not confirmed yet (%v); still waiting", err)
		}
	}
	logrus.Errorf("LOGIN_TIMEOUT: no confirmed login within %s", timeout)
	return 2
}

func main() {
	timeoutSec := flag.Int("timeout", 300, "seconds to wait for the QR scan")
	qrPath := flag.String("qr", "", "also copy the login QR code shown in the window to this PNG file")
	flag.Parse()
	os.Exit(run(time.Duration(*timeoutSec)*time.Second, *qrPath))
}
