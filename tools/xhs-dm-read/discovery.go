package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/proto"
)

// Candidate evidence only. History and incoming direction still require the
// independent selected-thread DOM + complete StoreID range checks.
type discoveryEvidence struct {
	Sender         string   `json:"sender_user_id"`
	Peers          []string `json:"peer_ids"`
	Source         string   `json:"source"`
	CheckedAt      string   `json:"checked_at"`
	StrangerFolder string   `json:"stranger_folder"`
	StrangerPeers  []string `json:"stranger_peer_ids"`
}

const maxDiscoveredPeers = 5000

type discoveryMonitor struct {
	mu     sync.Mutex
	own    string
	peers  map[string]bool
	stamps map[string]discoveryStamp
	stop   func()
}

func discoveryEndpoint(raw string) string {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.Host != "edith.xiaohongshu.com" || u.User != nil {
		return ""
	}
	switch u.Path {
	case "/api/im/web/v3/chats", "/api/sns/v1/im/web/get_recent_chats":
		return u.Path
	}
	return ""
}
func (m *discoveryMonitor) observe(endpoint string, raw []byte) {
	var r struct {
		Success bool `json:"success"`
		Code    *int `json:"code"`
		Data    struct {
			Chats []struct {
				Own  string `json:"user_id"`
				Peer string `json:"chat_user_id"`
				Max  *int64 `json:"max_store_id"`
				Last *int64 `json:"last_msg_time"`
			} `json:"chats"`
			Users []struct {
				Peer  string `json:"user_id"`
				Group *bool  `json:"is_group_chat"`
			} `json:"user_list"`
		} `json:"data"`
	}
	if json.Unmarshal(raw, &r) != nil || !r.Success || r.Code == nil || *r.Code != 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	add := func(peer string) {
		if uidPattern.MatchString(peer) && peer != m.own && len(m.peers) < maxDiscoveredPeers {
			m.peers[peer] = true
		}
	}
	switch endpoint {
	case "/api/im/web/v3/chats":
		for _, row := range r.Data.Chats {
			if row.Own == m.own {
				add(row.Peer)
				if m.stamps == nil {
					m.stamps = map[string]discoveryStamp{}
				}
				if row.Max != nil && *row.Max >= 0 && row.Last != nil && *row.Last >= 0 {
					rank := int64(0)
					if at, ok := verifiedPlatformTime(*row.Last, time.Now().UTC()); ok {
						parsed, _ := time.Parse(time.RFC3339Nano, at)
						rank = parsed.UnixMilli()
					}
					m.stamps[row.Peer] = discoveryStamp{Signature: strconv.FormatInt(*row.Max, 10) + ":" + strconv.FormatInt(*row.Last, 10), Rank: rank}
				}
			}
		}
	case "/api/sns/v1/im/web/get_recent_chats":
		for _, row := range r.Data.Users {
			if row.Group != nil && !*row.Group {
				add(row.Peer)
			}
		}
	}
}
func startDiscoveryMonitor(page *rod.Page, own string) (*discoveryMonitor, error) {
	m := &discoveryMonitor{own: own, peers: map[string]bool{}}
	ctx, cancel := context.WithCancel(page.GetContext())
	p := page.Context(ctx)
	if e := (proto.NetworkEnable{}).Call(p); e != nil {
		cancel()
		return nil, e
	}
	pending := map[proto.NetworkRequestID]string{}
	cached := map[proto.NetworkRequestID]bool{}
	wait := p.EachEvent(func(e *proto.NetworkResponseReceived) {
		endpoint := discoveryEndpoint(e.Response.URL)
		if endpoint != "" && e.Response.Status == 200 && !e.Response.FromDiskCache && !e.Response.FromServiceWorker && !e.Response.FromPrefetchCache && !cached[e.RequestID] {
			pending[e.RequestID] = endpoint
		}
	}, func(e *proto.NetworkRequestServedFromCache) {
		cached[e.RequestID] = true
		delete(pending, e.RequestID)
	}, func(e *proto.NetworkLoadingFinished) {
		delete(cached, e.RequestID)
		endpoint, ok := pending[e.RequestID]
		delete(pending, e.RequestID)
		if !ok {
			return
		}
		body, err := (proto.NetworkGetResponseBody{RequestID: e.RequestID}).Call(p)
		if err != nil {
			return
		}
		raw := []byte(body.Body)
		if body.Base64Encoded {
			raw, err = base64.StdEncoding.DecodeString(body.Body)
			if err != nil {
				return
			}
		}
		if len(raw) <= 4*1024*1024 {
			m.observe(endpoint, raw)
		}
	}, func(e *proto.NetworkLoadingFailed) { delete(pending, e.RequestID); delete(cached, e.RequestID) })
	done := make(chan struct{})
	go func() { defer close(done); wait() }()
	m.stop = func() { cancel(); <-done }
	return m, nil
}
func (m *discoveryMonitor) candidates() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := []string{}
	for peer := range m.peers {
		out = append(out, peer)
	}
	sort.Strings(out)
	return out
}

