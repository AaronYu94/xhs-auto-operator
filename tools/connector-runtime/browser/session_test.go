package browser

import (
	"context"
	"errors"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/go-rod/rod/lib/proto"
	"github.com/sirupsen/logrus"
	logtest "github.com/sirupsen/logrus/hooks/test"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"github.com/xpzouying/xiaohongshu-mcp/sessionidentity"
)

func TestCandidatePublicationAndVerifiedRotation(t *testing.T) {
	own := "111111111111111111111111"
	other := "222222222222222222222222"
	prior := cookies.Binding{UID: own, Site: "mainland"}
	for _, tc := range []struct {
		name, expected, actual string
		verifyErr              error
		cancel, wantSave       bool
	}{
		{"ordinary verified cookie rotation", own, own, nil, false, true},
		{"wrong candidate", own, other, nil, false, false},
		{"wrong requested owner", other, other, nil, false, false},
		{"logout or transient verification failure", own, "", errors.New("no current identity"), false, false},
		{"cancel after verification", own, own, nil, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			persisted := "old"
			err := checkedCandidate(ctx, prior, tc.expected, "mainland", func() (string, []byte, error) {
				if tc.cancel {
					cancel()
				}
				return tc.actual, []byte("candidate"), tc.verifyErr
			}, func(raw []byte, b cookies.Binding) error {
				if b != prior {
					t.Fatal("candidate changed binding")
				}
				persisted = string(raw)
				return nil
			})
			if (err == nil) != tc.wantSave || (persisted == "candidate") != tc.wantSave {
				t.Fatalf("publication verdict: %v", err)
			}
		})
	}
}

func TestBoundCandidateRetriesOnlyIncompleteEvidence(t *testing.T) {
	const own = "111111111111111111111111"
	const other = "222222222222222222222222"
	prior := cookies.Binding{UID: own, Site: "rednote"}
	incomplete := sessionidentity.ErrIncompletePage
	publishErr := errors.New("publication failed")
	type verdict struct {
		uid string
		err error
	}
	for _, tc := range []struct {
		name, site    string
		expected      string
		stage         sessionRetryStage
		results       []verdict
		cancelAfter   int
		deadline      time.Duration
		publishErr    error
		wantCalls     int
		wantPublished bool
	}{
		{name: "recovers and publishes only the second jar", results: []verdict{{own, incomplete}, {own, nil}}, wantCalls: 2, wantPublished: true},
		{name: "refresh retains its own label", stage: refreshRetryStage, results: []verdict{{own, incomplete}, {own, nil}}, wantCalls: 2, wantPublished: true},
		{name: "second incomplete result exhausts retry", results: []verdict{{own, incomplete}, {own, incomplete}}, wantCalls: 2},
		{name: "logout", results: []verdict{{"", &sessionidentity.EvidenceError{State: sessionidentity.LoggedOut}}}, wantCalls: 1},
		{name: "challenge", results: []verdict{{"", &sessionidentity.EvidenceError{State: sessionidentity.Challenge}}}, wantCalls: 1},
		{name: "other account", results: []verdict{{other, nil}}, wantCalls: 1},
		{name: "wrong page origin", results: []verdict{{"", errors.New("identity origin mismatch")}}, wantCalls: 1},
		{name: "failed page cleanup", results: []verdict{{"", errors.New("connector session page-close: deadline")}}, wantCalls: 1},
		{name: "similar error text is not proof", results: []verdict{{"", errors.New(incomplete.Error())}}, wantCalls: 1},
		{name: "wrong bound site", site: "mainland"},
		{name: "unsupported site", site: "untrusted"},
		{name: "wrong explicit UID", expected: other},
		{name: "publication error is terminal", results: []verdict{{own, nil}}, wantCalls: 1, publishErr: publishErr},
		{name: "publication error cannot log recovery", results: []verdict{{own, incomplete}, {own, nil}}, wantCalls: 2, publishErr: publishErr},
		{name: "deadline already expired", deadline: -time.Second},
		{name: "only cleanup time remains", results: []verdict{{"", incomplete}}, deadline: sessionPageCloseReserve / 2, wantCalls: 1},
		{name: "canceled before second attempt", results: []verdict{{"", incomplete}}, cancelAfter: 1, wantCalls: 1},
		{name: "canceled while second attempt was in flight", results: []verdict{{"", incomplete}, {own, nil}}, cancelAfter: 2, wantCalls: 2},
		{name: "verification deadline error is terminal", results: []verdict{{"", context.DeadlineExceeded}}, wantCalls: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			deadline := tc.deadline
			if deadline == 0 {
				deadline = SessionEvidenceBudget
			}
			ctx, cancel := context.WithTimeout(context.Background(), deadline)
			defer cancel()
			site := tc.site
			if site == "" {
				site = prior.Site
			}
			stage := tc.stage
			if stage == "" {
				stage = identityRetryStage
			}
			previousHooks := logrus.StandardLogger().ReplaceHooks(make(logrus.LevelHooks))
			t.Cleanup(func() { logrus.StandardLogger().ReplaceHooks(previousHooks) })
			logs := logtest.NewGlobal()
			calls, saves, snapshot := 0, 0, "old"
			err := retryBoundCandidate(ctx, stage, prior, tc.expected, site, func() (string, []byte, error) {
				calls++
				if calls > len(tc.results) {
					t.Fatalf("unexpected verification attempt %d", calls)
				}
				if tc.cancelAfter == calls {
					cancel()
				}
				jar := "first"
				if calls == 2 {
					jar = "second"
				}
				result := tc.results[calls-1]
				return result.uid, []byte(jar), result.err
			}, func(jar []byte, binding cookies.Binding, retried bool) error {
				saves++
				if binding != prior {
					t.Fatal("verification changed the bound account or site")
				}
				if retried != (calls == 2) || retried && len(logs.AllEntries()) != 1 {
					t.Fatal("retry was not tracked, or its outcome was logged before publication")
				}
				if tc.publishErr != nil {
					return tc.publishErr
				}
				snapshot = string(jar)
				return nil
			})
			wantSaves := 0
			if tc.wantPublished || tc.publishErr != nil {
				wantSaves = 1
			}
			if calls != tc.wantCalls || saves != wantSaves || (err == nil) != tc.wantPublished {
				t.Fatalf("verification attempts=%d saves=%d error=%v", calls, saves, err)
			}
			if tc.wantPublished && snapshot != "second" || !tc.wantPublished && snapshot != "old" {
				t.Fatalf("unexpected snapshot: %q", snapshot)
			}
			var messages, wantMessages []string
			for _, entry := range logs.AllEntries() {
				messages = append(messages, entry.Message)
			}
			if tc.wantCalls == 2 {
				prefix := "connector session " + string(stage) + ": verification "
				outcome := "retry exhausted"
				if tc.wantPublished {
					outcome = "recovered"
				}
				wantMessages = []string{prefix + "retry", prefix + outcome}
			}
			if !slices.Equal(messages, wantMessages) {
				t.Fatalf("retry stage logs = %q, want %q", messages, wantMessages)
			}
		})
	}
}

