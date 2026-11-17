package browser

import (
	"context"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestReadBudgetLeavesVerifiedCleanupBeforeCallerTimeout(t *testing.T) {
	if ReadWorkBudget+accountlock.Wait+refreshBudget+browserCloseBudget+pageCloseBudget >= 120*time.Second {
		t.Fatal("read can outlive caller before releasing its browser lease")
	}
	parent, cancel := context.WithCancel(context.Background())
	work, stop := ReadContext(parent)
	defer stop()
	deadline, ok := work.Deadline()
	if !ok || time.Until(deadline) > ReadWorkBudget {
		t.Fatal("read is unbounded")
	}
	cancel()
	<-work.Done()
	if work.Err() != context.Canceled {
		t.Fatal(work.Err())
	}
}

func TestReadContextHonorsEarlierDeadline(t *testing.T) {
	parent, cancel := context.WithTimeout(context.Background(), time.Millisecond)
	defer cancel()
	work, stop := ReadContext(parent)
	defer stop()
	<-work.Done()
	if work.Err() != context.DeadlineExceeded {
		t.Fatal(work.Err())
	}
}

// Three competing reads may start after a slow operation, but none can take
// ownership until that operation acknowledges cleanup after its deadline.
func TestExpiredReadKeepsOwnershipThroughCleanupThenAdmitsWaitingReads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cookies.json")
	first, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	parent, cancel := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancel()
	work, stop := ReadContext(parent)
	defer stop()
	acquired := make(chan struct{}, 3)
	failures := make(chan error, 3)
	wait, end := context.WithTimeout(context.Background(), 2*time.Second)
	defer end()
	for i := 0; i < 3; i++ {
		go func() {
			lease, e := accountlock.Acquire(wait, path)
			if e != nil {
				failures <- e
				return
			}
			acquired <- struct{}{}
			if e = lease.Release(); e != nil {
				failures <- e
			}
		}()
	}
	<-work.Done()
	select {
	case <-acquired:
		t.Fatal("work timeout released ownership before cleanup")
	default:
	}
	finishOperation(first, func() error {
		select {
		case <-acquired:
			t.Fatal("waiting read ran during cleanup")
		default:
		}
		return nil
	})
	for i := 0; i < 3; i++ {
		select {
		case <-acquired:
		case err := <-failures:
			t.Fatal(err)
		case <-wait.Done():
			t.Fatal("read queue did not recover")
		}
	}
}

func TestIsolatedChromeStalledDOMReadCleansUpBeforeNextAccountRead(t *testing.T) {
	chrome := os.Getenv("XHS_DM_TEST_CHROME_BIN")
	if chrome == "" {
		t.Skip("set XHS_DM_TEST_CHROME_BIN for offline DOM regression")
	}
	path := filepath.Join(t.TempDir(), "cookies.json")
	lease, err := accountlock.Acquire(context.Background(), path)
	if err != nil {
		t.Fatal(err)
	}
	lifetime, end := context.WithTimeout(context.Background(), 15*time.Second)
	defer end()
	opts := []headless_browser.Option{
		headless_browser.WithHeadless(true), headless_browser.WithChromeBinPath(chrome),
		headless_browser.WithExtraFlags(map[string]string{"host-resolver-rules": "MAP * ~NOTFOUND", "no-proxy-server": ""}),
	}
	b := openOwned(opts, lease, cookies.NewLoadCookie(path, lease), &browserConfig{cleanupContext: lifetime, skipRefresh: true}, chrome)
	defer b.Close()
	page, err := b.NewPageContext(lifetime)
	if err != nil {
		t.Fatal(err)
	}
	if err = page.Navigate("data:text/html,<body><script>setInterval(()=>{document.body.append(document.createElement('div'))},10)</script>"); err != nil {
		t.Fatal(err)
	}
	parent, cancel := context.WithTimeout(lifetime, 100*time.Millisecond)
	defer cancel()
	work, stop := ReadContext(parent)
	defer stop()
	var recovered any
	func() {
		defer func() { recovered = recover() }()
		page.Context(work).Timeout(10 * time.Minute).MustWaitDOMStable()
	}()
	if recovered == nil || work.Err() != context.DeadlineExceeded {
		t.Fatal("stalled DOM ignored the operation deadline")
	}
	if !lease.ValidFor(path) {
		t.Fatal("expired work released ownership before browser cleanup")
	}
	b.ClosePage(page)
	b.Close()
	next, err := accountlock.Acquire(lifetime, path)
	if err != nil {
		t.Fatal("next account read remained blocked after verified cleanup:", err)
	}
	if err = next.Release(); err != nil {
		t.Fatal(err)
	}
}
