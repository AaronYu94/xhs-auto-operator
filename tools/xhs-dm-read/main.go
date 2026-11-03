// Read-only inbox transport: DOM text, with normal browser response metadata
// proving history coverage. Opening a conversation can mark it read.
// Never accesses framework stores, sends messages, or persists session cookies.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/go-rod/rod"
	"github.com/sirupsen/logrus"
	"github.com/xpzouying/xiaohongshu-mcp/browser"
	"github.com/xpzouying/xiaohongshu-mcp/configs"
	"github.com/xpzouying/xiaohongshu-mcp/cookies"
)

type message struct {
	AccountID       string `json:"account_id"`
	ID              string `json:"provider_message_id"`
	From            string `json:"from_user_id"`
	Nickname        string `json:"from_nickname"`
	Content         string `json:"content"`
	SentAt          string `json:"sent_at"`
	TimestampSource string `json:"timestamp_source"`
	Sequence        string `json:"provider_sequence,omitempty"`
	ObservedAt      string `json:"observed_at,omitempty"`
}
type result struct {
	Version   int       `json:"version"`
	AccountID string    `json:"account_id"`
	SenderUID string    `json:"sender_user_id"`
	Status    string    `json:"status"`
	Messages  []message `json:"messages"`
	Reason    string    `json:"reason,omitempty"`
	Coverage  *coverage `json:"coverage,omitempty"`
}
type coverage struct {
	Requested []string `json:"requested_peer_ids"`
	Checked   []string `json:"checked_peer_ids"`
	Failed    []string `json:"failed_peer_ids"`
	CheckedAt string   `json:"checked_at"`
}
type cache struct {
	NextPeer  string    `json:"next_peer,omitempty"`
	Version   int       `json:"version"`
	AccountID string    `json:"account_id"`
	SenderUID string    `json:"sender_user_id"`
	Messages  []message `json:"messages"`
}
type domMessage struct{ ID, Content, Direction string }
type snapshot struct {
	Login                  bool
	Own                    []string
	Peer, Nickname, Header string
	Messages               []domMessage
	Top                    bool
	Busy                   bool
}

var uidPattern = regexp.MustCompile(`^[0-9a-f]{24}$`)

type peers []string

func (p *peers) String() string { return strings.Join(*p, ",") }
func (p *peers) Set(s string) error {
	if !uidPattern.MatchString(s) {
		return errors.New("invalid peer UID")
	}
	*p = append(*p, s)
	return nil
}

