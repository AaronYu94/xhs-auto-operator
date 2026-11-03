package main

import (
	"encoding/json"
	"errors"
	"github.com/go-rod/rod"
	"github.com/xpzouying/xiaohongshu-mcp/browser"
	"time"
)

type receiptMessage struct {
	ID       string `json:"id"`
	Text     string `json:"text"`
	Outgoing bool   `json:"outgoing"`
}
type receiptSnapshot struct {
	Sender   string           `json:"sender"`
	Peer     string           `json:"peer"`
	Messages []receiptMessage `json:"messages"`
}

// Snapshot only rendered DOM: no private stores, optimistic state, or generated IDs.
func readReceiptSnapshot(page *rod.Page) (receiptSnapshot, error) {
	result, err := page.Eval(`() => {
 const own=[...document.querySelectorAll('a[href*="/user/profile/"]')].filter(a=>a.innerText.trim()==='我').map(a=>a.getAttribute('href').split('/').pop());
 const active=[...document.querySelectorAll('.xhs-im-conv-item--active[data-conv-kind="c2c"]')];
 return JSON.stringify({sender:own.length&&new Set(own).size===1?own[0]:'',peer:active.length===1?active[0].getAttribute('data-conv-id'):'',messages:[...document.querySelectorAll('.xhs-im-chat-window .chat-item[data-content-type="1"]')].map(e=>({id:e.getAttribute('data-message-id')||'',text:e.querySelector('.xhs-im-bubble__text')?.textContent||'',outgoing:!!e.querySelector('.chat-item__content--right .chat-item__bubble--me')}))});
 }`)
	if err != nil {
		return receiptSnapshot{}, err
	}
	var out receiptSnapshot
	err = json.Unmarshal([]byte(result.Value.Str()), &out)
	return out, err
}

func newReceipt(before, after receiptSnapshot, sender, peer, text string) (string, bool) {
	if before.Sender != sender || after.Sender != sender || before.Peer != peer || after.Peer != peer {
		return "", false
	}
	seen := map[string]bool{}
	for _, m := range before.Messages {
		if m.ID == "" {
			return "", false
		}
		seen[m.ID] = true
	}
	found := ""
	for _, m := range after.Messages {
		if !m.Outgoing || m.Text != text || m.ID == "" || seen[m.ID] {
			continue
		}
		if found != "" {
			return "", false
		}
		found = m.ID
	}
	return found, found != ""
}

func persistedReceipt(snapshot receiptSnapshot, id, sender, peer, text string) bool {
	if snapshot.Sender != sender || snapshot.Peer != peer || id == "" {
		return false
	}
	matches := 0
	for _, m := range snapshot.Messages {
		if m.ID == id && m.Text == text && m.Outgoing {
			matches++
		}
	}
	return matches == 1
}

// A second browser has a fresh ephemeral profile and only the same account's cookies.
// Reading the same message ID there confirms remote persistence, unlike reloading an
// optimistic row in the submitting page. Never returns a generated receipt.
func confirmSent(owner *browser.Browser, page *rod.Page, before receiptSnapshot, text, sender, recipient string, within time.Duration) (string, bool) {
	deadline := time.Now().Add(within)
	id := ""
	for time.Now().Before(deadline) {
		after, err := readReceiptSnapshot(page)
		if err == nil {
			if candidate, ok := newReceipt(before, after, sender, recipient, text); ok {
				id = candidate
				break
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	if id == "" {
		return "", false
	}
	fresh := owner.NewSibling(true)
	defer fresh.Close()
	verify := fresh.NewPage().Context(page.GetContext())
	defer verify.Close()
	if err := verify.Navigate(chatURL(recipient)); err != nil {
		return "", false
	}
	for time.Now().Before(deadline) {
		snapshot, err := readReceiptSnapshot(verify)
		if err == nil && persistedReceipt(snapshot, id, sender, recipient, text) {
			return id, true
		}
		time.Sleep(300 * time.Millisecond)
	}
	return "", false
}

func validatedBaseline(page *rod.Page, monitor *historyMonitor, sender, peer string) (receiptSnapshot, error) {
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		before, err := readReceiptSnapshot(page)
		if err != nil {
			return before, err
		}
		if before.Sender != sender || before.Peer != peer {
			return before, errors.New("account or recipient identity changed")
		}
		history := monitor.Snapshot(peer)
		if history.Complete {
			return mergeServerBaseline(before, history), nil
		}
		if page.GetContext().Err() != nil {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	return receiptSnapshot{}, errors.New("server history range is not completely loaded")
}

// Include every server-confirmed historical ID even if its DOM row renders late.
func mergeServerBaseline(before receiptSnapshot, history historySnapshot) receiptSnapshot {
	for id := range history.Messages {
		before.Messages = append(before.Messages, receiptMessage{ID: id})
	}
	return before
}
