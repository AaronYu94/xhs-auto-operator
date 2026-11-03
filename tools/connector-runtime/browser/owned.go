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
const pageCloseBudget = time.Second
const cookieReadBudget = 2 * time.Second
const browserStartupBudget = 20 * time.Second

// SessionEvidenceBudget covers a fresh own-navigation read and its own-profile
// fallback. A renewal gets the same budget as ordinary identity verification.
const SessionEvidenceBudget = 35 * time.Second
const refreshBudget = cookieReadBudget + SessionEvidenceBudget

// The sender may still have to close two browsers and up to three pages when
// work expires. Keep the complete refresh and cleanup inside the watchdog.
const helperCleanupReserve = refreshBudget + 2*browserCloseBudget + 3*pageCloseBudget + time.Second
const minimumHelperWork = 5 * time.Second

type Browser struct {
	*headless_browser.Browser
	lease          *accountlock.Lease
	once           sync.Once
	refreshBinding cookies.Binding
	initialJar     []byte
	seed           int
	cleanupContext context.Context
	binPath        string
}

func acquireOperation() *accountlock.Lease {
	ctx, cancel := context.WithTimeout(context.Background(), accountlock.Wait)
	defer cancel()
	lease, err := accountlock.Acquire(ctx, cookies.GetCookiesFilePath())
	if err != nil {
		panic("connector account operation unavailable: active or unverified browser cleanup")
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
			return sessionStage("browser-close", b.Browser.CloseContext(closeCtx))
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
	workEnd := start.Add(timeout - helperCleanupReserve)
	if timeout < helperCleanupReserve+minimumHelperWork {
		workEnd = start
	}
	work, stopWork := context.WithDeadline(lifetime, workEnd)
	return work, lifetime, func() {
		stopWork()
		stopLifetime()
	}
}

func WithCleanupContext(ctx context.Context) Option {
	return func(c *browserConfig) { c.cleanupContext = ctx }
}

func WithStartupContext(ctx context.Context) Option {
	return func(c *browserConfig) { c.startupContext = ctx }
}

func openUnderLease(lease *accountlock.Lease, open func() (*headless_browser.Browser, bool, string)) *headless_browser.Browser {
	resolved := false
	defer func() {
		if !resolved {
			lease.Poison()
		}
	}()
	b, clean, phase := open()
	if b != nil {
		resolved = true
		return b
	}
	if !clean {
		panic("connector browser startup " + phase + ": cleanup unconfirmed")
	}
	if err := lease.Release(); err != nil {
		panic("connector browser startup " + phase + ": lease release unconfirmed")
	}
	resolved = true
	panic("connector browser startup " + phase + ": cleanup verified")
}

// Use a fresh bounded context for closing a page after its work has expired.
func (b *Browser) ClosePage(page *rod.Page) {
	ctx, cancel := context.WithTimeout(b.cleanupContext, pageCloseBudget)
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
	return newOwnedBrowser(headless, b.lease, b.binPath, WithoutSessionRefresh(), WithFingerprintSeed(b.seed), MainlandOnly(), WithStartupContext(ctx), WithCleanupContext(b.cleanupContext), func(c *browserConfig) { c.transientJar = jar })
}

// Replace a checked but unusable login browser with a clean candidate under
// the same lease. Closing the old process cannot release account ownership.
func (b *Browser) NewLoginCandidate() *Browser {
	b.lease.Retain()
	b.Close()
	return newOwnedBrowser(false, b.lease, b.binPath, WithoutSessionRefresh(), WithFingerprintSeed(b.seed), func(c *browserConfig) { c.transientJar = []byte("[]") })
}