func main() {
	logrus.SetOutput(os.Stderr)
	logrus.SetLevel(logrus.ErrorLevel)
	account := flag.String("account-id", "", "configured account ID")
	sender := flag.String("sender-uid", "", "actual logged-in user UID")
	sinceArg := flag.String("since", "", "inclusive UTC RFC3339 observation watermark")
	timeout := flag.Duration("timeout", 60*time.Second, "overall timeout")
	headless := flag.Bool("headless", true, "run headless")
	var targets peers
	flag.Var(&targets, "peer-uid", "known-contact peer scope (repeatable)")
	flag.Parse()
	out := result{Version: 1, AccountID: *account, SenderUID: *sender, Status: "unavailable", Messages: []message{}}
	defer func() {
		if recover() != nil {
			out.Status = "unavailable"
			out.Reason = "browser operation failed"
			out.Messages = []message{}
			out.Coverage = nil
		}
		payload := map[string]any{"version": out.Version, "account_id": out.AccountID, "sender_user_id": out.SenderUID, "status": out.Status}
		if out.Coverage != nil {
			payload["coverage"] = out.Coverage
		}
		if out.Status == "ok" {
			payload["messages"] = out.Messages
		} else {
			payload["reason"] = out.Reason
		}
		_ = json.NewEncoder(os.Stdout).Encode(payload)
	}()
	if len(targets) == 0 && os.Getenv("XHS_DM_TEST_PEER_UID") != "" {
		if err := targets.Set(os.Getenv("XHS_DM_TEST_PEER_UID")); err != nil {
			out.Reason = err.Error()
			return
		}
	}
	since := time.Time{}
	var err error
	if *sinceArg != "" {
		since, err = time.Parse(time.RFC3339Nano, *sinceArg)
	}
	if err != nil || (*sinceArg != "" && !strings.HasSuffix(*sinceArg, "Z")) || *account == "" || !uidPattern.MatchString(*sender) || *timeout <= 0 {
		out.Reason = "account-id, sender-uid, UTC since and positive timeout required"
		return
	}
	cookiePath := cookies.GetCookiesFilePath()
	if _, err = os.Stat(cookiePath); err != nil {
		out.Status = "requires_auth"
		out.Reason = "session file unavailable"
		return
	}
	cpath := filepath.Join(filepath.Dir(cookiePath), ".dm-inbox-observed.json")
	b := browser.NewBrowser(*headless, browser.WithFingerprintSeed(configs.ResolveFingerprintSeed(cookies.NewLoadCookie(cookiePath))))
	defer b.Close()
	state, err := loadCache(cpath, *account, *sender)
	if err != nil {
		out.Reason = err.Error()
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), *timeout)
	defer cancel()
	page := b.NewPage().Context(ctx)
	defer page.Close()
	page.MustSetViewport(1440, 900, 1, false)
	if len(targets) == 0 {
		page.MustNavigate("https://www.xiaohongshu.com/chat").MustWaitLoad()
		if !pause(ctx, 3*time.Second) {
			out.Reason = "inbox timeout"
			return
		}
		s, e := readSnapshot(page)
		if e == nil && s.Login {
			out.Status = "requires_auth"
			out.Reason = "login required"
			return
		}
		// No verified terminal marker exists for conversation-list pagination or the
		// stranger folder. Never report a partial list as a successful empty inbox.
		out.Reason = "incomplete inbox: conversation-list and stranger-folder pagination termination not verified; use explicit test peer scope"
		return
	}
	targets = normalizedPeers(targets)
	for _, peer := range targets {
		if peer == *sender {
			out.Reason = "peer must differ from sender"
			return
		}
	}
	batch := selectBatch(targets, state.NextPeer, 1)
	var scope failureScope
	out.Status, out.Reason, out.Messages, scope = pollScoped(&state, targets, since, cpath, func(peer string) (string, string, failureScope) { return scanPeer(ctx, page, &state, peer) })
	out.Coverage = coverageForPoll(out.Status, scope, targets, batch, time.Now().UTC())
}

type failureScope string

const (
	failureAccount failureScope = "account"
	failurePeer    failureScope = "peer"
)

func coverageForPoll(status string, scope failureScope, targets, batch []string, now time.Time) *coverage {
	if status != "ok" && (scope != failurePeer || status == "requires_auth") {
		return nil
	}
	out := &coverage{Requested: targets, Checked: []string{}, Failed: []string{}, CheckedAt: now.Format("2006-01-02T15:04:05.000Z")}
	if status == "ok" {
		out.Checked = batch
	} else {
		out.Failed = batch
	}
	return out
}

// One peer per call permits healthy contacts to produce successful envelopes
// even when another contact permanently fails. Cached observations for every
// configured peer are replayed after each successful scan.
func pollScoped(state *cache, targets []string, since time.Time, cpath string, scan func(string) (string, string, failureScope)) (string, string, []message, failureScope) {
	batch := selectBatch(targets, state.NextPeer, 1)
	if len(batch) == 0 {
		return "unavailable", "known-contact peer scope required", nil, failureAccount
	}
	peer := batch[0]
	status, reason, scope := scan(peer)
	advancePeer(state, targets, peer)
	if err := saveCache(cpath, *state); err != nil {
		return "unavailable", "observation/rotation cache write failed", nil, failureAccount
	}
	if status != "ok" {
		return status, reason, nil, scope
	}
	return "ok", "", replay(*state, since, targets), ""
}

