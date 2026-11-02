package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

const own = "687f3220000000001d00a4e4"
const peer = "5a5ad21f4eacab4fe4b19852"

func fixture() (cache, snapshot) {
	return cache{1, "acc_test", own, []message{}}, snapshot{Own: []string{own}, Peer: peer, Nickname: "peer", Header: "peer", Messages: []domMessage{{"m1", "hello", "incoming"}, {"m2", "sent", "outgoing"}}}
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
