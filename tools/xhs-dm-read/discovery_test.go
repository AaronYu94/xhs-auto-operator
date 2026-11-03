package main

import (
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestCapturedDiscoveryShapesRequireBoundIdentityAndDeduplicate(t *testing.T) {
	m := &discoveryMonitor{own: own, peers: map[string]bool{}}
	stranger := "aaaaaaaaaaaaaaaaaaaaaaaa"
	// Sanitized captured v3 chats fields. next_ts/page/total never prove termination.
	m.observe("/api/im/web/v3/chats", []byte(fmt.Sprintf(`{"success":true,"code":0,"data":{"chats":[{"user_id":%q,"chat_user_id":%q,"info":{"show_stranger_hint":true},"max_store_id":2,"start_store_id":0},{"user_id":%q,"chat_user_id":%q},{"user_id":%q,"chat_user_id":%q}],"next_ts":123,"page":1,"total":100}}`, own, peer, own, peer, peer, stranger)))
	if got := m.candidates(); !reflect.DeepEqual(got, []string{peer}) {
		t.Fatal("unbound or duplicate peer admitted", got)
	}
	m.observe("/api/sns/v1/im/web/get_recent_chats", []byte(fmt.Sprintf(`{"success":true,"code":0,"data":{"display_more":true,"user_list":[{"user_id":%q,"is_group_chat":false},{"user_id":%q,"is_group_chat":true},{"user_id":"bad","is_group_chat":false}]}}`, stranger, own)))
	if len(m.candidates()) != 2 {
		t.Fatal("recent stranger missing")
	}
	for _, raw := range []string{`{"success":false,"code":0,"data":{"chats":[]}}`, `{"success":true,"code":0,"data":{"chats":"bad"}}`, `{}`} {
		m.observe("/api/im/web/v3/chats", []byte(raw))
	}
	if len(m.candidates()) != 2 {
		t.Fatal("bad page changed candidates")
	}
	for _, raw := range []string{"http://edith.xiaohongshu.com/api/im/web/v3/chats", "https://other.test/api/im/web/v3/chats", "https://edith.xiaohongshu.com/api/im/web/strangers"} {
		if discoveryEndpoint(raw) != "" {
			t.Fatal("unobserved endpoint accepted")
		}
	}
}

func TestDiscoveryPersistsPaginationAndFairReadAcrossRestart(t *testing.T) {
	c, _ := fixture()
	stranger := "aaaaaaaaaaaaaaaaaaaaaaaa"
	mergeDiscovered(&c, []string{peer, peer, own, "invalid", stranger})
	c.DiscoveryOffset = 2700
	path := filepath.Join(t.TempDir(), "cache")
	targets := c.DiscoveredPeers
	status, _, _, proof := pollBatch(&c, targets, time.Time{}, path, 1, func(string) (string, string, failureScope) { return "ok", "", failurePeer }, time.Now)
	if status != "ok" || len(proof.Checked) != 1 {
		t.Fatal("first batch")
	}
	first := proof.Checked[0]
	restored, e := loadCache(path, c.AccountID, own)
	if e != nil {
		t.Fatal(e)
	}
	if restored.DiscoveryOffset != 2700 || len(restored.DiscoveredPeers) != 2 {
		t.Fatal("discovery progress not durable")
	}
	_, _, _, next := pollBatch(&restored, restored.DiscoveredPeers, time.Time{}, path, 1, func(string) (string, string, failureScope) { return "ok", "", failurePeer }, time.Now)
	if next.Checked[0] == first {
		t.Fatal("unknown peer starved after restart")
	}
	mergeDiscovered(&restored, []string{"bbbbbbbbbbbbbbbbbbbbbbbb"})
	if len(restored.DiscoveredPeers) != 3 {
		t.Fatal("later page missing")
	}
}

func TestFirstCompleteHistoryBaselineSurvivesRestartAndNewStoreArrivals(t *testing.T) {
	c, s := fixture()
	now := time.Now().UTC()
	seen := map[string]domMessage{"old": {ID: "old", Content: "old contact", Direction: "incoming"}}
	h := historySnapshot{Complete: true, MaxStoreID: 1, Messages: map[string]historyMessage{"old": {ID: "old", SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: "old contact"}}}
	if ok, e := promoteHistory(&c, s, seen, h, peer, now); !ok || e != nil {
		t.Fatal(ok, e)
	}
	if !c.Messages[0].HistoryBaseline || c.Baselines[peer] != 1 {
		t.Fatal("first discovery treated historical message as current")
	}
	path := filepath.Join(t.TempDir(), "cache")
	if e := saveCache(path, c); e != nil {
		t.Fatal(e)
	}
	c, e := loadCache(path, c.AccountID, own)
	if e != nil {
		t.Fatal(e)
	}
	seen["new"] = domMessage{ID: "new", Content: "new question", Direction: "incoming"}
	h.Messages["new"] = historyMessage{ID: "new", SenderID: peer, ReceiverID: own, StoreID: 2, ContentType: 1, Content: "new question"}
	h.MaxStoreID = 2
	if ok, e := promoteHistory(&c, s, seen, h, peer, now.Add(time.Minute)); !ok || e != nil {
		t.Fatal(ok, e)
	}
	if len(c.Messages) != 2 || !c.Messages[0].HistoryBaseline || c.Messages[1].HistoryBaseline || c.Baselines[peer] != 1 || c.Messages[1].HistoryAfter != now.Format("2006-01-02T15:04:05.000Z") {
		t.Fatal("baseline moved or new message excluded")
	}
	if ok, e := promoteHistory(&c, s, seen, h, peer, now.Add(2*time.Minute)); !ok || e != nil || len(c.Messages) != 2 {
		t.Fatal("replay not idempotent")
	}
}

func TestCapturedCreatedAtIsUsedOnlyForUnambiguousPastEpoch(t *testing.T) {
	now := time.Date(2026, 11, 3, 12, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		value int64
		valid bool
	}{
		{now.Add(-time.Minute).Unix(), true}, {now.Add(-time.Hour).UnixMilli(), true},
		{time.Date(2010, 1, 1, 0, 0, 0, 0, time.UTC).Unix(), false}, {now.Add(time.Second).Unix(), false},
		{now.Add(time.Second).UnixMilli(), false}, {now.UnixMicro(), false}, {0, false}, {-1, false},
	} {
		c, s := fixture()
		seen := map[string]domMessage{"m": {ID: "m", Content: "fixture", Direction: "incoming"}}
		h := historySnapshot{Complete: true, MaxStoreID: 1, Messages: map[string]historyMessage{"m": {ID: "m", SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: "fixture", CreatedAt: tc.value}}}
		if ok, e := promoteHistory(&c, s, seen, h, peer, now); !ok || e != nil {
			t.Fatal(ok, e)
		}
		got := c.Messages[0]
		if (got.TimestampSource == "platform") != tc.valid || got.HistoryBaseline == tc.valid {
			t.Fatalf("created_at=%d provenance=%s baseline=%v", tc.value, got.TimestampSource, got.HistoryBaseline)
		}
		// First discovery of ancient platform history still replays against observation watermark.
		if len(replay(c, now.Add(-time.Second), []string{peer})) != 1 {
			t.Fatal("platform time dropped newly discovered history")
		}
	}
}