// A failed peer advances rotation too, so it cannot permanently starve later peers.
// The envelope still fails; replay on the next successful batch includes every
// configured peer. Failed scans never promote new observations.
func scanPeer(ctx context.Context, page *rod.Page, state *cache, peer string) (status, reason string, scope failureScope) {
	status, scope = "unavailable", failureAccount
	parentCtx := ctx
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	defer func() {
		if recover() != nil {
			status = "unavailable"
			reason = "browser operation failed while scanning peer"
			scope = failureAccount
		}
	}()
	page = page.Context(ctx)
	monitor, err := StartHistoryMonitor(page, state.SenderUID, []string{peer})
	if err != nil {
		reason = "history monitor unavailable"
		return
	}
	defer monitor.Stop()
	page.MustNavigate("https://www.xiaohongshu.com/chat?openUid=" + url.QueryEscape(peer)).MustWaitLoad()
	if !pause(ctx, 3*time.Second) {
		reason = "conversation timeout"
		return
	}
	seen := map[string]domMessage{}
	for attempt := 0; attempt < 100; attempt++ {
		s, e := readSnapshot(page)
		if e != nil {
			reason = "could not read inbox DOM"
			return
		}
		if s.Login {
			status = "requires_auth"
			reason = "login required"
			return
		}
		if e = validateSnapshotIdentity(state, s, peer); e != nil {
			reason = e.Error()
			return
		}
		for _, msg := range s.Messages {
			if prior, ok := seen[msg.ID]; ok && prior != msg {
				reason = "message changed during history scan"
				scope = failurePeer
				return
			}
			seen[msg.ID] = msg
		}
		promoted, e := promoteHistory(state, s, seen, monitor.Snapshot(peer), peer, time.Now().UTC())
		if e != nil {
			reason = e.Error()
			scope = failurePeer
			return
		}
		if promoted {
			status = "ok"
			return
		}
		_, e = page.Eval(`() => { const el=document.querySelector('.xhs-im-msg-list-wrap'); if(!el) throw Error('no history'); el.scrollTop=0; el.dispatchEvent(new Event('scroll')); }`)
		if e != nil {
			reason = "conversation DOM transport failed"
			return
		}
		if !pause(ctx, time.Second) {
			reason = "incomplete conversation history: timeout"
			scope = historyFailureScope(state, peer, func() (snapshot, error) { return readSnapshot(page.Context(parentCtx).Timeout(2 * time.Second)) })
			return
		}
	}
	reason = "incomplete conversation history: server range or DOM coverage missing"
	scope = historyFailureScope(state, peer, func() (snapshot, error) { return readSnapshot(page.Context(parentCtx).Timeout(2 * time.Second)) })
	return
}

// Only a fresh, successful DOM read binding this account and selected thread can
// classify missing history as peer-local. Transport, login and identity errors
// are account-wide; an old pre-timeout snapshot is not continuing-session proof.
func historyFailureScope(state *cache, peer string, read func() (snapshot, error)) failureScope {
	s, err := read()
	if err != nil || s.Login || validateSnapshotIdentity(state, s, peer) != nil {
		return failureAccount
	}
	return failurePeer
}

// Promotion time is the durable first verified observation, never an earlier
// incomplete scan time that might precede a successfully advanced watermark.
func promoteHistory(state *cache, s snapshot, seen map[string]domMessage, h historySnapshot, peer string, now time.Time) (bool, error) {
	if err := validateSnapshotIdentity(state, s, peer); err != nil {
		return false, err
	}
	if s.Busy || !historyDOMComplete(h, seen, peer, state.SenderUID) {
		return false, nil
	}
	s.Messages = nil
	ids := make([]string, 0, len(seen))
	for id := range seen {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return h.Messages[ids[i]].StoreID < h.Messages[ids[j]].StoreID })
	for _, id := range ids {
		s.Messages = append(s.Messages, seen[id])
	}
	if _, err := ingest(state, s, peer, now); err != nil {
		return false, err
	}
	for i := range state.Messages {
		if msg, ok := h.Messages[state.Messages[i].ID]; ok {
			state.Messages[i].Sequence = strconv.FormatInt(msg.StoreID, 10)
			state.Messages[i].ObservedAt = state.Messages[i].SentAt
		}
	}
	return true, nil
}
func historyDOMComplete(h historySnapshot, seen map[string]domMessage, peer, own string) bool {
	if !h.Complete {
		return false
	}
	for id, msg := range h.Messages {
		if msg.StoreID <= h.StartStoreID || msg.StoreID > h.MaxStoreID || msg.ContentType != 1 || msg.Revoked {
			continue
		}
		dom, ok := seen[id]
		if !ok || dom.Content != msg.Content {
			return false
		}
		if msg.SenderID == peer && msg.ReceiverID == own {
			if dom.Direction != "incoming" {
				return false
			}
		} else if msg.SenderID == own && msg.ReceiverID == peer {
			if dom.Direction != "outgoing" {
				return false
			}
		} else {
			return false
		}
	}
	for id, dom := range seen {
		msg, ok := h.Messages[id]
		if !ok || msg.ContentType != 1 || msg.Content != dom.Content {
			return false
		}
	}
	return true
}

