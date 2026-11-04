package browser

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/go-rod/rod/lib/proto"
	"github.com/sirupsen/logrus"
	"github.com/xpzouying/xiaohongshu-mcp/accountlock"
	"github.com/xpzouying/xiaohongshu-mcp/browser/headless"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
	"github.com/xpzouying/xiaohongshu-mcp/sessionidentity"
)

func WithoutSessionRefresh() Option  { return func(c *browserConfig) { c.skipRefresh = true } }
func MainlandOnly() Option           { return func(c *browserConfig) { c.mainlandOnly = true } }
func WithAccountFingerprint() Option { return func(c *browserConfig) { c.candidateSeed = true } }

func openOwned(opts []headless_browser.Option, lease *accountlock.Lease, store cookies.Cookier, cfg *browserConfig, binPath string) *Browser {
	ctx := cfg.cleanupContext
	if ctx == nil {
		ctx = context.Background()
	}
	startParent := cfg.startupContext
	if startParent == nil {
		startParent = ctx
	}
	start, stopStart := context.WithTimeout(startParent, browserStartupBudget)
	defer stopStart()
	startDeadline, _ := start.Deadline()
	settle, stopSettle := context.WithDeadline(ctx, startDeadline.Add(browserCloseBudget))
	defer stopSettle()
	opened := openUnderLease(lease, func() (*headless_browser.Browser, bool, string) {
		return headless_browser.OpenContext(start, settle, opts...)
	})
	b := &Browser{Browser: opened, lease: lease, seed: cfg.fingerprintSeed, cleanupContext: ctx, binPath: binPath}
	binding := store.Binding()
	if !cfg.skipRefresh && binding.UID != "" {
		b.refreshBinding = binding
		initialCtx, cancel := context.WithTimeout(startParent, cookieReadBudget)
		defer cancel()
		b.initialJar, _ = b.cookieJar(initialCtx, binding.Site)
	}
	return b
}

