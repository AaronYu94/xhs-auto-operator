package main

import "testing"

func TestRecipientProfileValidation(t *testing.T) {
	uid := "5f93d2cd000000000101ed7b"
	for _, url := range []string{
		"https://www.xiaohongshu.com/user/profile/" + uid,
		"https://www.xiaohongshu.com/user/profile/" + uid + "?xsec_token=public-token",
	} {
		if got := userIDOf(url); got != uid {
			t.Errorf("valid profile rejected: %q", got)
		}
	}
	for _, url := range []string{
		"https://www.xiaohongshu.com/user/profile/186700960",
		"https://evil.example/user/profile/" + uid,
		"https://www.xiaohongshu.com.evil.example/user/profile/" + uid,
		"http://www.xiaohongshu.com/user/profile/" + uid,
		"https://user:secret@www.xiaohongshu.com/user/profile/" + uid,
		"https://www.xiaohongshu.com:8443/user/profile/" + uid,
		"https://www.xiaohongshu.com/explore/" + uid,
		"https://www.xiaohongshu.com/user/profile/" + uid + "/extra",
		"https://www.xiaohongshu.com/user/profile/",
	} {
		if got := userIDOf(url); got != "" {
			t.Errorf("unsafe/unresolved recipient accepted: %s -> %s", url, got)
		}
	}
}
