// Context-aware methods applied to the pinned headless_browser package.
package headless_browser

import (
	"context"
	"errors"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/proto"
	"github.com/go-rod/stealth"
)

func (b *Browser) GetCookiesContext(ctx context.Context) ([]*proto.NetworkCookie, error) {
	return RunWithin(ctx, b.browser.Context(ctx).GetCookies)
}

func (b *Browser) NewPageContext(ctx context.Context) (*rod.Page, error) {
	return RunWithin(ctx, func() (*rod.Page, error) {
		return b.newPageContext(ctx)
	})
}

func (b *Browser) newPageContext(ctx context.Context) (*rod.Page, error) {
	client := b.browser.Context(ctx)
	var page *rod.Page
	var err error
	if b.stealthJS {
		page, err = stealth.Page(client)
	} else {
		page, err = client.Page(proto.TargetCreateTarget{})
	}
	if err != nil {
		return nil, err
	}
	if b.uaOverride != nil {
		if err := b.uaOverride.Call(page); err != nil {
			return page, err
		}
	}
	return page, nil
}

// Cleanup acknowledges that the launcher has reaped Chromium. An expired
// wait cannot publish that acknowledgement, even if the launcher finishes later.
func (b *Browser) CloseContext(ctx context.Context) error {
	_, err := RunWithin(ctx, func() (struct{}, error) {
		if err := b.browser.Context(ctx).Close(); err != nil {
			return struct{}{}, err
		}
		b.launcher.Cleanup()
		return struct{}{}, nil
	})
	return err
}

// Rod honors context while waiting for CDP replies, but socket writes and
// launcher cleanup can block independently. An abandoned call may finish
// later. Keep credential publication and ownership release in the caller.
func RunWithin[T any](ctx context.Context, call func() (T, error)) (T, error) {
	var zero T
	if err := ctx.Err(); err != nil {
		return zero, err
	}
	type result struct {
		value T
		err   error
	}
	done := make(chan result, 1)
	go func() {
		defer func() {
			if recover() != nil {
				done <- result{err: errors.New("browser operation failed")}
			}
		}()
		value, err := call()
		done <- result{value, err}
	}()
	select {
	case completed := <-done:
		if err := ctx.Err(); err != nil {
			return zero, err
		}
		return completed.value, completed.err
	case <-ctx.Done():
		return zero, ctx.Err()
	}
}
