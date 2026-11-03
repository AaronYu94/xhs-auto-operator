package browser

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/go-rod/rod/lib/proto"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"github.com/xpzouying/xiaohongshu-mcp/sessionidentity"
)

func WithoutSessionRefresh() Option  { return func(c *browserConfig) { c.skipRefresh = true } }
func MainlandOnly() Option           { return func(c *browserConfig) { c.mainlandOnly = true } }
func WithAccountFingerprint() Option { return func(c *browserConfig) { c.candidateSeed = true } }

func openOwned(opts []headless_browser.Option, lease *accountlock.Lease, store cookies.Cookier, cfg *browserConfig) *Browser {
	ctx := cfg.cleanupContext
	if ctx == nil {
		ctx = context.Background()
	}
	b := &Browser{Browser: headless_browser.New(opts...), lease: lease, seed: cfg.fingerprintSeed, cleanupContext: ctx}
	binding := store.Binding()
	if !cfg.skipRefresh && binding.UID != "" {
		b.refreshBinding = binding
		initialCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
		defer cancel()
		b.initialJar, _ = b.cookieJar(initialCtx, binding.Site)
	}
	return b
}

func sessionOrigin(site string) (string, error) {
	switch site {
	case "mainland":
		return "https://www.xiaohongshu.com/explore", nil
	case "rednote":
		return "https://www.rednote.com/", nil
	default:
		return "", errors.New("unsupported session origin")
	}
}

func cookieDomain(domain, suffix string) bool {
	domain = strings.TrimPrefix(strings.ToLower(domain), ".")
	return domain == suffix || strings.HasSuffix(domain, "."+suffix)
}

// Only cookies from the two supported sites are ever written to an account snapshot.
func (b *Browser) cookieJar(ctx context.Context, site string) ([]byte, error) {
	jar, err := b.Browser.GetCookiesContext(ctx)
	if err != nil {
		return nil, err
	}
	return encodeJar(jar, site)
}
func encodeJar(jar []*proto.NetworkCookie, site string) ([]byte, error) {
	out := make([]*proto.NetworkCookie, 0, len(jar))
	for _, c := range jar {
		if c != nil && (site == "mainland" && cookieDomain(c.Domain, "xiaohongshu.com") || site == "rednote" && cookieDomain(c.Domain, "rednote.com")) {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Domain != b.Domain {
			return a.Domain < b.Domain
		}
		if a.Path != b.Path {
			return a.Path < b.Path
		}
		return a.Name < b.Name
	})
	return json.Marshal(out)
}

func checkedCandidate(ctx context.Context, prior cookies.Binding, expected, site string, verify func() (string, []byte, error), save func([]byte, cookies.Binding) error) error {
	if prior.UID != "" {
		if expected != "" && expected != prior.UID {
			return errors.New("configured account does not match the saved session")
		}
		expected = prior.UID
	}
	uid, jar, err := verify()
	if err != nil {
		return err
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	if uid == "" || expected != "" && uid != expected {
		return errors.New("verified login is for a different account")
	}
	return save(jar, cookies.Binding{UID: uid, Site: site})
}

// PublishSession stages login in the running browser, independently verifies a
// fresh page, and only then publishes the browser's verified cookie snapshot.
func (b *Browser) PublishSession(ctx context.Context, expected, site string) error {
	store := b.SessionStore()
	return checkedCandidate(ctx, store.Binding(), expected, site, func() (string, []byte, error) {
		data, jar, err := b.sessionEvidence(ctx, site)
		uid, _ := data["userId"].(string)
		return uid, jar, err
	}, func(jar []byte, binding cookies.Binding) error { return store.SaveVerified(jar, binding, b.seed) })
}

func (b *Browser) sessionEvidence(ctx context.Context, site string) (map[string]any, []byte, error) {
	type evidence struct {
		data map[string]any
		jar  []byte
	}
	result, err := headless_browser.RunWithin(ctx, func() (evidence, error) {
		data, jar, err := b.readSessionPage(ctx, site)
		return evidence{data, jar}, err
	})
	return result.data, result.jar, err
}

func (b *Browser) readSessionPage(ctx context.Context, site string) (data map[string]any, raw []byte, err error) {
	origin, err := sessionOrigin(site)
	if err != nil {
		return nil, nil, err
	}
	probeCtx := ctx
	if deadline, ok := ctx.Deadline(); ok {
		var cancel context.CancelFunc
		probeCtx, cancel = context.WithDeadline(ctx, deadline.Add(-time.Second))
		defer cancel()
	}
	p, err := b.Browser.NewPageContext(probeCtx)
	if p != nil {
		defer func() {
			closeCtx, cancel := context.WithTimeout(ctx, time.Second)
			defer cancel()
			if closeErr := closePage(closeCtx, p); err == nil && closeErr != nil {
				err = closeErr
			}
		}()
	}
	if err != nil {
		return nil, nil, err
	}
	data, err = sessionidentity.Read(probeCtx, p, origin)
	if err != nil {
		return nil, nil, err
	}
	raw, err = b.cookieJar(probeCtx, site)
	return data, raw, err
}

// An assigned UID can adopt a legacy cookie file only after the platform
// independently verifies the same UID. An unassigned legacy jar stays unbound.
func (b *Browser) ReadIdentity(ctx context.Context, expected, site string) (map[string]any, error) {
	store := b.SessionStore()
	prior := store.Binding()
	var data map[string]any
	if expected == "" && prior.UID == "" {
		data, _, err := b.sessionEvidence(ctx, site)
		return data, err
	}
	err := checkedCandidate(ctx, prior, expected, site, func() (string, []byte, error) {
		var jar []byte
		var err error
		data, jar, err = b.sessionEvidence(ctx, site)
		uid, _ := data["userId"].(string)
		return uid, jar, err
	}, func(jar []byte, binding cookies.Binding) error {
		if prior.UID != "" && bytes.Equal(jar, b.initialJar) {
			return nil
		}
		if err := store.SaveVerified(jar, binding, b.seed); err != nil {
			return err
		}
		b.initialJar = jar
		return nil
	})
	if err != nil {
		return nil, err
	}
	return data, nil
}

// A changed jar may be a token rotation, logout or a redirect. Verify the
// original UID and origin again before saving. A failure never replaces cookies.
func (b *Browser) refreshSession(ctx context.Context) {
	defer func() { _ = recover() }() // refresh failure must not skip browser cleanup
	if ctx.Err() != nil || b.refreshBinding.UID == "" || len(b.initialJar) == 0 {
		return
	}
	candidate, err := b.cookieJar(ctx, b.refreshBinding.Site)
	if err != nil || bytes.Equal(candidate, b.initialJar) {
		return
	}
	_ = b.PublishSession(ctx, b.refreshBinding.UID, b.refreshBinding.Site)
}
