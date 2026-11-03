package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

const own = "687f3220000000001d00a4e4"
const peer = "5a5ad21f4eacab4fe4b19852"

func fixture() (cache, snapshot) {
	return cache{Version: 3, AccountID: "acc_test", SenderUID: own, Messages: []message{}}, snapshot{Own: []string{own}, Peer: peer, Nickname: "peer", Header: "peer", Messages: []domMessage{{"m1", "hello", "incoming"}, {"m2", "sent", "outgoing"}}}
}
func TestObservationReplayAndIsolation(t *testing.T) {
	c, s := fixture()
	now := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)
	added, err := ingest(&c, s, peer, now)
	if err != nil || !added || len(c.Messages) != 1 {
		t.Fatalf("ingest: %v %v %+v", added, err, c)
	}
	if c.Messages[0].TimestampSource != "observed" {
		t.Fatal("observation provenance missing")
	}
	added, err = ingest(&c, s, peer, now.Add(time.Hour))
	if err != nil || added || c.Messages[0].SentAt != now.Format("2006-01-02T15:04:05.000Z") {
		t.Fatal("first observation was not preserved")
	}
	if len(replay(c, now, []string{peer})) != 1 || len(replay(c, now.Add(time.Nanosecond), []string{peer})) != 0 || len(replay(c, now, []string{own})) != 0 {
		t.Fatal("watermark/peer isolation failed")
	}
}
func TestRejectIdentityDirectionAndMutation(t *testing.T) {
	cases := []struct {
		name   string
		modify func(*snapshot)
	}{
		{"own", func(s *snapshot) { s.Own = []string{peer} }},
		{"missing own", func(s *snapshot) { s.Own = nil }},
		{"peer", func(s *snapshot) { s.Peer = own }},
		{"header", func(s *snapshot) { s.Header = "other" }},
		{"direction", func(s *snapshot) { s.Messages[1].Direction = "unknown" }},
		{"id", func(s *snapshot) { s.Messages[0].ID = "" }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c, s := fixture()
			tc.modify(&s)
			if _, e := ingest(&c, s, peer, time.Now()); e == nil || len(c.Messages) > 0 {
				t.Fatal("accepted ambiguous observation")
			}
		})
	}
	c, s := fixture()
	_, _ = ingest(&c, s, peer, time.Now())
	s.Messages[0].Content = "changed"
	if _, e := ingest(&c, s, peer, time.Now()); e == nil {
		t.Fatal("accepted changed message")
	}
}
func TestCacheDurablePrivateAndBound(t *testing.T) {
	p := filepath.Join(t.TempDir(), ".dm-inbox-observed.json")
	c, s := fixture()
	_, _ = ingest(&c, s, peer, time.Now().UTC())
	if e := saveCache(p, c); e != nil {
		t.Fatal(e)
	}
	st, e := os.Stat(p)
	if e != nil || st.Mode().Perm() != 0600 {
		t.Fatal("cache permissions")
	}
	got, e := loadCache(p, "acc_test", own)
	if e != nil || len(got.Messages) != 1 || got.Messages[0] != c.Messages[0] {
		t.Fatal("cache roundtrip", e)
	}
	if _, e = loadCache(p, "other", own); e == nil {
		t.Fatal("cross-account cache accepted")
	}
	if _, e = loadCache(p, "acc_test", peer); e == nil {
		t.Fatal("cross-session cache accepted")
	}
	if e = os.WriteFile(p, []byte("{"), 0600); e != nil {
		t.Fatal(e)
	}
	if _, e = loadCache(p, "acc_test", own); e == nil {
		t.Fatal("corrupt cache accepted")
	}
}