func normalizedPeers(input []string) []string {
	unique := map[string]bool{}
	for _, p := range input {
		unique[p] = true
	}
	out := make([]string, 0, len(unique))
	for p := range unique {
		out = append(out, p)
	}
	sort.Strings(out)
	return out
}
func selectBatch(input []string, next string, limit int) []string {
	peers := normalizedPeers(input)
	if len(peers) == 0 || limit <= 0 {
		return nil
	}
	start := sort.SearchStrings(peers, next)
	if start == len(peers) {
		start = 0
	}
	if limit > len(peers) {
		limit = len(peers)
	}
	out := make([]string, 0, limit)
	for i := 0; i < limit; i++ {
		out = append(out, peers[(start+i)%len(peers)])
	}
	return out
}
func advancePeer(c *cache, input []string, scanned string) {
	peers := normalizedPeers(input)
	if len(peers) == 0 {
		c.NextPeer = ""
		return
	}
	next := sort.SearchStrings(peers, scanned)
	if next < len(peers) && peers[next] == scanned {
		next++
	}
	c.NextPeer = peers[next%len(peers)]
}
func pause(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}

const snapshotJS = `() => {
 const q=s=>document.querySelector(s), text=e=>(e?.textContent||'').trim();
 const visible=e=>!!e && e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0;
 const row=q('.xhs-im-conv-item--active[data-conv-kind="c2c"]');
 const win=q('.xhs-im-chat-window');
 const nick=text(row?.querySelector('.xhs-im-conv-item__name'));
 const header=win?.querySelector('.xhs-im-chat-window__header-avatar');
 const list=win?.querySelector('.xhs-im-msg-list-wrap');
 const messages=[...(win?.querySelectorAll('.chat-item[data-content-type="1"]')||[])].map(el=>{
  const avatar=el.querySelector('.chat-item__avatar-img');
  const right=!!el.querySelector('.chat-item__content--right');
  const mine=!!el.querySelector('.chat-item__bubble--me');
  // Positive incoming markers verified against the authorized test reply.
  const verifiedIncoming=!!el.querySelector('.chat-item__content--left') && !!el.querySelector('.chat-item__bubble--other');
  const peerAvatar=!!avatar && !!header && !!header.getAttribute('src') && avatar.getAttribute('src')===header.getAttribute('src') && nick!=='' && avatar.getAttribute('alt')!=='我的头像';
  return {ID:el.getAttribute('data-message-id')||'',Content:el.querySelector('.xhs-im-bubble__text')?.textContent||'',Direction:right&&mine?'outgoing':verifiedIncoming&&!right&&!mine&&peerAvatar?'incoming':'unknown'};
 });
 return JSON.stringify({Login:[...document.querySelectorAll('.login-container,[class*="login-modal"],.qrcode-img,[class*="login-box"]')].some(visible),Own:[...document.querySelectorAll('a[href^="/user/profile/"]')].filter(a=>text(a)==='我').map(a=>a.getAttribute('href').split('?')[0].split('/').pop()),Peer:row?.getAttribute('data-conv-id')||'',Nickname:nick,Header:text(win?.querySelector('.xhs-im-chat-window__header-name')),Messages:messages,Top:!!list&&list.scrollTop<=1,Busy:!!win&&[...win.querySelectorAll('[class*="loading"],[aria-busy="true"]')].some(visible)});
}`

