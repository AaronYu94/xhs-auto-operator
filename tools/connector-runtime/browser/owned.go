package browser

import (
	"context"
	"sync"
	"time"

	"github.com/go-rod/rod"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
)

const browserCloseBudget = 5 * time.Second
const refreshBudget = 12 * time.Second

type Browser struct {
	*headless_browser.Browser
	lease          *accountlock.Lease
	once           sync.Once
	refreshBinding cookies.Binding
	initialJar     []byte
	seed           int
	cleanupContext context.Context
}

func acquireOperation() *accountlock.Lease {
	ctx, cancel := context.WithTimeout(context.Background(), accountlock.Wait)
	defer cancel()
	lease, err := accountlock.Acquire(ctx, cookies.GetCookiesFilePath())
	if err != nil {
		panic("account operation unavailable: active or unverified browser cleanup")
	}
	return lease
}
func (b *Browser) SessionStore() cookies.Cookier {
	return cookies.NewLoadCookie(cookies.GetCookiesFilePath(), b.lease)
}
func (b *Browser) Close() {
	b.once.Do(func() {
		finishOperation(b.lease, func() error {
			ctx, cancel := context.WithTimeout(b.cleanupContext, refreshBudget+browserCloseBudget)
			defer cancel()
			deadline, _ := ctx.Deadline()
			refreshCtx, stopRefresh := context.WithDeadline(ctx, deadline.Add(-browserCloseBudget))
			b.refreshSession(refreshCtx)
			stopRefresh()
			closeCtx, stopClose := context.WithTimeout(ctx, browserCloseBudget)
			defer stopClose()
			return b.Browser.CloseContext(closeCtx)
		})
	})
}

func finishOperation(lease *accountlock.Lease, closeBrowser func() error) {
	clean := false
	defer func() {
		if !clean {
			lease.Poison()
		}
	}()
	if err := closeBrowser(); err != nil {
		panic(err)
	}
	clean = true
	if err := lease.Release(); err != nil {
		panic(err)
	}
}

// Work ends before the overall helper deadline so the process can close both
// the working browser and a possible receipt verifier before Node kills it.
func HelperContexts(timeout time.Duration) (context.Context, context.Context, context.CancelFunc) {
	start := time.Now()
	lifetime, stopLifetime := context.WithDeadline(context.Background(), start.Add(timeout))
	reserve := min(24*time.Second, timeout/3)
	work, stopWork := context.WithDeadline(lifetime, start.Add(timeout-reserve))
	return work, lifetime, func() {
		stopWork()
		stopLifetime()
	}
}

func WithCleanupContext(ctx context.Context) Option {
	return func(c *browserConfig) { c.cleanupContext = ctx }
}

// Use a fresh bounded context for closing a page after its work has expired.
func (b *Browser) ClosePage(page *rod.Page) {
	ctx, cancel := context.WithTimeout(b.cleanupContext, time.Second)
	defer cancel()
	_ = closePage(ctx, page)
}

func closePage(ctx context.Context, page *rod.Page) error {
	_, err := headless_browser.RunWithin(ctx, func() (struct{}, error) {
		return struct{}{}, page.Context(ctx).Close()
	})
	return err
}

// A receipt verifier is a child of the SAME operation. All its browsers must
// close before ownership can pass to MCP, another helper, or credential changes.
func (b *Browser) NewSibling(ctx context.Context, headless bool) *Browser {
	jar, err := b.cookieJar(ctx, "mainland")
	if err != nil {
		panic("account receipt verifier session unavailable")
	}
	b.lease.Retain()
	return newOwnedBrowser(headless, b.lease, WithoutSessionRefresh(), WithFingerprintSeed(b.seed), MainlandOnly(), WithCleanupContext(b.cleanupContext), func(c *browserConfig) { c.transientJar = jar })
}

// Replace a checked but unusable login browser with a clean candidate under
// the same lease. Closing the old process cannot release account ownership.
func (b *Browser) NewLoginCandidate() *Browser {
	b.lease.Retain()
	b.Close()
	return newOwnedBrowser(false, b.lease, WithoutSessionRefresh(), WithFingerprintSeed(b.seed), func(c *browserConfig) { c.transientJar = []byte("[]") })
}
