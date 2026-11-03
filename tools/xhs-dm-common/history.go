package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/proto"
)

// This monitor only reads responses to requests made by the normal browser UI.
// It neither issues private API requests nor accesses framework state. Bodies are
// never logged or persisted. Only explicitly scoped conversations are retained.
type historyMessage struct {
	CreatedAt   int64
	ID          string
	SenderID    string
	ReceiverID  string
	StoreID     int64
	ContentType int
	Content     string
	Revoked     bool
}
type historySnapshot struct {
	Complete     bool
	StartStoreID int64
	MaxStoreID   int64
	Messages     map[string]historyMessage
}
type historyPeer struct {
	rangeKnown bool
	start, max int64
	invalid    bool
	messages   map[string]historyMessage
	stores     map[int64]string
}
type historyMonitor struct {
	mu       sync.Mutex
	own      string
	peers    map[string]*historyPeer
	cancel   context.CancelFunc
	done     chan struct{}
	stopOnce sync.Once
}

var historyUIDPattern = regexp.MustCompile(`^[0-9a-f]{24}$`)

func newHistoryMonitor(own string, peers []string) *historyMonitor {
	m := &historyMonitor{own: own, peers: map[string]*historyPeer{}}
	for _, p := range peers {
		if historyUIDPattern.MatchString(own) && historyUIDPattern.MatchString(p) && p != own {
			m.peers[p] = &historyPeer{messages: map[string]historyMessage{}, stores: map[int64]string{}}
		}
	}
	return m
}
func historyEndpoint(raw string) string {
	u, e := url.Parse(raw)
	if e != nil || u.Scheme != "https" || u.Host != "edith.xiaohongshu.com" || u.User != nil {
		return ""
	}
	switch u.Path {
	case "/api/im/web/v3/chats", "/api/im/web/messages/history":
		return u.Path
	}
	return ""
}
func StartHistoryMonitor(page *rod.Page, own string, peers []string) (*historyMonitor, error) {
	m := newHistoryMonitor(own, peers)
	ctx, cancel := context.WithCancel(page.GetContext())
	m.cancel = cancel
	m.done = make(chan struct{})
	p := page.Context(ctx)
	if e := (proto.NetworkEnable{}).Call(p); e != nil {
		cancel()
		return nil, e
	}
	pending := map[proto.NetworkRequestID]string{}
	cached := map[proto.NetworkRequestID]bool{}
	wait := p.EachEvent(func(e *proto.NetworkResponseReceived) {
		endpoint := historyEndpoint(e.Response.URL)
		if endpoint != "" && e.Response.Status == 200 && !e.Response.FromDiskCache && !e.Response.FromServiceWorker && !e.Response.FromPrefetchCache && !cached[e.RequestID] {
			pending[e.RequestID] = endpoint
		}
	}, func(e *proto.NetworkRequestServedFromCache) {
		cached[e.RequestID] = true
		delete(pending, e.RequestID)
	}, func(e *proto.NetworkLoadingFinished) {
		delete(cached, e.RequestID)
		endpoint, ok := pending[e.RequestID]
		if !ok {
			return
		}
		delete(pending, e.RequestID)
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
		m.observe(endpoint, raw)
	}, func(e *proto.NetworkLoadingFailed) { delete(pending, e.RequestID); delete(cached, e.RequestID) })
	go func() { defer close(m.done); wait() }()
	return m, nil
}
func (m *historyMonitor) Stop() {
	if m == nil {
		return
	}
	m.stopOnce.Do(func() {
		if m.cancel != nil {
			m.cancel()
		}
		if m.done != nil {
			<-m.done
		}
	})
}
func (m *historyMonitor) observe(endpoint string, raw []byte) {
	var envelope struct {
		Success bool            `json:"success"`
		Code    *int            `json:"code"`
		Data    json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &envelope) != nil || !envelope.Success || envelope.Code == nil || *envelope.Code != 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	switch endpoint {
	case "/api/im/web/v3/chats":
		var data struct {
			Chats []struct {
				Own   string `json:"user_id"`
				Peer  string `json:"chat_user_id"`
				Start *int64 `json:"start_store_id"`
				Max   *int64 `json:"max_store_id"`
			} `json:"chats"`
		}
		if json.Unmarshal(envelope.Data, &data) != nil {
			return
		}
		for _, row := range data.Chats {
			p, ok := m.peers[row.Peer]
			if !ok || row.Own != m.own {
				continue
			}
			if row.Start == nil || row.Max == nil || *row.Start < 0 || *row.Max < *row.Start {
				p.invalid = true
				continue
			}
			if p.rangeKnown && (*row.Start != p.start || *row.Max < p.max) {
				p.invalid = true
				continue
			}
			p.rangeKnown = true
			p.start = *row.Start
			p.max = *row.Max
		}
	case "/api/im/web/messages/history":
		var data struct {
			Result struct {
				Success bool `json:"success"`
				Code    *int `json:"code"`
			} `json:"result"`
			Messages []struct {
				ID        string          `json:"id"`
				Sender    string          `json:"sender_id"`
				Receiver  string          `json:"receiver_id"`
				Store     *int64          `json:"store_id"`
				Content   string          `json:"content"`
				Group     bool            `json:"group_chat"`
				Revoked   bool            `json:"revoked"`
				CreatedAt json.RawMessage `json:"created_at"`
			} `json:"out_message_list"`
		}
		if json.Unmarshal(envelope.Data, &data) != nil || !data.Result.Success || data.Result.Code == nil || *data.Result.Code != 0 {
			return
		}
		for _, row := range data.Messages {
			parts := strings.Split(row.ID, ".")
			if len(parts) != 3 || parts[2] == "" || row.Group {
				continue
			}
			peer := ""
			if parts[0] == m.own {
				peer = parts[1]
			} else if parts[1] == m.own {
				peer = parts[0]
			}
			p, ok := m.peers[peer]
			if !ok {
				continue
			}
			var content struct {
				Type *int   `json:"content_type"`
				Text string `json:"content"`
			}
			if row.Store == nil || *row.Store <= 0 || json.Unmarshal([]byte(row.Content), &content) != nil || content.Type == nil {
				p.invalid = true
				continue
			}
			// The captured response has numeric created_at. Missing, fractional or
			// string values provide no time evidence; the reader falls back to its baseline.
			createdAt, _ := strconv.ParseInt(string(row.CreatedAt), 10, 64)
			msg := historyMessage{ID: row.ID, SenderID: row.Sender, ReceiverID: row.Receiver, StoreID: *row.Store, ContentType: *content.Type, Content: content.Text, Revoked: row.Revoked, CreatedAt: createdAt}
			// System records can have a service sender. Text must bind to the two
			// participants; a conversation-ID prefix alone is not sender evidence.
			if msg.ContentType == 1 && !((row.Sender == m.own && row.Receiver == peer) || (row.Sender == peer && row.Receiver == m.own)) {
				p.invalid = true
				continue
			}
			if prior, ok := p.messages[msg.ID]; ok && prior != msg {
				p.invalid = true
				continue
			}
			if prior, ok := p.stores[msg.StoreID]; ok && prior != msg.ID {
				p.invalid = true
				continue
			}
			p.messages[msg.ID] = msg
			p.stores[msg.StoreID] = msg.ID
		}
	}
}
func (m *historyMonitor) Snapshot(peer string) historySnapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := historySnapshot{Messages: map[string]historyMessage{}}
	p, ok := m.peers[peer]
	if !ok {
		return out
	}
	out.StartStoreID = p.start
	out.MaxStoreID = p.max
	for id, msg := range p.messages {
		out.Messages[id] = msg
	}
	if !p.rangeKnown || p.invalid {
		return out
	}
	// A successful chats response with an explicit own/peer row and the
	// canonical zero/zero range proves a new empty thread. Missing rows and
	// zero-length nonzero ranges cannot prove it. Callers must also bind the UI.
	if p.max == 0 && p.start == 0 {
		out.Complete = len(p.stores) == 0
		return out
	}
	if p.start >= p.max {
		return out
	}
	// No inference from range_blank_end_store_id. Every integer must be present.
	// The count guard also bounds work for huge/malicious advertised ranges.
	if p.max-p.start > int64(len(p.stores)) {
		return out
	}
	for id := p.start + 1; id <= p.max; id++ {
		if _, ok := p.stores[id]; !ok {
			return out
		}
		if id == p.max {
			break
		}
	}
	for id := range p.stores {
		if id > p.max {
			return out
		}
	}
	out.Complete = true
	return out
}
