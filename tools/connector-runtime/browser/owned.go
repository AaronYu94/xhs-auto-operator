package browser

import (
	"context"
	"github.com/xpzouying/headless_browser"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"sync"
)

type Browser struct {
	*headless_browser.Browser
	lease *accountlock.Lease
	once  sync.Once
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
		// Panic on transport/cleanup failure leaves the durable hold in place.
		clean := false
		defer func() {
			if !clean {
				b.lease.Poison()
			}
		}()
		b.Browser.Close()
		clean = true
		if err := b.lease.Release(); err != nil {
			panic(err)
		}
	})
}

// A receipt verifier is a child of the SAME operation. All its browsers must
// close before ownership can pass to MCP, another helper, or credential changes.
func (b *Browser) NewSibling(headless bool) *Browser {
	b.lease.Retain()
	return newOwnedBrowser(headless, b.lease)
}
