package browser

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"github.com/go-rod/rod/lib/proto"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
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
	// One primary renewal, two launcher closes, and all sender tabs.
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
