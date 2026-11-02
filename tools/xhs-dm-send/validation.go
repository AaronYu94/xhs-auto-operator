package main

import (
	"net/url"
	"regexp"
)

var platformUID = regexp.MustCompile(`^[0-9a-fA-F]{24}$`)

var profilePath = regexp.MustCompile(`^/user/profile/([0-9a-fA-F]{24})/?$`)

// A display Xiaohongshu number is not a platform UID. Resolve it through the
// actual profile first; never navigate a credential-bearing browser to input hosts.
func userIDOf(profileURL string) string {
	u, err := url.Parse(profileURL)
	if err != nil || u.Scheme != "https" || u.Host != "www.xiaohongshu.com" || u.User != nil {
		return ""
	}
	match := profilePath.FindStringSubmatch(u.EscapedPath())
	if match == nil {
		return ""
	}
	return match[1]
}
