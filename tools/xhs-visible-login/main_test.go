package main

import (
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"os"
	"path/filepath"
	"testing"
)

func TestMainlandVerificationOrigin(t *testing.T) {
	for _, raw := range []string{"https://www.xiaohongshu.com/explore", "https://www.xiaohongshu.com/user/profile/123"} {
		if !isMainlandURL(raw) {
			t.Fatalf("mainland origin rejected: %s", raw)
		}
	}
	for _, raw := range []string{"https://www.rednote.com/explore", "https://www.xiaohongshu.com.evil.test/", "http://www.xiaohongshu.com/", "invalid"} {
		if isMainlandURL(raw) {
			t.Fatalf("non-mainland origin accepted: %s", raw)
		}
	}
}

func TestLoginSiteIsolation(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	if loginURL() != exploreURL {
		t.Fatal("mainland default changed")
	}
	for _, site := range []string{"https://evil.test", "REDNOTE", ""} {
		if err := os.WriteFile(p+".site", []byte(site), 0600); err != nil {
			t.Fatal(err)
		}
		if loginURL() != exploreURL {
			t.Fatal("invalid site accepted")
		}
	}
	if err := os.WriteFile(p+".site", []byte("rednote\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if loginURL() != "https://www.rednote.com/" {
		t.Fatal("Rednote routing failed")
	}
	if loginEntryURL() != "https://www.rednote.com/login" {
		t.Fatal("scan must open the login route directly")
	}
	t.Setenv("COOKIES_PATH", filepath.Join(t.TempDir(), "cookies.json"))
	if loginURL() != exploreURL {
		t.Fatal("Rednote leaked to another account")
	}
	if loginEntryURL() != exploreURL {
		t.Fatal("mainland login entry changed")
	}
}

func TestTrustedContinuationOrigins(t *testing.T) {
	for raw, want := range map[string]string{
		"https://www.rednote.com/": "rednote", "https://www.xiaohongshu.com/explore": "mainland",
		"https://www.rednote.com.evil.test/": "", "http://www.rednote.com/": "",
		"https://user@www.rednote.com/": "", "https://www.rednote.com:443/": "",
	} {
		if got := trustedSite(raw); got != want {
			t.Fatalf("%s: %s", raw, got)
		}
	}
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	if continuationAllowed() {
		t.Fatal("existing instance opted in without permission")
	}
	os.WriteFile(p+".continuation", []byte("enabled"), 0600)
	if !continuationAllowed() {
		t.Fatal("opt-in ignored")
	}
}

func TestSeedOnlyFileDoesNotTriggerLoginProbe(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	store := cookies.NewLoadCookie(p)
	if hasSavedSession(store) {
		t.Fatal("missing cookies considered authenticated session")
	}
	if err := store.SaveSeed(123); err != nil {
		t.Fatal(err)
	}
	if hasSavedSession(store) {
		t.Fatal("fingerprint seed must not trigger a login probe")
	}
	if err := store.SaveCookies([]byte(`[{"name":"web_session","value":"test","domain":".xiaohongshu.com"}]`)); err != nil {
		t.Fatal(err)
	}
	if !hasSavedSession(store) {
		t.Fatal("saved cookies ignored")
	}
}
