// Read-only inbox transport: DOM text, with normal browser response metadata
// proving history coverage. Opening a conversation can mark it read.
// Never accesses message framework stores or sends messages. Session refresh is separately identity verified.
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
	HistoryBaseline bool   `json:"history_baseline"`
	HistoryAfter    string `json:"history_after,omitempty"`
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
	Requested         []string           `json:"requested_peer_ids"`
	Checked           []string           `json:"checked_peer_ids"`
	Failed            []string           `json:"failed_peer_ids"`
	CheckedAt         string             `json:"checked_at"`
	Discovery         string             `json:"discovery"`
	PeerCheckedAt     map[string]string  `json:"peer_checked_at,omitempty"`
	DiscoveryEvidence *discoveryEvidence `json:"discovery_evidence,omitempty"`
}
type cache struct {
	PreferDiscoveryBacklog bool                      `json:"prefer_discovery_backlog,omitempty"`
	SeedReplaySince        map[string]string         `json:"seed_replay_since,omitempty"`
	NextActive             string                    `json:"next_active,omitempty"`
	NextLane               int                       `json:"next_lane,omitempty"`
	DiscoveryGeneration    int64                     `json:"discovery_generation,omitempty"`
	DiscoveryStamps        map[string]discoveryStamp `json:"discovery_stamps,omitempty"`
	PendingRecent          map[string]discoveryStamp `json:"pending_recent,omitempty"`
	DiscoveredPeers        []string                  `json:"discovered_peers,omitempty"`
	DiscoveryOffset        float64                   `json:"discovery_offset,omitempty"`
	StrangerPeers          []string                  `json:"stranger_peer_ids,omitempty"`
	StrangerOffset         int                       `json:"stranger_offset,omitempty"`
	Baselines              map[string]int64          `json:"history_baselines,omitempty"`
	LastReads              map[string]string         `json:"last_complete_reads,omitempty"`
	NextPeer               string                    `json:"next_peer,omitempty"`
	Version                int                       `json:"version"`
	AccountID              string                    `json:"account_id"`
	SenderUID              string                    `json:"sender_user_id"`
	Messages               []message                 `json:"messages"`
}
type domMessage struct{ ID, Content, Direction string }
type snapshot struct {
	Login, Challenge, Error bool
	ChatReady               bool
	Own                     []string
	Peer, Nickname, Header  string
	RoutePeer               string
	Messages                []domMessage
	Top                     bool
	Busy                    bool
}

var uidPattern = regexp.MustCompile(`^[0-9a-f]{24}$`)

type peers []string

const maxKnownSeeds = 1000
const seedWindowLaneSize = 3

func (p *peers) String() string { return strings.Join(*p, ",") }
func (p *peers) Set(s string) error {
	if len(*p) >= maxKnownSeeds || !uidPattern.MatchString(s) {
		return errors.New("invalid peer UID")
	}
	*p = append(*p, s)
	return nil
}

type seedFloors map[string]string

func (f *seedFloors) String() string { return "" }
func (f *seedFloors) Set(arg string) error {
	peer, since, ok := strings.Cut(arg, "=")
	if !ok || !uidPattern.MatchString(peer) || len(*f) >= 2*seedWindowLaneSize {
		return errors.New("invalid known seed replay floor")
	}
	if _, duplicate := (*f)[peer]; duplicate {
		return errors.New("duplicate known seed replay floor")
	}
	if since != "" {
		at, err := time.Parse(time.RFC3339Nano, since)
		if err != nil || !strings.HasSuffix(since, "Z") || at.UnixMilli() <= 0 {
			return errors.New("invalid known seed replay floor")
		}
	}
	(*f)[peer] = since
	return nil
}

func orderedUniquePeers(input []string) []string {
	result := []string{}
	seen := map[string]bool{}
	for _, peer := range input {
		if !seen[peer] {
			seen[peer] = true
			result = append(result, peer)
		}
	}
	return result
}

