package xiaohongshu

import (
	"os"
	"path/filepath"
	"testing"
)

func TestSiteURLIsolation(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	url := "https://www.xiaohongshu.com/explore"
	if SiteURL(url) != url {
		t.Fatal("mainland instance changed")
	}
	if err := os.WriteFile(p+".site", []byte("rednote\n"), 0600); err != nil {
		t.Fatal(err)
	}
	for input, want := range map[string]string{
		url: "https://www.rednote.com/",
		"https://www.xiaohongshu.com/explore/abc?x=1":   "https://www.rednote.com/discovery/item/abc?x=1",
		"https://www.xiaohongshu.com.evil.test/explore": "https://www.xiaohongshu.com.evil.test/explore",
	} {
		if got := SiteURL(input); got != want {
			t.Fatalf("%s => %s, want %s", input, got, want)
		}
	}
	t.Setenv("COOKIES_PATH", filepath.Join(t.TempDir(), "cookies.json"))
	if SiteURL(url) != url {
		t.Fatal("site leaked between accounts")
	}
}

func TestSiteToolPolicyChangesWithoutProcessRestart(t *testing.T) {
	p := filepath.Join(t.TempDir(), "cookies.json")
	t.Setenv("COOKIES_PATH", p)
	if !SiteToolAllowed("publish_content") {
		t.Fatal("mainland behavior changed")
	}
	os.WriteFile(p+".site", []byte("rednote"), 0600)
	for _, name := range []string{"publish_content", "send_message", "post_comment", "get_login_qrcode", "search_feeds"} {
		if SiteToolAllowed(name) {
			t.Fatalf("Rednote permits %s", name)
		}
	}
	for _, name := range []string{"get_my_profile", "check_login_status", "delete_cookies"} {
		if !SiteToolAllowed(name) {
			t.Fatalf("Rednote blocks %s", name)
		}
	}
	os.WriteFile(p+".site", []byte("mainland"), 0600)
	if !SiteToolAllowed("search_feeds") {
		t.Fatal("mainland route not restored")
	}
}
