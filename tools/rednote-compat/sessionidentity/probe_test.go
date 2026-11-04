package sessionidentity

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/go-rod/rod"
)

func TestIncompleteIdentityRequiresTrustedUnambiguousProjection(t *testing.T) {
	good := identityFailureSnapshot{ReadyState: "interactive", Origin: "https://www.rednote.com", PathKind: "explore", RouteShape: "/"}
	for _, tc := range []struct {
		name       string
		change     func(*identityFailureSnapshot)
		raw        func(string) string
		linkResult string
		linkErr    error
		wantRetry  bool
		wantState  State
	}{
		{name: "observed interactive page", wantRetry: true},
		{name: "still loading", change: func(s *identityFailureSnapshot) { s.ReadyState = "loading" }, wantRetry: true},
		{name: "complete but empty", change: func(s *identityFailureSnapshot) { s.ReadyState = "complete" }},
		{name: "confirmed logout", change: func(s *identityFailureSnapshot) { s.ReadyState = "complete"; s.LoginVisible = true }, wantState: LoggedOut},
		{name: "confirmed challenge", change: func(s *identityFailureSnapshot) { s.ReadyState = "complete"; s.ChallengeVisible = true }, wantState: Challenge},
		{name: "visible login while loading", change: func(s *identityFailureSnapshot) { s.LoginVisible = true }},
		{name: "visible challenge while loading", change: func(s *identityFailureSnapshot) { s.ChallengeVisible = true }},
		{name: "visible error", change: func(s *identityFailureSnapshot) { s.ErrorVisible = true }},
		{name: "wrong origin", change: func(s *identityFailureSnapshot) { s.Origin = "https://www.xiaohongshu.com" }},
		{name: "unexpected route", change: func(s *identityFailureSnapshot) { s.RouteShape = "/login" }},
		{name: "conflicting links", change: func(s *identityFailureSnapshot) { s.OwnLinks = 2; s.UniqueOwnUIDs = 2 }},
		{name: "foreign link", change: func(s *identityFailureSnapshot) { s.ForeignLinks = 1 }},
		{name: "malformed negative count", change: func(s *identityFailureSnapshot) { s.OwnLinks = -1 }},
		{name: "missing flag", raw: func(s string) string { return strings.Replace(s, `,"loginVisible":false`, "", 1) }},
		{name: "null flag", raw: func(s string) string {
			return strings.Replace(s, `"challengeVisible":false`, `"challengeVisible":null`, 1)
		}},
		{name: "invalid projection", raw: func(string) string { return "invalid" }},
		{name: "prior transport error", linkErr: errors.New("transport failure")},
		{name: "prior conflicting links", linkResult: "conflicting-own-links"},
		{name: "prior wrong origin", linkResult: "unexpected-origin"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			snapshot := good
			if tc.change != nil {
				tc.change(&snapshot)
			}
			wantState := tc.wantState
			if wantState == "" {
				wantState = Unknown
			}
			reads := 0
			_, err := readMyIdentity(context.Background(), good.Origin+"/", func(string) error { return nil }, func(script string, args ...any) (string, error) {
				switch script {
				case LinkScript:
					reads++
					if reads == 1 {
						return tc.linkResult, tc.linkErr
					}
					return "", nil
				case terminalIdentityLinkScript:
					raw, err := json.Marshal(snapshot)
					if err != nil {
						t.Fatal(err)
					}
					if tc.raw != nil {
						return snapshotPrefix + tc.raw(string(raw)), nil
					}
					return snapshotPrefix + string(raw), nil
				default:
					t.Fatal("unexpected identity read")
					return "", nil
				}
			}, func(context.Context) error { return nil })
			if err == nil || errors.Is(err, ErrIncompletePage) != tc.wantRetry || FailureState(err) != wantState {
				t.Fatalf("retry=%t state=%s error=%v", errors.Is(err, ErrIncompletePage), FailureState(err), err)
			}
		})
	}
}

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
		if script == terminalIdentityLinkScript {
			return snapshotPrefix + `{"readyState":"complete","origin":"https://secret.example/token","pathKind":"SECRET","routeShape":"/website-login/error/SECRET","ownLinks":2,"uniqueOwnUIDs":1,"secret":"SECRET"}`, nil
		}
		return "", fmt.Errorf("SECRET cookies or CDP URL")
	}, func(context.Context) error { return nil })
	if err == nil || strings.Contains(err.Error(), "SECRET") || strings.Contains(err.Error(), "secret.example") {
		t.Fatalf("unsafe diagnostic: %v", err)
	}
	for _, want := range []string{`"link_reads":80`, `"link_transport":79`, `"readyState":"complete"`, `"origin":"other"`, `"ownLinks":2`, `"uniqueOwnUIDs":1`} {
		if !strings.Contains(err.Error(), want) {
			t.Fatalf("missing %s in %v", want, err)
		}
	}
}

