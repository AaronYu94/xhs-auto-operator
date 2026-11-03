package headless_browser

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/cdp"
)

type stalledCDP struct {
	method  string
	started chan struct{}
	release chan struct{}
	done    chan struct{}
	events  chan *cdp.Event
}

func (s *stalledCDP) Event() <-chan *cdp.Event { return s.events }
func (s *stalledCDP) Call(_ context.Context, _, method string, _ interface{}) ([]byte, error) {
	if method != s.method {
		return []byte("{}"), nil
	}
	close(s.started)
	<-s.release // Model a stalled WebSocket write that does not observe context.
	close(s.done)
	return nil, errors.New("late transport failure")
}

func TestBrowserOperationsReturnWhileCDPTransportIsStalled(t *testing.T) {
	for _, tc := range []struct {
		method string
		call   func(*Browser, context.Context) error
	}{
		{"Storage.getCookies", func(b *Browser, ctx context.Context) error { _, err := b.GetCookiesContext(ctx); return err }},
		{"Target.createTarget", func(b *Browser, ctx context.Context) error { _, err := b.NewPageContext(ctx); return err }},
		{"Browser.close", func(b *Browser, ctx context.Context) error { return b.CloseContext(ctx) }},
	} {
		t.Run(tc.method, func(t *testing.T) {
			transport := &stalledCDP{tc.method, make(chan struct{}), make(chan struct{}), make(chan struct{}), make(chan *cdp.Event)}
			client := rod.New().Client(transport)
			if err := client.Connect(); err != nil {
				t.Fatal(err)
			}
			defer close(transport.events)
			defer func() {
				close(transport.release)
				select {
				case <-transport.started:
					<-transport.done
				default:
				}
			}()
			b := &Browser{browser: client}
			ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
			defer cancel()
			err := tc.call(b, ctx)
			if !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("got %v", err)
			}
			select {
			case <-transport.started:
			default:
				t.Fatal("the test did not reach the stalled transport")
			}
		})
	}
}