// Uses only the observed c2c rows. Finds their actual scrolling ancestor by
// geometry. The separate stranger folder has its own rendered surface.
// No movement is a traversal reset, NEVER a full-inbox terminal marker.
const discoveryJS = `(offset) => {
 const rows=[...document.querySelectorAll('.xhs-im-conv-item[data-conv-kind="c2c"]')];
 const peers=rows.filter(r=>(r.querySelector('.xhs-im-conv-item__name')?.textContent||'').trim()).map(r=>r.getAttribute('data-conv-id'));
 let box=rows[0]?.parentElement;
 while(box && !(box.scrollHeight>box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box=box.parentElement;
 if(!box) return JSON.stringify({Peers:peers,Next:0});
 const before=box.scrollTop;
 box.scrollTop=offset===0?0:Math.min(offset,box.scrollHeight-box.clientHeight);
 box.dispatchEvent(new Event('scroll'));
 return JSON.stringify({Peers:peers,Next:box.scrollTop===before&&offset!==0?0:box.scrollTop+Math.max(1,box.clientHeight*0.8)});
}`

func discoverPeers(ctx context.Context, page *rod.Page, state *cache, cpath string) (string, string, *discoveryEvidence) {
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	page = page.Context(ctx)
	monitor, e := startDiscoveryMonitor(page, state.SenderUID)
	if e != nil {
		return "unavailable", "conversation discovery monitor unavailable", nil
	}
	defer monitor.stop()
	page.MustNavigate("https://www.xiaohongshu.com/chat").MustWaitLoad()
	if !pause(ctx, 3*time.Second) {
		return "unavailable", "conversation discovery deadline reached", nil
	}
	candidates := []string{}
	for step := 0; step < 4; step++ {
		s, e := readSnapshot(page)
		if e != nil {
			return "unavailable", "conversation discovery DOM unavailable", nil
		}
		if status, reason := s.sessionFailure(); status != "" {
			return status, reason, nil
		}
		if !s.ChatReady || !ownIdentity(state, s) {
			return "unavailable", "conversation discovery account identity unverified", nil
		}
		r, e := page.Eval(discoveryJS, state.DiscoveryOffset)
		if e != nil {
			return "unavailable", "conversation list unavailable", nil
		}
		var d struct {
			Peers []string
			Next  float64
		}
		if json.Unmarshal([]byte(r.Value.Str()), &d) != nil {
			return "unavailable", "conversation list malformed", nil
		}
		candidates = append(candidates, d.Peers...)
		state.DiscoveryOffset = d.Next
		if !pause(ctx, 400*time.Millisecond) {
			return "unavailable", "conversation discovery deadline reached", nil
		}
	}
	// Recheck after scrolling/network observations before persisting any candidates.
	s, e := readSnapshot(page)
	if e != nil {
		return "unavailable", "conversation discovery identity unavailable", nil
	}
	if status, reason := s.sessionFailure(); status != "" {
		return status, reason, nil
	}
	if !s.ChatReady || !ownIdentity(state, s) {
		return "unavailable", "conversation discovery account identity unverified", nil
	}
	// Capture the final scroll viewport as well, before saving the next offset.
	final, e := page.Eval(`() => JSON.stringify([...document.querySelectorAll('.xhs-im-conv-item[data-conv-kind="c2c"]')].filter(r=>(r.querySelector('.xhs-im-conv-item__name')?.textContent||'').trim()).map(r=>r.getAttribute('data-conv-id')))`)
	if e != nil {
		return "unavailable", "conversation list unavailable", nil
	}
	var finalPeers []string
	if json.Unmarshal([]byte(final.Value.Str()), &finalPeers) != nil {
		return "unavailable", "conversation list malformed", nil
	}
	candidates = append(candidates, finalPeers...)
	strangers, restored := discoverStrangerFolder(ctx, page, state)
	s, e = readSnapshot(page)
	if e != nil {
		return "unavailable", "conversation discovery identity unavailable", nil
	}
	if status, reason := s.sessionFailure(); status != "" {
		return status, reason, nil
	}
	if !restored || !s.ChatReady || !ownIdentity(state, s) {
		return "unavailable", "conversation list or account identity could not be restored", nil
	}
	candidates = append(candidates, strangers.Peers...)
	candidates = append(candidates, monitor.candidates()...)
	monitor.mu.Lock()
	stamps := map[string]discoveryStamp{}
	for p, s := range monitor.stamps {
		stamps[p] = s
	}
	monitor.mu.Unlock()
	mergeDiscoveryEvidence(state, candidates, stamps)
	retainStrangerDiscovery(state, strangers)
	if e := saveCache(cpath, *state); e != nil {
		return "unavailable", "discovery cache write failed", nil
	}
	return "ok", "", &discoveryEvidence{
		Sender: state.SenderUID, Peers: state.DiscoveredPeers, Source: "browser_conversation_list",
		CheckedAt: time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), StrangerFolder: strangers.State, StrangerPeers: state.StrangerPeers,
	}
}

func retainStrangerDiscovery(state *cache, view strangerView) {
	if view.State == "partial" || view.State == "empty" {
		state.StrangerOffset = view.Next
	}
	folder := map[string]bool{}
	for _, peers := range [][]string{state.StrangerPeers, view.Peers} {
		for _, peer := range peers {
			folder[peer] = true
		}
	}
	// Keep folder provenance only for candidates retained within the shared cap.
	state.StrangerPeers = []string{}
	for _, peer := range state.DiscoveredPeers {
		if folder[peer] {
			state.StrangerPeers = append(state.StrangerPeers, peer)
		}
	}
}
func mergeDiscovered(state *cache, candidates []string) {
	mergeDiscoveryEvidence(state, candidates, nil)
}