func TestRotationBoundsAndRestart(t *testing.T) {
	peers := []string{}
	for i := 0; i < 23; i++ {
		peers = append(peers, fmt.Sprintf("%024x", i+1))
	}
	c := cache{Version: 3, AccountID: "acc_test", SenderUID: own, Messages: []message{}}
	path := filepath.Join(t.TempDir(), "cache.json")
	seen := map[string]bool{}
	for call := 0; call < 23; call++ {
		batch := selectBatch(peers, c.NextPeer, 1)
		if len(batch) != 1 {
			t.Fatal("batch unbounded")
		}
		for _, p := range batch {
			seen[p] = true
			advancePeer(&c, peers, p)
			if err := saveCache(path, c); err != nil {
				t.Fatal(err)
			}
		}
		var err error
		c, err = loadCache(path, "acc_test", own)
		if err != nil {
			t.Fatal(err)
		}
	}
	if len(seen) != 23 {
		t.Fatalf("starved peers: %d", len(seen))
	}
	// A failure advances just that peer, making the next call resume after it.
	failed := selectBatch(peers, c.NextPeer, 5)[0]
	advancePeer(&c, peers, failed)
	if selectBatch(peers, c.NextPeer, 5)[0] == failed {
		t.Fatal("failed peer blocks rotation")
	}
}
func TestRotationMembershipChanges(t *testing.T) {
	got := selectBatch([]string{"c", "a", "c", "e"}, "b", 5)
	if !reflect.DeepEqual(got, []string{"c", "e", "a"}) {
		t.Fatal(got)
	}
	if got = selectBatch([]string{"a", "c"}, "z", 5); !reflect.DeepEqual(got, []string{"a", "c"}) {
		t.Fatal(got)
	}
	if got = selectBatch(nil, "a", 5); len(got) != 0 {
		t.Fatal(got)
	}
}
func TestOldCacheAndReplayBeyondBatch(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cache.json")
	if err := os.WriteFile(path, []byte(`{"version":1,"account_id":"acc_test","sender_user_id":"`+own+`","messages":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	c, err := loadCache(path, "acc_test", own)
	if err != nil || c.NextPeer != "" {
		t.Fatal("legacy v1 failed", err)
	}
	_, s := fixture()
	now := time.Now().UTC()
	_, err = ingest(&c, s, peer, now)
	if err != nil {
		t.Fatal(err)
	}
	c.NextPeer = own
	if got := replay(c, time.Time{}, []string{own, peer}); len(got) != 1 {
		t.Fatal("cached peer outside selected batch dropped")
	}
}

func TestHistoryRequiresDOMTextCoverage(t *testing.T) {
	h := historySnapshot{Complete: true, MaxStoreID: 1, Messages: map[string]historyMessage{"m": {ID: "m", SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: "reply"}}}
	seen := map[string]domMessage{}
	if historyDOMComplete(h, seen, peer, own) {
		t.Fatal("network-only message accepted")
	}
	seen["m"] = domMessage{"m", "reply", "unknown"}
	if historyDOMComplete(h, seen, peer, own) {
		t.Fatal("unknown direction accepted")
	}
	seen["m"] = domMessage{"m", "other", "incoming"}
	if historyDOMComplete(h, seen, peer, own) {
		t.Fatal("text mismatch accepted")
	}
	seen["m"] = domMessage{"m", "reply", "incoming"}
	if !historyDOMComplete(h, seen, peer, own) {
		t.Fatal("complete verified DOM rejected")
	}
	h.Complete = false
	if historyDOMComplete(h, seen, peer, own) {
		t.Fatal("incomplete range accepted")
	}
}

func TestSinglePeerPollFailureDoesNotStarveHealthyReplay(t *testing.T) {
	c, s := fixture()
	failed := "111111111111111111111111"
	targets := []string{peer, failed}
	path := filepath.Join(t.TempDir(), "cache.json")
	now := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)
	calls := []string{}
	scan := func(p string) (string, string, failureScope) {
		calls = append(calls, p)
		if p == failed {
			return "unavailable", "permanent missing history", failurePeer
		}
		if _, err := ingest(&c, s, peer, now); err != nil {
			t.Fatal(err)
		}
		return "ok", "", ""
	}
	status, _, messages, _ := pollScoped(&c, targets, time.Time{}, path, scan)
	if status != "unavailable" || messages != nil || len(calls) != 1 || calls[0] != failed {
		t.Fatal("failed call returned success or scanned healthy peer")
	}
	var err error
	c, err = loadCache(path, "acc_test", own)
	if err != nil {
		t.Fatal(err)
	}
	status, _, messages, _ = pollScoped(&c, targets, time.Time{}, path, scan)
	if status != "ok" || len(messages) != 1 || messages[0].From != peer || len(calls) != 2 || calls[1] != peer {
		t.Fatal("healthy next call was starved")
	}
	status, _, _, _ = pollScoped(&c, targets, time.Time{}, path, scan)
	if status != "unavailable" {
		t.Fatal("permanent failure unexpectedly succeeded")
	}
	status, _, messages, _ = pollScoped(&c, targets, time.Time{}, path, scan)
	if status != "ok" || len(messages) != 1 {
		t.Fatal("healthy replay starved on subsequent rotation")
	}
}

func TestUnverifiedHistoryNeverEntersReplayAndPromotionUsesCurrentTime(t *testing.T) {
	c, s := fixture()
	s.Messages = []domMessage{{"m", "reply", "incoming"}}
	seen := map[string]domMessage{"m": s.Messages[0]}
	h := historySnapshot{MaxStoreID: 1, Messages: map[string]historyMessage{"m": {ID: "m", SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: "reply"}}}
	earlier := time.Date(2026, 11, 2, 10, 0, 0, 0, time.UTC)
	promoted, err := promoteHistory(&c, s, seen, h, peer, earlier)
	if err != nil || promoted || len(replay(c, time.Time{}, []string{peer})) != 0 {
		t.Fatal("incomplete history entered replay")
	}
	checkpoint := earlier.Add(time.Minute)
	verifiedAt := checkpoint.Add(time.Minute)
	h.Complete = true
	promoted, err = promoteHistory(&c, s, seen, h, peer, verifiedAt)
	if err != nil || !promoted {
		t.Fatal("verified history not promoted", err)
	}
	got := replay(c, checkpoint, []string{peer})
	if len(got) != 1 || got[0].SentAt != verifiedAt.Format("2006-01-02T15:04:05.000Z") {
		t.Fatal("promotion fell behind checkpoint")
	}
}
func TestLegacyUnverifiedCacheRequiresFreshProof(t *testing.T) {
	c, s := fixture()
	_, _ = ingest(&c, s, peer, time.Now().UTC())
	c.Version = 1
	c.NextPeer = peer
	path := filepath.Join(t.TempDir(), "cache.json")
	if err := saveCache(path, c); err != nil {
		t.Fatal(err)
	}
	got, err := loadCache(path, "acc_test", own)
	if err != nil || got.Version != 3 || got.NextPeer != peer || len(got.Messages) != 0 {
		t.Fatal("unverified v1 data survived upgrade", err)
	}
}

func TestVerifiedStoreOrderOverridesLexicalIDs(t *testing.T) {
	c, s := fixture()
	seen := map[string]domMessage{"z-old": {"z-old", "old", "incoming"}, "a-new": {"a-new", "new", "incoming"}}
	h := historySnapshot{Complete: true, StartStoreID: 0, MaxStoreID: 2, Messages: map[string]historyMessage{
		"z-old": {ID: "z-old", SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: "old"},
		"a-new": {ID: "a-new", SenderID: peer, ReceiverID: own, StoreID: 2, ContentType: 1, Content: "new"},
	}}
	if ok, e := promoteHistory(&c, s, seen, h, peer, time.Now().UTC()); !ok || e != nil {
		t.Fatal(ok, e)
	}
	got := replay(c, time.Time{}, []string{peer})
	if got[0].ID != "z-old" || got[1].ID != "a-new" {
		t.Fatal("verified chronology lost", got)
	}
}

func TestUnknownAccountFailureDoesNotBecomePeerCoverage(t *testing.T) {
	for _, status := range []string{"unavailable", "requires_auth"} {
		if got := coverageForPoll(status, failureAccount, []string{peer, own}, []string{peer}, time.Now().UTC()); got != nil {
			t.Fatalf("account failure narrowed to peer: %+v", got)
		}
	}
	got := coverageForPoll("unavailable", failurePeer, []string{peer, own}, []string{peer}, time.Now().UTC())
	if got == nil || len(got.Checked) != 0 || len(got.Failed) != 1 || got.Failed[0] != peer {
		t.Fatal("verified peer failure lost scope", got)
	}
}

func TestReaderFailureScopeRequiresFreshAccountAndPeerProof(t *testing.T) {
	c, s := fixture()
	for _, tc := range []struct {
		name string
		read func() (snapshot, error)
		want failureScope
	}{
		{"complete identity but missing history", func() (snapshot, error) { return s, nil }, failurePeer},
		{"DOM transport failed", func() (snapshot, error) { return s, errors.New("disconnected") }, failureAccount},
		{"login expired", func() (snapshot, error) { v := s; v.Login = true; return v, nil }, failureAccount},
		{"own identity changed", func() (snapshot, error) { v := s; v.Own = []string{peer}; return v, nil }, failureAccount},
		{"thread identity unknown", func() (snapshot, error) { v := s; v.Peer = ""; return v, nil }, failureAccount},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := historyFailureScope(&c, peer, tc.read); got != tc.want {
				t.Fatal(got)
			}
		})
	}
	status, _, scope := scanPeer(context.Background(), nil, &c, peer)
	if status != "unavailable" || scope != failureAccount {
		t.Fatal("browser panic narrowed to peer", status, scope)
	}
	for _, scanStatus := range []string{"ok", "unavailable"} {
		status, _, _, scope := pollScoped(&c, []string{peer}, time.Time{}, filepath.Join(t.TempDir(), "missing-dir", "cache"), func(string) (string, string, failureScope) { return scanStatus, "test", failurePeer })
		if status != "unavailable" || scope != failureAccount {
			t.Fatal("cache write failure narrowed to peer", status, scope)
		}
	}
}

func TestReaderSurfacePreventsHistoryPublication(t *testing.T) {
	for _, surface := range []string{"Challenge", "Error", "Login"} {
		t.Run(surface, func(t *testing.T) {
			state, s := fixture()
			prior := s
			prior.Messages = []domMessage{{"prior", "previously observed", "incoming"}}
			if _, err := ingest(&state, prior, peer, time.Now()); err != nil {
				t.Fatal(err)
			}
			before := append([]message(nil), state.Messages...)
			if err := json.Unmarshal([]byte(fmt.Sprintf(`{"%s":true,"ChatReady":true}`, surface)), &s); err != nil {
				t.Fatal(err)
			}
			dom := s.Messages[0]
			seen := map[string]domMessage{dom.ID: dom}
			history := historySnapshot{Complete: true, MaxStoreID: 1, Messages: map[string]historyMessage{
				dom.ID: {ID: dom.ID, SenderID: peer, ReceiverID: own, StoreID: 1, ContentType: 1, Content: dom.Content},
			}}
			scope := historyFailureScope(&state, peer, func() (snapshot, error) { return s, nil })
			if scope != failureAccount {
				t.Errorf("blocked snapshot localized to %s", scope)
			}
			path := filepath.Join(t.TempDir(), "cache.json")
			status, _, messages, coverage := pollBatch(&state, []string{peer}, time.Time{}, path, 1, func(string) (string, string, failureScope) {
				if promoted, _ := promoteHistory(&state, s, seen, history, peer, time.Now()); promoted {
					return "ok", "", ""
				}
				return "unavailable", "blocked inbox", scope
			}, time.Now)
			if status != "unavailable" || messages != nil || coverage != nil {
				t.Errorf("blocked snapshot returned freshness: status=%s, coverage=%+v", status, coverage)
			}
			saved, err := loadCache(path, state.AccountID, own)
			if err != nil || !reflect.DeepEqual(saved.Messages, before) || !reflect.DeepEqual(state.Messages, before) {
				t.Fatalf("blocked snapshot changed cached observations: saved=%+v, err=%v", saved.Messages, err)
			}
		})
	}
}

func TestReaderSessionFailureRequiresPositiveLogoutEvidence(t *testing.T) {
	for _, tc := range []struct {
		name     string
		snapshot snapshot
		want     string
	}{
		{"healthy", snapshot{ChatReady: true, Own: []string{own}}, ""},
		{"confirmed logout", snapshot{ChatReady: true, Login: true}, "requires_auth"},
		{"unconfirmed logout", snapshot{Login: true}, "unavailable"},
		{"retained identity", snapshot{ChatReady: true, Login: true, Own: []string{own}}, "unavailable"},
		{"challenge with login", snapshot{ChatReady: true, Login: true, Challenge: true}, "unavailable"},
		{"error with login", snapshot{ChatReady: true, Login: true, Error: true}, "unavailable"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got, reason := tc.snapshot.sessionFailure(); got != tc.want {
				t.Fatalf("status = %q (%s), want %q", got, reason, tc.want)
			}
		})
	}
}

func TestBoundedBatchSeparatesFailedCheckedAndUnattemptedPeers(t *testing.T) {
	state, _ := fixture()
	targets := []string{"111111111111111111111111", "222222222222222222222222", "333333333333333333333333", "444444444444444444444444"}
	path := filepath.Join(t.TempDir(), "cache.json")
	at := time.Date(2026, 11, 3, 3, 0, 0, 0, time.UTC)
	calls := 0
	scan := func(uid string) (string, string, failureScope) {
		calls++
		at = at.Add(time.Second)
		if uid == targets[0] {
			return "unavailable", "peer history unavailable", failurePeer
		}
		return "ok", "", ""
	}
	status, _, _, proof := pollBatch(&state, targets, time.Time{}, path, 3, scan, func() time.Time { return at })
	if status != "ok" || calls != 3 || state.NextPeer != targets[3] || proof.Discovery != "known_peers_only" ||
		!reflect.DeepEqual(proof.Failed, targets[:1]) || !reflect.DeepEqual(proof.Checked, targets[1:3]) ||
		proof.PeerCheckedAt[targets[1]] != "2026-11-03T03:00:02.000Z" || proof.PeerCheckedAt[targets[3]] != "" {
		t.Fatal("mixed batch overstated coverage or did not advance fairly", proof)
	}
	status, _, _, proof = pollBatch(&state, targets, time.Time{}, path, 3, func(uid string) (string, string, failureScope) {
		if uid == targets[3] {
			return "ok", "", ""
		}
		return "unavailable", "lost sender identity", failureAccount
	}, func() time.Time { return at })
	if status != "unavailable" || proof != nil {
		t.Fatal("account failure leaked stale coverage")
	}
}

func TestVerifiedEmptyHistoryStillRequiresBoundIdleConversation(t *testing.T) {
	c, s := fixture()
	h := historySnapshot{Complete: true, Messages: map[string]historyMessage{}}
	s.Messages = nil
	if ok, _ := promoteHistory(&c, s, nil, h, peer, time.Now()); ok {
		t.Fatal("unrendered empty conversation promoted")
	}
	s.Top = true
	if ok, err := promoteHistory(&c, s, nil, h, peer, time.Now()); err != nil || !ok {
		t.Fatal("verified empty conversation held", err)
	}
	s.Header = "another peer"
	if ok, _ := promoteHistory(&c, s, nil, h, peer, time.Now()); ok {
		t.Fatal("mismatched peer accepted")
	}
}
