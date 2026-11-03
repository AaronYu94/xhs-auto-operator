package sessionidentity

import (
	"context"
	"fmt"
	"strings"
	"testing"
)

const testIdentityUID = "5a5ad21f4eacab4fe4b19852"
const testIdentityOrigin = "https://www.xiaohongshu.com/explore"
const testIdentityLink = "https://www.xiaohongshu.com/user/profile/" + testIdentityUID
const testIdentityData = `{"userId":"` + testIdentityUID + `","userBasicInfo":{"nickname":"Own account"},"feeds":[]}`

func TestIdentityOriginAndUID(t *testing.T) {
	for _, link := range []string{testIdentityLink, testIdentityLink + "/?tab=note"} {
		uid, err := UID(link, testIdentityOrigin)
		if err != nil || uid != testIdentityUID {
			t.Fatalf("%s: %s %v", link, uid, err)
		}
	}
	for _, link := range []string{"", "https://evil.test/user/profile/" + testIdentityUID, "https://www.rednote.com/user/profile/" + testIdentityUID, "http://www.xiaohongshu.com/user/profile/" + testIdentityUID, "https://u@www.xiaohongshu.com/user/profile/" + testIdentityUID, testIdentityLink + "/other", "https://www.xiaohongshu.com/user/profile/123"} {
		if _, err := UID(link, testIdentityOrigin); err == nil {
			t.Fatalf("accepted %s", link)
		}
	}
	if _, err := UID("https://evil.test/user/profile/"+testIdentityUID, "https://evil.test/"); err == nil {
		t.Fatal("accepted foreign origin")
	}
}

func TestIdentityPrefersCurrentStateAndWaitsForHydration(t *testing.T) {
	navigations, reads := 0, 0
	result, err := readMyIdentity(context.Background(), testIdentityOrigin, func(url string) error {
		navigations++
		if url != testIdentityOrigin {
			t.Fatalf("unnecessary profile navigation: %s", url)
		}
		return nil
	}, func(script string, args ...any) (string, error) {
		if script == LinkScript {
			return testIdentityLink, nil
		}
		if len(args) != 2 || args[0] != testIdentityLink || args[1] != true {
			t.Fatal("not current state read")
		}
		reads++
		if reads < 3 {
			return "", nil
		}
		return testIdentityData, nil
	}, func(context.Context) error { return nil })
	if err != nil || result["userId"] != testIdentityUID || navigations != 1 || reads != 3 {
		t.Fatalf("%v %v nav=%d reads=%d", result, err, navigations, reads)
	}
}

func TestIdentityFallsBackOnlyAfterBoundedCurrentStateWait(t *testing.T) {
	navigations, currentReads, profileReads := 0, 0, 0
	result, err := readMyIdentity(context.Background(), testIdentityOrigin, func(url string) error {
		navigations++
		if navigations == 2 && url != testIdentityLink {
			t.Fatal("wrong fallback")
		}
		return nil
	}, func(script string, args ...any) (string, error) {
		if script == LinkScript {
			return testIdentityLink, nil
		}
		if args[1] == true {
			currentReads++
			return "", nil
		}
		profileReads++
		return testIdentityData, nil
	}, func(context.Context) error { return nil })
	if err != nil || result["userId"] != testIdentityUID || navigations != 2 || currentReads != 40 || profileReads != 1 {
		t.Fatalf("%v %v nav=%d current=%d profile=%d", result, err, navigations, currentReads, profileReads)
	}
}

func TestIdentityRejectsConflictsWithoutFallback(t *testing.T) {
	for _, raw := range []string{`{"identityError":"guest or mismatch"}`, `{"userId":"other"}`, `null`, `invalid`} {
		navigations := 0
		_, err := readMyIdentity(context.Background(), testIdentityOrigin, func(string) error { navigations++; return nil }, func(script string, args ...any) (string, error) {
			if script == LinkScript {
				return testIdentityLink, nil
			}
			return raw, nil
		}, func(context.Context) error { return nil })
		if err == nil || navigations != 1 {
			t.Fatalf("accepted or fell back: %s (%v)", raw, err)
		}
	}
}