func main() {
	logrus.SetOutput(os.Stderr)
	logrus.SetLevel(logrus.ErrorLevel)
	account := flag.String("account-id", "", "configured account ID")
	sender := flag.String("sender-uid", "", "actual logged-in user UID")
	sinceArg := flag.String("since", "", "inclusive UTC RFC3339 observation watermark")
	timeout := flag.Duration("timeout", 120*time.Second, "overall timeout")
	headless := flag.Bool("headless", true, "run headless")
	var targets, priority peers
	floors := seedFloors{}
	flag.Var(&priority, "priority-peer-uid", "active known peer (repeatable)")
	flag.Var(&targets, "peer-uid", "known-contact peer scope (repeatable)")
	flag.Var(&floors, "seed-replay-since", "rotating seed replay floor, UID=UTC RFC3339 (repeatable)")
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
	targets, priority = orderedUniquePeers(targets), orderedUniquePeers(priority)
	known := map[string]bool{}
	for _, p := range targets {
		if p == *sender {
			out.Reason = "peer must differ from sender"
			return
		}
		known[p] = true
	}
	active := map[string]bool{}
	for _, p := range priority {
		if !known[p] {
			out.Reason = "priority peer outside known scope"
			return
		}
		active[p] = true
	}
	var window *seedWindow
	if len(floors) > 0 {
		if len(floors) != len(known) || len(priority) > seedWindowLaneSize || len(known)-len(priority) > seedWindowLaneSize {
			out.Reason = "invalid known seed window"
			return
		}
		window = &seedWindow{floors: floors}
		for _, p := range targets {
			if _, ok := floors[p]; !ok {
				out.Reason = "missing known seed replay floor"
				return
			}
			if !active[p] {
				window.backlog = append(window.backlog, p)
			}
		}
	}
	ctx, lifetime, cancel := browser.HelperContexts(*timeout)
	defer cancel()
	if ctx.Err() != nil {
		out.Reason = "inbox reader deadline leaves no time for verified browser cleanup"
		return
	}
	cookiePath := cookies.GetCookiesFilePath()
	cpath := filepath.Join(filepath.Dir(cookiePath), ".dm-inbox-observed.json")
	b := browser.NewBrowser(*headless, browser.MainlandOnly(), browser.WithAccountFingerprint(), browser.WithStartupContext(ctx), browser.WithCleanupContext(lifetime))
	defer b.Close()
	state, err := loadCache(cpath, *account, *sender)
	if err != nil {
		out.Reason = err.Error()
		return
	}
	page, err := b.NewPageContext(ctx)
	if page != nil {
		defer b.ClosePage(page)
	}
	if err != nil {
		out.Reason = "browser page unavailable"
		return
	}
	page.MustSetViewport(1440, 900, 1, false)
	discoveryStatus, discoveryReason, discovered := discoverPeers(ctx, page, &state, cpath)
	if discoveryStatus != "ok" {
		out.Status, out.Reason = discoveryStatus, discoveryReason
		return
	}
	targets = append(targets, state.DiscoveredPeers...)
	targets = normalizedPeers(targets)
	const maxPeersPerRead = 3
	out.Status, out.Reason, out.Messages, out.Coverage = pollReaderBatch(&state, targets, since, cpath, maxPeersPerRead,
		func(peer string) (string, string, failureScope) {
			if ctx.Err() != nil {
				return "unavailable", "inbox read deadline reached", failureAccount
			}
			return scanPeer(ctx, page, &state, peer)
		}, time.Now, priority, window)
	if len(targets) == 0 {
		// Preserve fresh discovery status even when no thread can be attempted.
		out.Coverage = coverageForPoll(out.Status, failurePeer, targets, []string{}, time.Now().UTC())
	}
	if out.Coverage != nil {
		out.Coverage.Discovery = "partial_conversation_list"
		out.Coverage.DiscoveryEvidence = discovered
	}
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

// Persist the fair cursor and all verified observations before returning coverage.
// A peer-local failure cannot block another selected peer. An account-wide
// failure discards current freshness but still keeps durable observations.
func pollBatch(state *cache, targets []string, since time.Time, cpath string, limit int, scan func(string) (string, string, failureScope), now func() time.Time, priority ...[]string) (string, string, []message, *coverage) {
	var active []string
	if len(priority) > 0 {
		active = priority[0]
		if active == nil {
			active = []string{}
		}
	}
	return pollReaderBatch(state, targets, since, cpath, limit, scan, now, active, nil)
}

func pollReaderBatch(state *cache, targets []string, since time.Time, cpath string, limit int, scan func(string) (string, string, failureScope), now func() time.Time, active []string, window *seedWindow) (string, string, []message, *coverage) {
	batch := selectBatch(targets, state.NextPeer, limit)
	selected := []scheduledPeer{}
	if active != nil || window != nil {
		selected = scheduleInboxPeers(state, targets, active, limit, window)
		batch = []string{}
		for _, item := range selected {
			batch = append(batch, item.peer)
		}
	}
	if len(batch) == 0 {
		return "unavailable", "no verified conversation candidates; inbox discovery remains partial", nil, nil
	}
	if window != nil {
		if state.SeedReplaySince == nil {
			state.SeedReplaySince = map[string]string{}
		}
		for peer, floor := range window.floors {
			state.SeedReplaySince[peer] = floor
		}
	}
	out := &coverage{Requested: targets, Checked: []string{}, Failed: []string{}, Discovery: "known_peers_only", PeerCheckedAt: map[string]string{}}
	reason := "incomplete peer history"
	for index, peer := range batch {
		status, detail, scope := scan(peer)
		if active != nil || window != nil {
			advanceInboxSchedule(state, targets, active, selected[index], window)
		} else {
			advancePeer(state, targets, peer)
		}
		if err := saveCache(cpath, *state); err != nil {
			return "unavailable", "observation/rotation cache write failed", nil, nil
		}
		at := now().UTC().Format("2006-01-02T15:04:05.000Z")
		out.CheckedAt = at
		if status == "ok" {
			out.Checked = append(out.Checked, peer)
			out.PeerCheckedAt[peer] = at
			continue
		}
		if scope != failurePeer || status == "requires_auth" {
			return status, detail, nil, nil
		}
		out.Failed = append(out.Failed, peer)
		reason = detail
	}
	if len(out.Checked) == 0 {
		return "unavailable", reason, nil, out
	}
	floors := seedFloors{}
	if window != nil {
		for peer, floor := range window.floors {
			floors[peer] = floor
		}
	}
	for _, peer := range out.Checked {
		// An independently discovered seed can be freshly checked outside its
		// current DB window. Its last supplied floor still protects pending replay.
		if floor, ok := state.SeedReplaySince[peer]; ok {
			floors[peer] = floor
		}
	}
	return "ok", "", replay(*state, since, targets, floors), out
}

// Kept for existing unit checks of the one-peer rotation boundary.
func pollScoped(state *cache, targets []string, since time.Time, cpath string, scan func(string) (string, string, failureScope)) (string, string, []message, failureScope) {
	status, reason, messages, coverage := pollBatch(state, targets, since, cpath, 1, scan, time.Now)
	if status == "ok" {
		return status, reason, messages, ""
	}
	if coverage != nil {
		return status, reason, nil, failurePeer
	}
	return status, reason, nil, failureAccount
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
	// Start ordinary routing and shared list loading in the same monitored
	// document. Reloading for a folder retry restarts the shared list paging.
	page.MustNavigate("https://www.xiaohongshu.com/chat?openUid=" + url.QueryEscape(peer)).MustWaitLoad()
	if !pause(ctx, 3*time.Second) {
		reason = "conversation timeout"
		return
	}
	var nextFolderAction, ordinaryCheckAt time.Time
	folderBlocked := false
	seen := map[string]domMessage{}
	for attempt := 0; attempt < 100; attempt++ {
		s, e := readSnapshot(page)
		if e != nil {
			reason = "could not read inbox DOM"
			return
		}
		if failureStatus, detail := s.sessionFailure(); failureStatus != "" {
			status, reason = failureStatus, detail
			return
		}
		if folderBlocked {
			reason = "conversation folder account identity or access unverified"
			return
		}
		if e = validateSnapshotIdentity(state, s, peer); e != nil {
			reason = e.Error()
			if len(s.Own) > 0 && !ownIdentity(state, s) {
				return // positive conflicting account evidence
			}
			if now := time.Now(); s.ChatReady && ownIdentity(state, s) && !now.Before(nextFolderAction) {
				if !ordinaryCheckAt.IsZero() && !now.Before(ordinaryCheckAt) {
					// Give an ordinary row activated by the route a chance to bind
					// if it arrived while the folder was shown.
					folderBlocked = strangerAction(page, state, "back", "").State == "blocked"
					ordinaryCheckAt = time.Time{}
				} else {
					switch selectStrangerPeer(page, state, peer) {
					case "blocked":
						folderBlocked = true
					case "selected", "binding":
						// Await active-row/header proof. A click alone cannot bind it.
						nextFolderAction = now.Add(2 * time.Second)
						ordinaryCheckAt = time.Time{}
					case "waiting":
						if ordinaryCheckAt.IsZero() {
							ordinaryCheckAt = now.Add(2 * time.Second)
						}
					}
				}
				if folderBlocked {
					continue // inspect blocker without reducing it to a peer-local timeout
				}
			}
			if pause(ctx, 500*time.Millisecond) {
				continue
			}
			scope = historyFailureScope(state, peer, func() (snapshot, error) { return readSnapshot(page.Context(parentCtx).Timeout(2 * time.Second)) })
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
		_, e = page.Eval(`() => { const el=document.querySelector('.xhs-im-msg-list-wrap'); if(el) { el.scrollTop=0; el.dispatchEvent(new Event('scroll')); } }`)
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

// A fresh account observation and the selected thread, or a trusted exact
// openUid route with no conflicting thread in the ordinary view, localizes a
// failed attempt. The route alone cannot verify a thread or promote observations.
func historyFailureScope(state *cache, peer string, read func() (snapshot, error)) failureScope {
	s, err := read()
	status, _ := s.sessionFailure()
	if err != nil || status != "" || !ownIdentity(state, s) {
		return failureAccount
	}
	if validateSnapshotIdentity(state, s, peer) == nil || (s.Peer == "" && s.RoutePeer == peer) {
		return failurePeer
	}
	return failureAccount
}

// Promotion time is the durable first verified observation, never an earlier
// incomplete scan time that might precede a successfully advanced watermark.
func promoteHistory(state *cache, s snapshot, seen map[string]domMessage, h historySnapshot, peer string, now time.Time) (bool, error) {
	if status, reason := s.sessionFailure(); status != "" {
		return false, errors.New(reason)
	}
	if err := validateSnapshotIdentity(state, s, peer); err != nil {
		return false, err
	}
	if s.Busy || (h.MaxStoreID == 0 && !s.Top) || !historyDOMComplete(h, seen, peer, state.SenderUID) {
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
	if state.Baselines == nil {
		state.Baselines = map[string]int64{}
	}
	if _, ok := state.Baselines[peer]; !ok {
		state.Baselines[peer] = h.MaxStoreID
	}
	for i := range state.Messages {
		if msg, ok := h.Messages[state.Messages[i].ID]; ok {
			if state.Messages[i].Sequence == "" {
				state.Messages[i].HistoryBaseline = msg.StoreID <= state.Baselines[peer]
				state.Messages[i].HistoryAfter = state.LastReads[peer]
				if state.Messages[i].HistoryAfter == "" {
					state.Messages[i].HistoryBaseline = true
				}
				if at, ok := verifiedPlatformTime(msg.CreatedAt, now); ok {
					state.Messages[i].SentAt = at
					state.Messages[i].TimestampSource = "platform"
					state.Messages[i].HistoryBaseline = false
				}
			}
			state.Messages[i].Sequence = strconv.FormatInt(msg.StoreID, 10)
		}
	}
	if state.LastReads == nil {
		state.LastReads = map[string]string{}
	}
	state.LastReads[peer] = now.UTC().Format("2006-01-02T15:04:05.000Z")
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
 const text=e=>(e?.textContent||'').trim();
 const visible=e=>!!e && e.getBoundingClientRect().width>0 && e.getBoundingClientRect().height>0;
 const anyVisible=selector=>[...document.querySelectorAll(selector)].some(visible);
 // The folder replaces ordinary rows, so an empty active list there cannot prove that the route is uncontested.
 const folderView=anyVisible('.xhs-im-conv-list__stranger-header,.xhs-im-conv-list__back-btn');
 const active=document.querySelectorAll('.xhs-im-conv-item--active[data-conv-kind="c2c"]');
 const row=active.length===1?active[0]:null;
 const windows=document.querySelectorAll('.xhs-im-chat-window');
 const win=windows.length===1?windows[0]:null;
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
 const trusted=location.origin==='https://www.xiaohongshu.com',chat=trusted&&location.pathname==='/chat';
 return JSON.stringify({
  Login:anyVisible('.login-container'),
  Challenge:anyVisible('.captcha-modal-content'),
  Error:anyVisible('.access-wrapper,.error-wrapper,.not-found-wrapper,.blocked-wrapper'),
  ChatReady:chat&&document.readyState==='complete',
  Own:trusted?[...document.querySelectorAll('a[href^="/user/profile/"]')].filter(a=>text(a)==='我').map(a=>new URL(a.href).pathname.replace(/\/$/,'').split('/').pop()):[],
  RoutePeer:chat&&!folderView&&active.length===0?new URLSearchParams(location.search).get('openUid')||'':'',
  Peer:row?.getAttribute('data-conv-id')||'',Nickname:nick,Header:text(win?.querySelector('.xhs-im-chat-window__header-name')),
  Messages:messages,Top:!!list&&list.scrollTop<=1,Busy:!!win&&[...win.querySelectorAll('[class*="loading"],[aria-busy="true"]')].some(visible)
 });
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

// Login chrome only proves logout on complete, trusted chat with no own links.
// Visible blockers can coexist with retained identity and conversation markup.
func (s snapshot) sessionFailure() (status, reason string) {
	switch {
	case s.Challenge:
		return "unavailable", "inbox challenge visible"
	case s.Error:
		return "unavailable", "inbox access error visible"
	case s.Login && s.ChatReady && len(s.Own) == 0:
		return "requires_auth", "login required"
	case s.Login:
		return "unavailable", "inbox login state unconfirmed"
	default:
		return "", ""
	}
}

func ownIdentity(c *cache, s snapshot) bool {
	if len(s.Own) == 0 {
		return false
	}
	for _, own := range s.Own {
		if own != c.SenderUID {
			return false
		}
	}
	return true
}
func validateSnapshotIdentity(c *cache, s snapshot, peer string) error {
	if !ownIdentity(c, s) {
		return errors.New("logged-in identity unavailable or mismatched")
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
		next := message{c.AccountID, m.ID, peer, s.Nickname, m.Content, now.Format("2006-01-02T15:04:05.000Z"), "observed", "", now.Format("2006-01-02T15:04:05.000Z"), true, ""}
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
	if c.NextLane < 0 || c.NextLane > 2 || c.DiscoveryGeneration < 0 || len(c.DiscoveryStamps) > maxDiscoveredPeers || len(c.PendingRecent) > maxDiscoveredPeers || len(c.DiscoveredPeers) > maxDiscoveredPeers || c.DiscoveryOffset < 0 || c.DiscoveryOffset > 1e9 || c.StrangerOffset < 0 || c.StrangerOffset > 1e9 || len(c.StrangerPeers) > len(c.DiscoveredPeers) {
		return c, errors.New("invalid discovery cache")
	}
	discovered := map[string]bool{}
	for _, peer := range c.DiscoveredPeers {
		if !uidPattern.MatchString(peer) || peer == sender {
			return c, errors.New("invalid discovery peer")
		}
		discovered[peer] = true
	}
	for _, peer := range c.StrangerPeers {
		if !discovered[peer] {
			return c, errors.New("invalid stranger folder candidate")
		}
		delete(discovered, peer)
	}
	for _, entries := range []map[string]discoveryStamp{c.DiscoveryStamps, c.PendingRecent} {
		for peer, stamp := range entries {
			if !uidPattern.MatchString(peer) || peer == sender || stamp.Generation < 0 || stamp.Rank < 0 {
				return c, errors.New("invalid discovery priority cache")
			}
		}
	}
	for peer, baseline := range c.Baselines {
		if !uidPattern.MatchString(peer) || peer == sender || baseline < 0 {
			return c, errors.New("invalid history baseline")
		}
	}
	for peer, at := range c.LastReads {
		if _, err := time.Parse(time.RFC3339Nano, at); err != nil || !uidPattern.MatchString(peer) || peer == sender {
			return c, errors.New("invalid completed read cache")
		}
	}
	for peer, floor := range c.SeedReplaySince {
		if !uidPattern.MatchString(peer) || peer == sender {
			return c, errors.New("invalid known seed replay cache")
		}
		if floor != "" {
			if _, err := time.Parse(time.RFC3339Nano, floor); err != nil {
				return c, errors.New("invalid known seed replay cache")
			}
		}
	}
	ids := map[string]bool{}
	for i, m := range c.Messages {
		_, e = time.Parse(time.RFC3339Nano, m.SentAt)
		if e != nil || m.AccountID != account || !uidPattern.MatchString(m.From) || m.From == sender || m.ID == "" || ids[m.ID] || (m.TimestampSource != "observed" && m.TimestampSource != "platform") || strings.TrimSpace(m.Content) == "" {
			return c, errors.New("invalid observation cache message")
		}
		if m.ObservedAt != "" {
			observed, err := time.Parse(time.RFC3339Nano, m.ObservedAt)
			sent, _ := time.Parse(time.RFC3339Nano, m.SentAt)
			if err != nil || (m.TimestampSource == "platform" && sent.After(observed)) {
				return c, errors.New("invalid cached observation time")
			}
		}
		if m.HistoryAfter != "" {
			after, err := time.Parse(time.RFC3339Nano, m.HistoryAfter)
			observed, oe := time.Parse(time.RFC3339Nano, m.ObservedAt)
			if err != nil || oe != nil || after.After(observed) {
				return c, errors.New("invalid cached history lower bound")
			}
		}
		ids[m.ID] = true
		// Pre-baseline caches must not classify first-observed historical text as new.
		if _, ok := c.Baselines[m.From]; !ok && m.TimestampSource != "platform" {
			c.Messages[i].HistoryBaseline = true
		}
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
func replay(c cache, since time.Time, targets []string, overrides ...seedFloors) []message {
	allowed := map[string]bool{}
	for _, p := range targets {
		allowed[p] = true
	}
	out := []message{}
	floors := map[string]time.Time{}
	if len(overrides) > 0 {
		for peer, value := range overrides[0] {
			floors[peer], _ = time.Parse(time.RFC3339Nano, value)
		}
	}
	for _, m := range c.Messages {
		at := m.ObservedAt
		if at == "" {
			at = m.SentAt
		}
		t, _ := time.Parse(time.RFC3339Nano, at)
		floor, ok := floors[m.From]
		if !ok {
			floor = since
		}
		if !t.Before(floor) && (len(allowed) == 0 || allowed[m.From]) {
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

// Numeric seconds and milliseconds have disjoint plausible epoch ranges. Do not
// guess fractional, microsecond, missing or future timestamps. Date bounds are
// intentionally conservative; ambiguity retains the durable StoreID baseline.
func verifiedPlatformTime(value int64, now time.Time) (string, bool) {
	earliest := time.Date(2013, 1, 1, 0, 0, 0, 0, time.UTC)
	var at time.Time
	if value >= earliest.Unix() && value <= now.Unix() {
		at = time.Unix(value, 0)
	} else if value >= earliest.UnixMilli() && value <= now.UnixMilli() {
		at = time.UnixMilli(value)
	} else {
		return "", false
	}
	return at.UTC().Format("2006-01-02T15:04:05.000Z"), true
}
