package main

import (
	"encoding/json"
	"fmt"
	"sync"
	"testing"
)

const historyTestOwn = "687f3220000000001d00a4e4"
const historyTestPeer = "5a5ad21f4eacab4fe4b19852"
const historyTestForeign = "111111111111111111111111"

func historyTestEnvelope(data any) []byte {
	raw, _ := json.Marshal(map[string]any{"success": true, "code": 0, "data": data})
	return raw
}
func historyTestRange(m *historyMonitor, own, peer string, start, max int) {
	m.observe("/api/im/web/v3/chats", historyTestEnvelope(map[string]any{"chats": []any{map[string]any{"user_id": own, "chat_user_id": peer, "start_store_id": start, "max_store_id": max}}}))
}
func historyTestMessages(m *historyMonitor, peer string, ids ...int) {
	rows := []any{}
	for _, id := range ids {
		content, _ := json.Marshal(map[string]any{"content_type": 1, "content": "text"})
		rows = append(rows, map[string]any{"id": fmt.Sprintf("%s.%s.%x", peer, historyTestOwn, id), "sender_id": peer, "receiver_id": historyTestOwn, "store_id": id, "content": string(content), "group_chat": false})
	}
	m.observe("/api/im/web/messages/history", historyTestEnvelope(map[string]any{"result": map[string]any{"success": true, "code": 0}, "out_message_list": rows}))
}
func TestHistoryDelayedGapAndForeignScope(t *testing.T) {
	m := newHistoryMonitor(historyTestOwn, []string{historyTestPeer})
	historyTestMessages(m, historyTestPeer, 1, 3, 4)
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("missing advertised range accepted")
	}
	historyTestRange(m, historyTestForeign, historyTestPeer, 0, 4)
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("foreign account range accepted")
	}
	historyTestRange(m, historyTestOwn, historyTestPeer, 0, 4)
	historyTestMessages(m, historyTestForeign, 2)
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("gap filled by foreign scope")
	}
	historyTestMessages(m, historyTestPeer, 2)
	snap := m.Snapshot(historyTestPeer)
	if !snap.Complete || len(snap.Messages) != 4 || snap.MaxStoreID != 4 {
		t.Fatal("delayed page did not complete")
	}
	delete(snap.Messages, fmt.Sprintf("%s.%s.1", historyTestPeer, historyTestOwn))
	if len(m.Snapshot(historyTestPeer).Messages) != 4 {
		t.Fatal("snapshot aliases internal state")
	}
	historyTestMessages(m, historyTestPeer, 5)
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("stale max accepted")
	}
	historyTestRange(m, historyTestOwn, historyTestPeer, 0, 5)
	if !m.Snapshot(historyTestPeer).Complete {
		t.Fatal("updated range not accepted")
	}
}
func TestHistoryFailsClosedAndConcurrentSnapshots(t *testing.T) {
	m := newHistoryMonitor(historyTestOwn, []string{historyTestPeer})
	m.observe("/api/im/web/v3/chats", historyTestEnvelope(map[string]any{"chats": []any{}}))
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("absent range interpreted as empty")
	}
	historyTestRange(m, historyTestOwn, historyTestPeer, 0, 2)
	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			historyTestMessages(m, historyTestPeer, 1, 2)
			_ = m.Snapshot(historyTestPeer)
		}()
	}
	wg.Wait()
	if !m.Snapshot(historyTestPeer).Complete {
		t.Fatal("concurrent observations lost")
	}
	historyTestRange(m, historyTestOwn, historyTestPeer, 0, 1)
	if m.Snapshot(historyTestPeer).Complete {
		t.Fatal("regressing range accepted")
	}
	m.Stop()
	m.Stop()
}
func TestHistoryEndpointAllowlist(t *testing.T) {
	for _, u := range []string{"http://edith.xiaohongshu.com/api/im/web/v3/chats", "https://evil.test/api/im/web/v3/chats", "https://edith.xiaohongshu.com:444/api/im/web/v3/chats", "https://edith.xiaohongshu.com/api/im/web/v3/chats/", "https://u@edith.xiaohongshu.com/api/im/web/v3/chats"} {
		if historyEndpoint(u) != "" {
			t.Fatal("untrusted endpoint accepted", u)
		}
	}
	if historyEndpoint("https://edith.xiaohongshu.com/api/im/web/messages/history?x=1") == "" {
		t.Fatal("observed endpoint rejected")
	}
}
func TestHistoryErrorResponseAndBlankRangeCannotFillGap(t *testing.T) {
	m := newHistoryMonitor(historyTestOwn, []string{historyTestPeer})
	historyTestRange(m, historyTestOwn, historyTestPeer, 0, 4)
	raw := []byte(`{"success":false,"code":0,"data":{"out_message_list":[]}}`)
	m.observe("/api/im/web/messages/history", raw)
	content := `{"content_type":4,"content":"system"}`
	row := map[string]any{"id": historyTestPeer + "." + historyTestOwn + ".1", "store_id": 1, "sender_id": "service", "receiver_id": historyTestOwn, "content": content, "range_blank_end_store_id": 4}
	m.observe("/api/im/web/messages/history", historyTestEnvelope(map[string]any{"result": map[string]any{"success": true, "code": 0}, "out_message_list": []any{row}}))
	snap := m.Snapshot(historyTestPeer)
	if snap.Complete || len(snap.Messages) != 1 {
		t.Fatal("blank range inferred or service sender dropped")
	}
}

func TestExplicitEmptyRangeRequiresExactConversationAndNoRecords(t *testing.T) {
	own := "111111111111111111111111"
	peer := "222222222222222222222222"
	m := newHistoryMonitor(own, []string{peer})
	if m.Snapshot(peer).Complete {
		t.Fatal("absence is not evidence of empty history")
	}
	m.observe("/api/im/web/v3/chats", historyTestEnvelope(map[string]any{"chats": []any{map[string]any{"user_id": "333333333333333333333333", "chat_user_id": peer, "start_store_id": 0, "max_store_id": 0}}}))
	if m.Snapshot(peer).Complete {
		t.Fatal("wrong account supplied empty history")
	}
	m.observe("/api/im/web/v3/chats", historyTestEnvelope(map[string]any{"chats": []any{map[string]any{"user_id": own, "chat_user_id": peer, "start_store_id": 0, "max_store_id": 0}}}))
	if !m.Snapshot(peer).Complete {
		t.Fatal("explicit empty history rejected")
	}
}

func TestCapturedHistoryCreatedAtRetainsOnlyIntegerNumberEvidence(t *testing.T) {
	for _, value := range []any{int64(1793700000), int64(1793700000123), "1793700000", 1.5, nil} {
		m := newHistoryMonitor(historyTestOwn, []string{historyTestPeer})
		historyTestRange(m, historyTestOwn, historyTestPeer, 0, 1)
		id := fmt.Sprintf("%s.%s.1", historyTestPeer, historyTestOwn)
		content, _ := json.Marshal(map[string]any{"content_type": 1, "content": "fixture"})
		m.observe("/api/im/web/messages/history", historyTestEnvelope(map[string]any{"result": map[string]any{"success": true, "code": 0}, "out_message_list": []any{map[string]any{
			"id": id, "sender_id": historyTestPeer, "receiver_id": historyTestOwn, "store_id": 1, "content": string(content), "group_chat": false, "created_at": value,
		}}}))
		h := m.Snapshot(historyTestPeer)
		if !h.Complete {
			t.Fatal("timestamp fallback lost factual history")
		}
		expected, _ := value.(int64)
		if h.Messages[id].CreatedAt != expected {
			t.Fatal("noninteger timestamp accepted")
		}
	}
}
