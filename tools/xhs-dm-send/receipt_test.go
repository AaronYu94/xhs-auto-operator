package main

import "testing"

func TestNewReceiptNeedsNewOutgoingMessageAndBoundIdentities(t *testing.T) {
	before := receiptSnapshot{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "old", Text: "test", Outgoing: true}}}
	after := receiptSnapshot{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "old", Text: "test", Outgoing: true}, {ID: "new", Text: "test", Outgoing: true}}}
	if id, ok := newReceipt(before, after, "own", "peer", "test"); !ok || id != "new" {
		t.Fatal(id, ok)
	}
	for _, snapshot := range []receiptSnapshot{
		before,
		{Sender: "other", Peer: "peer", Messages: after.Messages},
		{Sender: "own", Peer: "wrong", Messages: after.Messages},
		{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "new", Text: "test", Outgoing: false}}},
		{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "new", Text: "other", Outgoing: true}}},
		{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "new", Text: "test", Outgoing: true}, {ID: "new2", Text: "test", Outgoing: true}}},
	} {
		if _, ok := newReceipt(before, snapshot, "own", "peer", "test"); ok {
			t.Fatalf("accepted ambiguous receipt: %#v", snapshot)
		}
	}
}

func TestFreshHistoryMustContainExactReceipt(t *testing.T) {
	snapshot := receiptSnapshot{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "server-id", Text: "test", Outgoing: true}}}
	if !persistedReceipt(snapshot, "server-id", "own", "peer", "test") {
		t.Fatal("exact persisted receipt rejected")
	}
	if persistedReceipt(snapshot, "made-up", "own", "peer", "test") || persistedReceipt(snapshot, "server-id", "other", "peer", "test") || persistedReceipt(snapshot, "server-id", "own", "other", "test") || persistedReceipt(snapshot, "server-id", "own", "peer", "changed") {
		t.Fatal("unbound receipt accepted")
	}
	snapshot.Messages = append(snapshot.Messages, snapshot.Messages[0])
	if persistedReceipt(snapshot, "server-id", "own", "peer", "test") {
		t.Fatal("duplicate receipt accepted")
	}
}

func TestDelayedOldDOMRowCannotBecomeNewReceipt(t *testing.T) {
	before := receiptSnapshot{Sender: "own", Peer: "peer"}
	before = mergeServerBaseline(before, historySnapshot{Complete: true, Messages: map[string]historyMessage{"delayed-old": {ID: "delayed-old"}}})
	after := receiptSnapshot{Sender: "own", Peer: "peer", Messages: []receiptMessage{{ID: "delayed-old", Text: "test", Outgoing: true}}}
	if _, ok := newReceipt(before, after, "own", "peer", "test"); ok {
		t.Fatal("delayed historical message accepted as new send")
	}
	after.Messages = append(after.Messages, receiptMessage{ID: "actual-new", Text: "test", Outgoing: true})
	if id, ok := newReceipt(before, after, "own", "peer", "test"); !ok || id != "actual-new" {
		t.Fatal(id, ok)
	}
}
