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

func TestWindowedSeedsPreserveActualActiveRecentAndBothBacklogsAfterRestart(t *testing.T) {
	c, _ := fixture()
	path := filepath.Join(t.TempDir(), "cache")
	active := "aaaaaaaaaaaaaaaaaaaaaaaa"
	for i := 0; i < maxDiscoveredPeers; i++ {
		c.DiscoveredPeers = append(c.DiscoveredPeers, fmt.Sprintf("%024x", i+1))
	}
	for i := 0; i < 6; i++ {
		known := fmt.Sprintf("%024x", maxDiscoveredPeers+1+i/2)
		recent := fmt.Sprintf("%024x", maxDiscoveredPeers-i)
		c.PendingRecent = map[string]discoveryStamp{recent: {Generation: 1}}
		window := &seedWindow{floors: seedFloors{active: "", known: ""}, backlog: []string{known}}
		targets := append(append([]string{}, c.DiscoveredPeers...), active, known)
		expectedBacklog := known
		if i%2 == 1 {
			expectedBacklog = fmt.Sprintf("%024x", 1+i/2)
		}
		attempted := []string{}
		status, _, _, coverage := pollReaderBatch(&c, targets, time.Time{}, path, 3, func(peer string) (string, string, failureScope) {
			attempted = append(attempted, peer)
			if peer == known {
				return "unavailable", "fixture peer failure", failurePeer
			}
			return "ok", "", failurePeer
		}, time.Now, []string{active}, window)
		if status != "ok" || !reflect.DeepEqual(attempted, []string{active, recent, expectedBacklog}) {
			t.Fatalf("window starved active/recent/one of the backlogs: %v", attempted)
		}
		if i%2 == 0 && !reflect.DeepEqual(coverage.Failed, []string{known}) {
			t.Fatal("peer failure was not retained as a failed attempt")
		}
		var err error
		c, err = loadCache(path, c.AccountID, own)
		if err != nil {
			t.Fatal(err)
		}
	}
}

func TestWindowedSeedReplaysOldObservationWhenIndependentlyRediscoveredOutsideWindow(t *testing.T) {
	c, _ := fixture()
	path := filepath.Join(t.TempDir(), "cache")
	at := time.Date(2026, 11, 3, 0, 0, 0, 0, time.UTC)
	old := at.Format(time.RFC3339)
	c.Messages = []message{{AccountID: c.AccountID, ID: "old", From: peer, Content: "fixture", SentAt: old,
		ObservedAt: old, TimestampSource: "observed", HistoryBaseline: true, Sequence: "1"}}
	scan := func(string) (string, string, failureScope) { return "ok", "", failurePeer }
	since := at.Add(time.Hour)
	firstWindow := &seedWindow{floors: seedFloors{peer: ""}, backlog: []string{peer}}
	_, _, msgs, _ := pollReaderBatch(&c, []string{peer}, since, path, 3, scan, time.Now, nil, firstWindow)
	if len(msgs) != 1 || msgs[0].ID != "old" {
		t.Fatal("advancing global watermark erased replay in current seed")
	}
	c, err := loadCache(path, c.AccountID, own)
	if err != nil {
		t.Fatal(err)
	}
	other := "aaaaaaaaaaaaaaaaaaaaaaaa"
	otherWindow := &seedWindow{floors: seedFloors{other: ""}, backlog: []string{other}}
	_, _, msgs, _ = pollReaderBatch(&c, []string{other}, since, path, 3, scan, time.Now, nil, otherWindow)
	if len(msgs) != 0 {
		t.Fatal("cached seed escaped current request scope")
	}
	c.DiscoveredPeers = []string{peer}
	_, _, msgs, coverage := pollReaderBatch(&c, []string{peer, other}, since, path, 3, scan, time.Now, nil, otherWindow)
	if len(msgs) != 1 || msgs[0].ID != "old" || len(coverage.Checked) != 2 {
		t.Fatal("freshly checked discovered peer omitted pending replay")
	}
}