func TestIdentityFailureDiagnosticProjectionErrorIsCategorized(t *testing.T) {
	err := identityUnavailable("unavailable", map[string]int{"link_empty": 80}, "", context.DeadlineExceeded, testIdentityOrigin)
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
func TestIdentityLinkArrivingDuringFortiethWait(t *testing.T) {
	waits, navigations := 0, 0
	result, err := readMyIdentity(context.Background(), testIdentityOrigin,
		func(string) error { navigations++; return nil },
		func(script string, args ...any) (string, error) {
			switch script {
			case LinkScript:
				if waits >= 40 {
					return testIdentityLink, nil
				}
				return "", nil
			case identityBasicScript:
				return testIdentityData, nil
			case identityFailureScript:
				snapshot := identityFailureSnapshot{
					Origin: "https://www.xiaohongshu.com", ReadyState: "interactive", PathKind: "explore", RouteShape: "/explore",
				}
				if waits >= 40 {
					snapshot.OwnLinks, snapshot.UniqueOwnUIDs = 1, 1
				}
				raw, err := json.Marshal(snapshot)
				return string(raw), err
			default:
				t.Fatalf("unexpected script")
				return "", nil
			}
		}, func(context.Context) error { waits++; return nil })
	if err != nil || result["userId"] != testIdentityUID || navigations != 1 {
		t.Fatalf("direct read failed at wait=%d navigations=%d incomplete=%t err=%v", waits, navigations, errors.Is(err, ErrIncompletePage), err)
	}
}

func TestIdentityTerminalSample(t *testing.T) {
	for _, tc := range []struct {
		name, result, diagnostic string
		evalError                error
		wantUID, wantIncomplete  bool
	}{
		{name: "empty at sample 80", result: `snapshot:{"readyState":"interactive","origin":"https://www.xiaohongshu.com","pathKind":"explore","routeShape":"/explore","loginVisible":false,"challengeVisible":false,"errorVisible":false,"ownLinks":0,"uniqueOwnUIDs":0,"foreignLinks":0,"invalidLinks":0}`, wantIncomplete: true},
		{name: "own link at sample 80", result: testIdentityLink, wantUID: true},
		{name: "wrong origin", result: "unexpected-origin"},
		{name: "conflicting link", result: "conflicting-own-links"},
		{name: "foreign link", result: "https://www.rednote.com/user/profile/" + testIdentityUID},
		{name: "invalid link", result: testIdentityLink + "/invalid"},
		{name: "no projection", result: "", diagnostic: `"snapshotError":"invalid_projection"`},
		{name: "malformed projection", result: "snapshot:broken", diagnostic: `"snapshotError":"invalid_projection"`},
		{name: "transport error", evalError: errors.New("private CDP URL"), diagnostic: `"snapshotError":"transport"`},
		{name: "script error", evalError: &rod.EvalError{}, diagnostic: `"snapshotError":"javascript"`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			waits, samples, currentReads, navigations := 0, 0, 0, 0
			terminal := false
			result, err := readMyIdentity(context.Background(), testIdentityOrigin,
				func(string) error { navigations++; return nil },
				func(script string, args ...any) (string, error) {
					switch {
					case script == LinkScript:
						samples++
						return "", nil
					case strings.Contains(script, LinkScript) && strings.Contains(script, identityFailureScript):
						samples++
						if terminal || samples != 80 || waits != 79 || len(args) != 1 || args[0] != testIdentityOrigin {
							t.Fatalf("bad terminal sample: samples=%d waits=%d terminal=%t args=%v", samples, waits, terminal, args)
						}
						terminal = true
						return tc.result, tc.evalError
					case script == identityBasicScript && terminal && tc.wantUID:
						currentReads++
						if len(args) != 2 || args[0] != testIdentityLink || args[1] != true {
							t.Fatalf("expected guarded current-state read: %v", args)
						}
						return testIdentityData, nil
					default:
						t.Fatal("unexpected evaluation outside terminal sample")
						return "", nil
					}
				},
				func(context.Context) error {
					if terminal {
						t.Fatal("wait after terminal sample could observe a different DOM")
					}
					waits++
					return nil
				})
			if !terminal || navigations != 1 || errors.Is(err, ErrIncompletePage) != tc.wantIncomplete {
				t.Fatalf("terminal=%t nav=%d incomplete=%t err=%v", terminal, navigations, errors.Is(err, ErrIncompletePage), err)
			}
			if tc.wantUID {
				if err != nil || result["userId"] != testIdentityUID || currentReads != 1 {
					t.Fatalf("terminal link missed identity checks: data=%v current=%d err=%v", result, currentReads, err)
				}
			} else if err == nil || result != nil || strings.Contains(err.Error(), "private CDP URL") || !strings.Contains(err.Error(), tc.diagnostic) {
				t.Fatalf("invalid sample accepted or unsafe diagnostic: data=%v err=%v", result, err)
			}
		})
	}
}