func readSnapshot(p *rod.Page) (snapshot, error) {
	var s snapshot
	r, e := p.Eval(snapshotJS)
	if e != nil {
		return s, e
	}
	e = json.Unmarshal([]byte(r.Value.Str()), &s)
	return s, e
}
func validateSnapshotIdentity(c *cache, s snapshot, peer string) error {
	if len(s.Own) == 0 {
		return errors.New("logged-in identity unavailable")
	}
	for _, own := range s.Own {
		if own != c.SenderUID {
			return errors.New("logged-in identity mismatch")
		}
	}
	if s.Peer != peer || s.Nickname == "" || s.Header != s.Nickname {
		return errors.New("active peer identity not confirmed")
	}
	return nil
}
func ingest(c *cache, s snapshot, peer string, now time.Time) (bool, error) {
	if err := validateSnapshotIdentity(c, s, peer); err != nil {
		return false, err
	}
	existing := map[string]message{}
	for _, m := range c.Messages {
		existing[m.ID] = m
	}
	pending := []message{}
	for _, m := range s.Messages {
		if m.Direction == "outgoing" {
			continue
		}
		if m.Direction != "incoming" {
			return false, errors.New("unknown message direction")
		}
		if m.ID == "" || strings.TrimSpace(m.Content) == "" {
			return false, errors.New("inbound message ID or text missing")
		}
		if old, ok := existing[m.ID]; ok {
			if old.From != peer || old.Content != m.Content {
				return false, errors.New("message identity/content changed")
			}
			continue
		}
		next := message{c.AccountID, m.ID, peer, s.Nickname, m.Content, now.Format("2006-01-02T15:04:05.000Z"), "observed", "", now.Format("2006-01-02T15:04:05.000Z")}
		existing[m.ID] = next
		pending = append(pending, next)
	}
	c.Messages = append(c.Messages, pending...)
	return len(pending) > 0, nil
}
func loadCache(path, account, sender string) (cache, error) {
	c := cache{Version: 3, AccountID: account, SenderUID: sender, Messages: []message{}}
	raw, e := os.ReadFile(path)
	if errors.Is(e, os.ErrNotExist) {
		return c, nil
	}
	if e != nil {
		return c, errors.New("observation cache unreadable")
	}
	if json.Unmarshal(raw, &c) != nil || (c.Version != 1 && c.Version != 2 && c.Version != 3) || c.AccountID != account || c.SenderUID != sender {
		return c, errors.New("observation cache identity/schema mismatch")
	}
	ids := map[string]bool{}
	for _, m := range c.Messages {
		_, e = time.Parse(time.RFC3339Nano, m.SentAt)
		if e != nil || m.AccountID != account || !uidPattern.MatchString(m.From) || m.From == sender || m.ID == "" || ids[m.ID] || m.TimestampSource != "observed" || strings.TrimSpace(m.Content) == "" {
			return c, errors.New("invalid observation cache message")
		}
		ids[m.ID] = true
	}
	// Version 1 could contain observations from an incomplete scan. Retain the
	// rotation cursor, but reverify every message through the live UI before replay.
	if c.Version < 3 {
		c.Version = 3
		c.Messages = []message{}
	}
	return c, nil
}
func saveCache(path string, c cache) error {
	raw, e := json.Marshal(c)
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(path), ".dm-inbox-observed-*")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if e = f.Chmod(0600); e == nil {
		_, e = f.Write(raw)
	}
	if e == nil {
		e = f.Sync()
	}
	closeErr := f.Close()
	if e != nil {
		return e
	}
	if closeErr != nil {
		return closeErr
	}
	if e = os.Rename(f.Name(), path); e != nil {
		return e
	}
	d, e := os.Open(filepath.Dir(path))
	if e != nil {
		return e
	}
	defer d.Close()
	return d.Sync()
}
func replay(c cache, since time.Time, targets []string) []message {
	allowed := map[string]bool{}
	for _, p := range targets {
		allowed[p] = true
	}
	out := []message{}
	for _, m := range c.Messages {
		t, _ := time.Parse(time.RFC3339Nano, m.SentAt)
		if !t.Before(since) && (len(allowed) == 0 || allowed[m.From]) {
			out = append(out, m)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].From != out[j].From {
			return out[i].From < out[j].From
		}
		aseq, _ := strconv.ParseInt(out[i].Sequence, 10, 64)
		bseq, _ := strconv.ParseInt(out[j].Sequence, 10, 64)
		if aseq > 0 && bseq > 0 {
			return aseq < bseq
		}
		if out[i].SentAt == out[j].SentAt {
			return false
		}
		a, _ := time.Parse(time.RFC3339Nano, out[i].SentAt)
		b, _ := time.Parse(time.RFC3339Nano, out[j].SentAt)
		return a.Before(b)
	})
	return out
}