func TestCookieSnapshotFiltersOtherOrigins(t *testing.T) {
	jar := []*proto.NetworkCookie{
		{Domain: ".xiaohongshu.com", Name: "a"},
		{Domain: "edith.xiaohongshu.com", Name: "b"},
		{Domain: ".rednote.com", Name: "c"},
		{Domain: "xiaohongshu.com.invalid", Name: "d"},
	}
	got, err := encodeJar(jar, "mainland")
	if err != nil {
		t.Fatal(err)
	}
	want, err := encodeJar(jar[:2], "mainland")
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatal("foreign cookies included in snapshot")
	}
}

func TestLateCleanupCannotReleaseOperationLease(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	lease, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	cleanupStarted := make(chan struct{})
	releaseCleanup := make(chan struct{})
	cleanupReturned := make(chan struct{})
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	var closePanic any
	func() {
		defer func() { closePanic = recover() }()
		finishOperation(lease, func() error {
			_, err := headless_browser.RunWithin(ctx, func() (struct{}, error) {
				close(cleanupStarted)
				<-releaseCleanup
				close(cleanupReturned)
				return struct{}{}, nil
			})
			return err
		})
	}()
	if closePanic != context.DeadlineExceeded {
		t.Fatalf("cleanup did not report unknown outcome: %v", closePanic)
	}
	<-cleanupStarted
	close(releaseCleanup)
	<-cleanupReturned
	reacquire, stop := context.WithTimeout(context.Background(), 25*time.Millisecond)
	defer stop()
	if _, err := accountlock.Acquire(reacquire, path); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("late cleanup released the durable lease: %v", err)
	}
}

func TestHelperWorkDeadlineReservesCleanupTime(t *testing.T) {
	work, lifetime, cancel := HelperContexts(120 * time.Second)
	defer cancel()
	workDeadline, _ := work.Deadline()
	hardDeadline, _ := lifetime.Deadline()
	// The shared renewal window and helper reserve may not grow with retry.
	if SessionEvidenceBudget != 35*time.Second || hardDeadline.Sub(workDeadline) != 51*time.Second {
		t.Fatal("renewal changed the evidence budget or watchdog reserve")
	}
	// One renewal window, two launcher closes, and all sender tabs.
	minimum := SessionEvidenceBudget + cookieReadBudget + 2*browserCloseBudget + 3*pageCloseBudget
	if hardDeadline.Sub(workDeadline) <= minimum || work.Err() != nil {
		t.Fatal("work did not reserve time for cleanup")
	}
	short, _, stop := HelperContexts(minimum)
	defer stop()
	if short.Err() == nil {
		t.Fatal("an undersized watchdog admitted work")
	}
}

func TestStartupFailureKeepsLeaseOnlyWhenCleanupUnconfirmed(t *testing.T) {
	for _, clean := range []bool{true, false} {
		path := filepath.Join(t.TempDir(), "cookies.json")
		lease, err := accountlock.Acquire(context.Background(), path)
		if err != nil {
			t.Fatal(err)
		}
		func() {
			defer func() {
				if recover() == nil {
					t.Fatal("startup failure was reported as success")
				}
			}()
			openUnderLease(lease, func() (*headless_browser.Browser, bool, string) {
				return nil, clean, "launch"
			})
		}()
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		next, err := accountlock.Acquire(ctx, path)
		cancel()
		if clean {
			if err != nil {
				t.Fatalf("verified startup failure blocked the next attempt: %v", err)
			}
			if err := next.Release(); err != nil {
				t.Fatal(err)
			}
		} else if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatalf("unconfirmed startup failure released the lease: %v", err)
		}
	}
}