func TestIdentityLateLinkUsesBoundedProfileFallback(t *testing.T) {
	for _, firstLink := range []int{40, 41, 80} {
		t.Run(fmt.Sprintf("sample %d", firstLink), func(t *testing.T) {
			samples, waits, currentReads, profileReads, navigations := 0, 0, 0, 0, 0
			_, err := readMyIdentity(context.Background(), testIdentityOrigin, func(target string) error {
				navigations++
				if navigations == 2 && (target != testIdentityLink || waits != firstLink-1 || currentReads != 1) {
					t.Fatalf("fallback delayed or skipped verification: waits=%d current=%d", waits, currentReads)
				}
				return nil
			}, func(script string, args ...any) (string, error) {
				switch script {
				case LinkScript, terminalIdentityLinkScript:
					samples++
					if samples >= firstLink {
						return testIdentityLink, nil
					}
				case identityBasicScript:
					if args[1] == true {
						currentReads++
					} else {
						profileReads++
					}
				case identityFailureScript:
					return "{}", nil
				default:
					t.Fatal("unexpected evaluation")
				}
				return "", nil
			}, func(context.Context) error { waits++; return nil })
			if err == nil || errors.Is(err, ErrIncompletePage) || samples != firstLink || currentReads != 1 || profileReads != 60 || navigations != 2 || waits != firstLink-1+60 {
				t.Fatalf("samples=%d current=%d profile=%d nav=%d waits=%d err=%v", samples, currentReads, profileReads, navigations, waits, err)
			}
		})
	}
}

func TestIdentityContextPreventsIncompleteRetry(t *testing.T) {
	t.Run("expired before navigation", func(t *testing.T) {
		ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
		defer cancel()
		result, err := readMyIdentity(ctx, testIdentityOrigin, func(string) error {
			t.Fatal("navigated with expired deadline")
			return nil
		}, nil, nil)
		if result != nil || !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("result=%v err=%v", result, err)
		}
	})

	t.Run("canceled during terminal sample", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		result, err := readMyIdentity(ctx, testIdentityOrigin, func(string) error { return nil }, func(script string, args ...any) (string, error) {
			if script == terminalIdentityLinkScript {
				cancel()
				return snapshotPrefix + `{"readyState":"interactive","origin":"https://www.xiaohongshu.com","pathKind":"explore","routeShape":"/explore","loginVisible":false,"challengeVisible":false,"errorVisible":false,"ownLinks":0,"uniqueOwnUIDs":0,"foreignLinks":0,"invalidLinks":0}`, nil
			}
			return "", nil
		}, func(context.Context) error { return nil })
		if result != nil || !errors.Is(err, context.Canceled) || errors.Is(err, ErrIncompletePage) {
			t.Fatalf("result=%v err=%v", result, err)
		}
	})
}