func TestIdentityUnavailableIsBoundedAndCancellationStopsFallback(t *testing.T) {
	for _, canceled := range []bool{false, true} {
		navigations, reads, waits := 0, 0, 0
		_, err := readMyIdentity(context.Background(), testIdentityOrigin, func(string) error { navigations++; return nil }, func(script string, args ...any) (string, error) {
			if script == LinkScript {
				return testIdentityLink, nil
			}
			if script == identityFailureScript {
				return `{}`, nil
			}
			reads++
			return "", nil
		}, func(context.Context) error {
			waits++
			if canceled {
				return context.Canceled
			}
			return nil
		})
		if err == nil {
			t.Fatal("accepted missing state")
		}
		if canceled {
			if err != context.Canceled || navigations != 1 || waits != 1 {
				t.Fatalf("cancellation: %v", err)
			}
		} else if navigations != 2 || reads != 100 {
			t.Fatalf("not bounded: nav=%d reads=%d", navigations, reads)
		}
	}
}

func TestIdentityDoesNotReuseDisappearedNavigation(t *testing.T) {
	calls, navigations := 0, 0
	_, err := readMyIdentity(context.Background(), testIdentityOrigin, func(string) error { navigations++; return nil }, func(script string, args ...any) (string, error) {
		if script == LinkScript {
			calls++
			if calls == 1 {
				return testIdentityLink, nil
			}
			return "", fmt.Errorf("not ready")
		}
		return "", nil
	}, func(context.Context) error { return nil })
	if err == nil || navigations != 1 {
		t.Fatal("reused stale own navigation")
	}
}

func TestIdentityFailureDiagnosticsDoNotExposeRawErrorsOrPageValues(t *testing.T) {
	_, err := readMyIdentity(context.Background(), testIdentityOrigin, func(string) error { return nil }, func(script string, args ...any) (string, error) {
		if script == identityFailureScript {
			return `{"readyState":"complete","origin":"https://secret.example/token","pathKind":"SECRET","routeShape":"/website-login/error/SECRET","ownLinks":2,"uniqueOwnUIDs":1,"secret":"SECRET"}`, nil
		}
		return "", fmt.Errorf("SECRET cookies or CDP URL")
	}, func(context.Context) error { return nil })
	if err == nil || strings.Contains(err.Error(), "SECRET") || strings.Contains(err.Error(), "secret.example") {
		t.Fatalf("unsafe diagnostic: %v", err)
	}
	for _, want := range []string{`"link_reads":40`, `"link_transport":40`, `"readyState":"complete"`, `"origin":"other"`, `"ownLinks":2`, `"uniqueOwnUIDs":1`} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("missing %s in %v", want, err)
		}
	}
}

func TestIdentityFailureDiagnosticProjectionErrorIsCategorized(t *testing.T) {
	err := identityUnavailable("unavailable", map[string]int{"link_empty": 40}, func(string, ...any) (string, error) { return "", context.DeadlineExceeded })
	if !strings.Contains(err.Error(), `"snapshotError":"deadline"`) {
		t.Fatal(err)
	}
}

func TestIdentityRouteShapeRedactsUnknownAndIdentitySegments(t *testing.T) {
	for input, want := range map[string]string{"/website-login/error/secret-token": "/website-login/error/[redacted]", "/user/profile/" + testIdentityUID: "/user/profile/[redacted]", "/login?token=SECRET": "/[redacted]"} {
		if got := identityRouteShape(input); got != want {
			t.Fatalf("got %s want %s", got, want)
		}
	}
}

func TestClassifiesOnlyPositiveIdentityFailureEvidence(t *testing.T) {
	good := identityFailureSnapshot{ReadyState: "complete", Origin: "https://www.xiaohongshu.com", PathKind: "explore", RouteShape: "/explore"}
	for _, tc := range []struct {
		name   string
		change func(*identityFailureSnapshot)
		want   State
	}{
		{"missing DOM", func(s *identityFailureSnapshot) {}, Unknown},
		{"loaded login", func(s *identityFailureSnapshot) { s.LoginVisible = true }, LoggedOut},
		{"visible challenge", func(s *identityFailureSnapshot) { s.ChallengeVisible = true }, Challenge},
		{"still loading", func(s *identityFailureSnapshot) { s.LoginVisible = true; s.ReadyState = "loading" }, Unknown},
		{"conflicting authenticated evidence", func(s *identityFailureSnapshot) { s.LoginVisible = true; s.OwnLinks = 1 }, Unknown},
		{"untrusted route", func(s *identityFailureSnapshot) { s.LoginVisible = true; s.Origin = "other" }, Unknown},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := good
			tc.change(&s)
			if got := classify(s, good.Origin); got != tc.want {
				t.Fatalf("got %s want %s", got, tc.want)
			}
		})
	}
}