// Diagnostics describe only the stage and known category. Raw CDP/IO errors
// can include a URL, browser profile, credential path or page text.
func sessionStage(stage string, err error) error {
	if err == nil {
		return nil
	}
	var evidence *sessionidentity.EvidenceError
	if errors.As(err, &evidence) {
		return evidence
	}
	category := "unavailable"
	if errors.Is(err, context.DeadlineExceeded) {
		category = "deadline"
	} else if errors.Is(err, context.Canceled) {
		category = "canceled"
	}
	return fmt.Errorf("connector session %s: %s", stage, category)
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
	if err := ctx.Err(); err != nil {
		return err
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

const sessionPageCloseReserve = pageCloseBudget + 200*time.Millisecond

type sessionRetryStage string

const (
	identityRetryStage sessionRetryStage = "identity"
	refreshRetryStage  sessionRetryStage = "refresh"
)

func retryBoundCandidate(ctx context.Context, stage sessionRetryStage, prior cookies.Binding, expected, site string, verify func() (string, []byte, error), save func([]byte, cookies.Binding, bool) error) error {
	if prior.UID == "" || prior.Site != site {
		return errors.New("configured site does not match the saved session")
	}
	retried := false
	err := checkedCandidate(ctx, prior, expected, site, func() (string, []byte, error) {
		uid, jar, err := verify()
		if !errors.Is(err, sessionidentity.ErrIncompletePage) {
			return uid, jar, err
		}
		if err := ctx.Err(); err != nil {
			return "", nil, err
		}
		if deadline, ok := ctx.Deadline(); ok && time.Until(deadline) <= sessionPageCloseReserve {
			return "", nil, err
		}
		retried = true
		logrus.Infof("connector session %s: verification retry", stage)
		return verify()
	}, func(jar []byte, binding cookies.Binding) error {
		return save(jar, binding, retried)
	})
	if retried {
		if err == nil {
			logrus.Infof("connector session %s: verification recovered", stage)
		} else {
			logrus.Warnf("connector session %s: verification retry exhausted", stage)
		}
	}
	return err
}

// PublishSession stages login in the running browser, independently verifies a
// fresh page, and only then publishes the browser's verified cookie snapshot.
func (b *Browser) PublishSession(ctx context.Context, expected, site string) error {
	return b.publishSession(ctx, expected, site, false)
}

func (b *Browser) publishSession(ctx context.Context, expected, site string, renewal bool) error {
	store := b.SessionStore()
	prior := store.Binding()
	verify := func() (string, []byte, error) {
		data, jar, err := b.sessionEvidence(ctx, site)
		uid, _ := data["userId"].(string)
		return uid, jar, err
	}
	save := func(jar []byte, binding cookies.Binding) error {
		return sessionStage("publish", store.SaveVerified(jar, binding, b.seed))
	}
	if renewal {
		return retryBoundCandidate(ctx, refreshRetryStage, prior, expected, site, verify, func(jar []byte, binding cookies.Binding, _ bool) error {
			return save(jar, binding)
		})
	}
	return checkedCandidate(ctx, prior, expected, site, verify, save)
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
	if ctx.Err() != nil {
		return nil, nil, sessionStage("verify", ctx.Err())
	}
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
		probeCtx, cancel = context.WithDeadline(ctx, deadline.Add(-sessionPageCloseReserve))
		defer cancel()
	}
	p, err := b.Browser.NewPageContext(probeCtx)
	if p != nil {
		defer func() {
			closeCtx, cancel := context.WithTimeout(ctx, pageCloseBudget)
			defer cancel()
			if closeErr := closePage(closeCtx, p); closeErr != nil {
				// The verified identity and jar came from the fresh page.
				// Closing Chromium still owns the lease and proves cleanup.
				logrus.Error(sessionStage("page-close", closeErr))
				// A retry requires a completed first attempt, including its
				// tab cleanup. Leave uncertain cleanup to browser shutdown.
				if errors.Is(err, sessionidentity.ErrIncompletePage) {
					err = sessionStage("page-close", closeErr)
				}
			}
		}()
	}
	if err != nil {
		return nil, nil, sessionStage("page-open", err)
	}
	data, err = sessionidentity.Read(probeCtx, p, origin)
	if probeCtx.Err() != nil {
		return nil, nil, sessionStage("identity", probeCtx.Err())
	}
	if err != nil {
		return nil, nil, sessionStage("identity", err)
	}
	raw, err = b.cookieJar(probeCtx, site)
	return data, raw, sessionStage("cookie-read", err)
}

// Only an already verified binding permits a retry. An assigned UID can
// adopt a legacy cookie file after one fresh verification of the same UID.
func (b *Browser) ReadIdentity(ctx context.Context, expected, site string) (map[string]any, error) {
	store := b.SessionStore()
	prior := store.Binding()
	var data map[string]any
	if expected == "" && prior.UID == "" {
		data, _, err := b.sessionEvidence(ctx, site)
		return data, err
	}
	verify := func() (string, []byte, error) {
		var jar []byte
		var err error
		data, jar, err = b.sessionEvidence(ctx, site)
		uid, _ := data["userId"].(string)
		return uid, jar, err
	}
	save := func(jar []byte, binding cookies.Binding) error {
		if err := store.SaveVerified(jar, binding, b.seed); err != nil {
			return sessionStage("publish", err)
		}
		b.initialJar = jar
		return nil
	}
	var err error
	if prior.UID == "" {
		err = checkedCandidate(ctx, prior, expected, site, verify, save)
	} else {
		err = retryBoundCandidate(ctx, identityRetryStage, prior, expected, site, verify, func(jar []byte, binding cookies.Binding, retried bool) error {
			// A recovery is logged only after the checked replacement was
			// saved. Ordinary successful reads can skip an unchanged jar.
			if !retried && bytes.Equal(jar, b.initialJar) {
				return nil
			}
			return save(jar, binding)
		})
	}
	if err != nil {
		return nil, err
	}
	return data, nil
}

// A changed jar may be a token rotation, logout or a redirect. Verify the
// original UID and origin again before saving. A failure never replaces cookies.
func (b *Browser) refreshSession(ctx context.Context) {
	defer func() {
		if recover() != nil {
			logrus.Error("connector session refresh: unavailable")
		}
	}() // refresh failure must not skip browser cleanup
	if ctx.Err() != nil || b.refreshBinding.UID == "" {
		return
	}
	readCtx, cancel := context.WithTimeout(ctx, cookieReadBudget)
	candidate, err := b.cookieJar(readCtx, b.refreshBinding.Site)
	cancel()
	if err != nil {
		logrus.Error(sessionStage("refresh-cookie-read", err))
		return
	}
	if bytes.Equal(candidate, b.initialJar) {
		return
	}
	probeCtx, stop := context.WithTimeout(ctx, SessionEvidenceBudget)
	defer stop()
	if err := b.publishSession(probeCtx, b.refreshBinding.UID, b.refreshBinding.Site, true); err != nil {
		logrus.Error("connector session refresh: same-account publication did not complete")
		logrus.Error(sessionStage("refresh", err))
	}
}
