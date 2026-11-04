package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/launcher"
)

const fixtureQR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1ioAAAAASUVORK5CYII="

func qrFixture(t *testing.T, html string) *rod.Page {
	t.Helper()
	bin := os.Getenv("XHS_SESSION_TEST_CHROME_BIN")
	if bin == "" {
		t.Skip("set XHS_SESSION_TEST_CHROME_BIN for offline Chromium")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	t.Cleanup(cancel)
	l := launcher.New().Context(ctx).Bin(bin).UserDataDir(t.TempDir()).Headless(true).Set("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE localhost").Set("no-proxy-server").Set("disable-background-networking")
	control, err := l.Launch()
	if err != nil {
		if l.PID() != 0 {
			l.Kill()
		}
		t.Fatal(err)
	}
	t.Cleanup(l.Cleanup)
	t.Cleanup(l.Kill)
	b := rod.New().Context(ctx).ControlURL(control)
	if err = b.Connect(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = b.Close() })
	p := b.MustPage()
	r := p.HijackRequests()
	if err = r.Add("*", "", func(h *rod.Hijack) {
		h.Response.SetHeader("Content-Type", "text/html; charset=utf-8")
		h.Response.SetBody(html)
	}); err != nil {
		t.Fatal(err)
	}
	go r.Run()
	t.Cleanup(func() { _ = r.Stop() })
	p.MustNavigate("https://www.xiaohongshu.com/explore").MustWaitLoad()
	return p
}
func TestIsolatedChromeQRRefresh(t *testing.T) {
	t.Run("expired control refreshes then exports", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><div class="qrcode"><img class="qrcode-img" src="`+fixtureQR+`" onclick="window.imageClicks=(window.imageClicks||0)+1"><div class="status"><div class="status-text">二维码已过期</div><div class="status-desc refresh" onclick="window.refreshClicks=(window.refreshClicks||0)+1;this.parentElement.remove()">点击刷新</div></div></div></div>`)
		path := filepath.Join(t.TempDir(), "qr.png")
		last := copyQR(p, path, nil)
		if len(last) != 0 {
			t.Fatal("exported expired QR")
		}
		if p.MustEval(`() => window.refreshClicks||0`).Int() != 1 {
			t.Fatal("refresh control was not clicked")
		}
		last = copyQR(p, path, last)
		if len(last) == 0 {
			t.Fatal("fresh QR not exported")
		}
		if p.MustEval(`() => window.imageClicks||0`).Int() != 0 {
			t.Fatal("clicked QR image")
		}
		if stage, err := os.ReadFile(path + ".stage"); err != nil || string(stage) != "login" {
			t.Fatal("missing login stage", err)
		}
	})
	t.Run("hidden expiry does not discard valid image", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><div class="qrcode"><img class="qrcode-img" src="`+fixtureQR+`"><div style="opacity:0"><div class="status-text">二维码已过期</div></div></div></div>`)
		if len(copyQR(p, filepath.Join(t.TempDir(), "qr.png"), nil)) == 0 {
			t.Fatal("hidden expiry discarded valid QR")
		}
	})
	t.Run("expired without refresh never clicks image", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><div class="qrcode"><img class="qrcode-img" src="`+fixtureQR+`" onclick="window.imageClicks=1"><div class="status-text">二维码已失效</div></div><button onclick="window.other=1">刷新</button></div>`)
		for i := 0; i < 3; i++ {
			if len(copyQR(p, filepath.Join(t.TempDir(), "qr.png"), nil)) != 0 {
				t.Fatal("expired QR exported")
			}
		}
		if p.MustEval(`() => Boolean(window.imageClicks||window.other)`).Bool() {
			t.Fatal("unrelated control clicked")
		}
	})
	t.Run("refresh is bounded and debounced", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><div class="qrcode"><img class="qrcode-img" src="`+fixtureQR+`"><div class="status-text">已过期</div><div class="status-desc refresh" onclick="window.clicks=(window.clicks||0)+1">刷新</div></div></div><script>window.clock=100000;Date.now=()=>window.clock</script>`)
		for i := 0; i < 10; i++ {
			p.MustEval(qrScript)
		}
		if p.MustEval(`() => window.clicks||0`).Int() != 1 {
			t.Fatal("refresh not debounced")
		}
		for i := 0; i < 10; i++ {
			p.MustEval(`() => {window.clock+=6000; const img=document.querySelector("img.qrcode-img");img.replaceWith(img.cloneNode())}`)
			p.MustEval(qrScript)
		}
		if p.MustEval(`() => window.clicks||0`).Int() != 3 {
			t.Fatal("refresh attempts not bounded")
		}
	})
	t.Run("new image retains stage cooldown", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><div class="qrcode"><img class="qrcode-img" src="`+fixtureQR+`"><div class="status-text">已过期</div><div class="status-desc refresh" onclick="window.clicks=(window.clicks||0)+1">刷新</div></div></div><script>window.clock=100000;Date.now=()=>window.clock</script>`)
		p.MustEval(qrScript)
		p.MustEval(`() => {window.clock+=2000;document.querySelector('img.qrcode-img').src+='#changed'}`)
		p.MustEval(qrScript)
		if p.MustEval(`() => window.clicks||0`).Int() != 1 {
			t.Fatal("new image bypassed stage cooldown")
		}
		p.MustEval(`() => {window.clock+=3000}`)
		p.MustEval(qrScript)
		if p.MustEval(`() => window.clicks||0`).Int() != 2 {
			t.Fatal("new image did not refresh after cooldown")
		}
		for i := 0; i < 5; i++ {
			p.MustEval(`() => {window.clock+=5000}`)
			p.MustEval(qrScript)
		}
		if p.MustEval(`() => window.clicks||0`).Int() != 4 {
			t.Fatal("new image did not retain three-attempt cap")
		}
	})
	t.Run("security takes priority and missing security image blocks login", func(t *testing.T) {
		p := qrFixture(t, `<div class="captcha-modal-content"><img class="qrcode-img" src="`+fixtureQR+`"></div><div class="login-container"><img class="qrcode-img" src="`+fixtureQR+`"></div>`)
		path := filepath.Join(t.TempDir(), "qr.png")
		copyQR(p, path, nil)
		s, _ := os.ReadFile(path + ".stage")
		if string(s) != "verify" {
			t.Fatal("security QR lost priority")
		}
		p.MustEval(`() => document.querySelector('.captcha-modal-content img').remove()`)
		if len(copyQR(p, path, nil)) != 0 {
			t.Fatal("login QR shown during security check")
		}
	})
	t.Run("untrusted origin and cancelled reads do not export", func(t *testing.T) {
		p := qrFixture(t, `<div class="login-container"><img class="qrcode-img" src="`+fixtureQR+`"></div>`)
		p.MustNavigate("https://example.test/").MustWaitLoad()
		path := filepath.Join(t.TempDir(), "qr.png")
		if len(copyQR(p, path, nil)) != 0 {
			t.Fatal("untrusted origin exported")
		}
		ctx, cancel := context.WithCancel(p.GetContext())
		cancel()
		start := time.Now()
		if len(copyQR(p.Context(ctx), path, nil)) != 0 || time.Since(start) > time.Second {
			t.Fatal("cancelled read did not stop")
		}
	})

}
