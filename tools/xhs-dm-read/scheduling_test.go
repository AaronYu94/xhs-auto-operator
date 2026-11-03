package main

import (
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestPriorityLanesKeepActiveAndRecentPromptWithoutStarvingKnownHistoricalBacklog(t *testing.T) {
	c, _ := fixture()
	historical := []string{}
	stamps := map[string]discoveryStamp{}
	at := time.Now().UTC()
	for i := 1; i <= 100; i++ {
		p := fmt.Sprintf("%024x", i)
		historical = append(historical, p)
		stamps[p] = discoveryStamp{Signature: "1:old", Rank: at.Add(-24 * time.Hour).UnixMilli()}
	}
	active := "bbbbbbbbbbbbbbbbbbbbbbbb"
	recent := "cccccccccccccccccccccccc"
	all := append(append([]string{}, historical...), active, recent)
	stamps[recent] = discoveryStamp{Signature: "2:new", Rank: at.Add(-time.Minute).UnixMilli()}
	mergeDiscoveryEvidence(&c, all, stamps)
	path := filepath.Join(t.TempDir(), "cache")
	checked := []string{}
	scan := func(peer string) (string, string, failureScope) {
		checked = append(checked, peer)
		return "ok", "", failurePeer
	}
	status, _, _, proof := pollBatch(&c, all, time.Time{}, path, 3, scan, time.Now, []string{active})
	if status != "ok" || !reflect.DeepEqual(proof.Checked, []string{active, recent, historical[0]}) {
		t.Fatal("active/recent first-page work waited behind old rows", proof)
	}
	// Every historical thread now exists in CRM, so all are known seeds. They must
	// still not enter the independently supplied active bucket.
	c, e := loadCache(path, c.AccountID, own)
	if e != nil {
		t.Fatal(e)
	}
	mergeDiscoveryEvidence(&c, all, stamps)
	if _, ok := c.PendingRecent[recent]; ok {
		t.Fatal("unchanged row requeued as recent")
	}
	for i := 0; i < 6; i++ {
		checked = nil
		_, _, _, p := pollBatch(&c, all, time.Time{}, path, 3, scan, time.Now, []string{active})
		if len(checked) != 3 || checked[0] != active {
			t.Fatal("active was starved", p)
		}
		if checked[2] != historical[2*i+2] {
			t.Fatal("fair backlog cursor did not progress", checked)
		}
		c, e = loadCache(path, c.AccountID, own)
		if e != nil {
			t.Fatal(e)
		}
	}
	changed := "dddddddddddddddddddddddd"
	all = append(all, changed)
	stamps[changed] = discoveryStamp{Signature: "3:arrived", Rank: 0}
	mergeDiscoveryEvidence(&c, []string{changed}, stamps)
	picks := selectScheduledBatch(&c, all, []string{active}, 3)
	if len(picks) != 3 || picks[1].peer != changed {
		t.Fatal("new arrival waited for backlog")
	}
}
func TestFailedPriorityAttemptAdvancesAndEmptyLanesRedistributeBoundedCapacity(t *testing.T) {
	c, _ := fixture()
	targets := []string{peer, "aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"}
	mergeDiscovered(&c, targets)
	path := filepath.Join(t.TempDir(), "cache")
	calls := 0
	_, _, _, proof := pollBatch(&c, targets, time.Time{}, path, 3, func(string) (string, string, failureScope) {
		calls++
		return "unavailable", "peer fixture", failurePeer
	}, time.Now, []string{peer})
	if calls != 3 || len(proof.Failed) != 3 || len(c.PendingRecent) != 0 {
		t.Fatal("failed priority retained hot-loop or lost advancement")
	}
	for _, limit := range []int{0, 1, 2, 3, 10} {
		picks := selectScheduledBatch(&c, targets, nil, limit)
		expected := limit
		if expected > len(targets) {
			expected = len(targets)
		}
		if len(picks) != expected {
			t.Fatal("empty lane did not redistribute", limit, picks)
		}
		seen := map[string]bool{}
		for _, p := range picks {
			if seen[p.peer] {
				t.Fatal("duplicate attempt")
			}
			seen[p.peer] = true
		}
	}
	if len(selectScheduledBatch(&c, nil, nil, 3)) != 0 {
		t.Fatal("empty scope")
	}
}
func TestFullDiscoveryCacheAdmitsNewRecentAndUnknownTimeCandidates(t *testing.T) {
	c, _ := fixture()
	all := []string{}
	stamps := map[string]discoveryStamp{}
	for i := 1; i <= maxDiscoveredPeers; i++ {
		p := fmt.Sprintf("%024x", i)
		all = append(all, p)
		stamps[p] = discoveryStamp{Signature: "old", Rank: 100}
	}
	mergeDiscoveryEvidence(&c, all, stamps)
	newest := "eeeeeeeeeeeeeeeeeeeeeeee"
	mergeDiscoveryEvidence(&c, []string{newest}, map[string]discoveryStamp{newest: {Signature: "new", Rank: 200}})
	if len(c.DiscoveredPeers) != maxDiscoveredPeers || c.PendingRecent[newest].Rank != 200 {
		t.Fatal("full cache rejected new recent")
	}
	unknown := "ffffffffffffffffffffffff"
	mergeDiscoveryEvidence(&c, []string{unknown}, nil)
	if len(c.DiscoveredPeers) != maxDiscoveredPeers {
		t.Fatal("cache bound")
	}
	if _, ok := c.PendingRecent[unknown]; !ok {
		t.Fatal("full cache permanently rejected unknown-time candidate")
	}
}

func TestObservedChatMessageChangeQueuesOnceAndIgnoresUpdateOnlyChanges(t *testing.T) {
	c, _ := fixture()
	m := &discoveryMonitor{own: own, peers: map[string]bool{}}
	last := time.Now().UTC().Add(-time.Minute).UnixMilli()
	observe := func(store, update int) {
		m.observe("/api/im/web/v3/chats", []byte(fmt.Sprintf(`{"success":true,"code":0,"data":{"chats":[{"user_id":%q,"chat_user_id":%q,"max_store_id":%d,"last_msg_time":%d,"update_time":%d}]}}`, own, peer, store, last, update)))
	}
	observe(1, 1)
	mergeDiscoveryEvidence(&c, m.candidates(), m.stamps)
	if len(c.PendingRecent) != 1 || c.PendingRecent[peer].Rank != last {
		t.Fatal("observed recency missing")
	}
	delete(c.PendingRecent, peer)
	observe(1, 2)
	mergeDiscoveryEvidence(&c, m.candidates(), m.stamps)
	if len(c.PendingRecent) != 0 {
		t.Fatal("mark-read/status update created priority loop")
	}
	observe(2, 3)
	mergeDiscoveryEvidence(&c, m.candidates(), m.stamps)
	if len(c.PendingRecent) != 1 {
		t.Fatal("new StoreID did not receive priority")
	}
}
