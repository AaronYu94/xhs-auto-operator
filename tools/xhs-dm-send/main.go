// xhs-dm-send: send ONE reviewed direct message from ONE managed account's own logged-in session.
//
// Xiaohongshu has no authorized DM API for a 专业号 (the official IM API is open only to approved third-party 客服
// 服务商), so the only way the operator's console can deliver a reviewed message is the same technique the rest of
// this system already uses for publishing notes and replying to comments: drive the account's own logged-in browser
// session. This tool does exactly one send, for one recipient, with text the console already reviewed.
//
// Guarantees this tool keeps (the console depends on them):
//   - -dry-run stops before the send button and only reports what it found: the surfaces, the input box and the
//     send control. Nothing reaches the recipient.
//   - A send is reported OK only after the message is read back in the conversation thread (SEND_OK <id>).
//     When the outcome cannot be established it reports SEND_UNKNOWN and the caller must NOT retry — a retry could
//     double-message a real person.
//   - It never opens, reads or exports other conversations, and never writes anything but the given text.
//
// Usage: COOKIES_PATH=<instance dir>/cookies.json DM_TEXT=<message> xhs-dm-send -profile <url> [-dry-run] [-shot dir]
// Output contains exactly one of SEND_OK / SEND_FAILED / SEND_UNKNOWN / DRYRUN_OK / DRYRUN_FAILED.
package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/input"
	"github.com/go-rod/rod/lib/proto"
	"github.com/sirupsen/logrus"
	"github.com/xpzouying/xiaohongshu-mcp/browser"
	"github.com/xpzouying/xiaohongshu-mcp/humanize"
)

// Candidate selectors, tried in order. Xiaohongshu's web app changes class names, so every step keeps fallbacks and
// reports which one matched; the console logs that so a broken selector is visible instead of silently "sent".
var (
	// The 私信 control in the profile header, as Xiaohongshu's web app renders it today:
	//   <div class="info-right-area"> <button class="follow-button">关注</button> <button class="xhs-user-im-btn" title="发消息"> …
	// Deliberately narrow: a loose [class*=chat] also matches the sidebar's AI chat, which is not a conversation with
	// this person. If none of these match, the tool stops instead of clicking something else.
	chatButtonSelectors = []string{
		"button.xhs-user-im-btn",
		`button[title="发消息"]`,
		".info-right-area button.xhs-user-im-btn",
	}
	inputSelectors      = []string{`.xhs-im-chat-window .xhs-im-input-bar-editor[contenteditable="true"]`}
	sendButtonSelectors = []string{`.xhs-im-chat-window .xhs-im-input-bar-send-btn`}
)

func main() { os.Exit(command()) }

func withBrowserLifetime(closeBrowser func(), work func() int) int {
	defer closeBrowser()
	return work()
}

func command() int {
	logrus.SetLevel(logrus.ErrorLevel)
	profile := flag.String("profile", "", "recipient profile url (required)")
	verifyID := flag.String("verify-message-id", "", "read-only reconcile a known platform message ID; never send")
	senderUID := flag.String("sender-uid", "", "verified sender platform UID (required)")
	dryRun := flag.Bool("dry-run", false, "stop before sending and report the surfaces found")
	headless := flag.Bool("headless", true, "run headless")
	shotDir := flag.String("shot", "", "directory for screenshots (optional)")
	timeout := flag.Duration("timeout", 120*time.Second, "overall deadline")
	flag.Parse()

	// The message body comes through the environment, never argv: a DM belongs in this process, not in `ps` output.
	text := os.Getenv("DM_TEXT")
	if !platformUID.MatchString(*senderUID) || userIDOf(*profile) == "" || (strings.TrimSpace(text) == "" && !*dryRun) {
		fmt.Println("SEND_FAILED: a verified HTTPS Xiaohongshu profile with a 24-character platform UID and DM_TEXT are required")
		return 2
	}
	ctx, lifetime, cancel := browser.HelperContexts(*timeout)
	defer cancel()
	if ctx.Err() != nil {
		fmt.Println("SEND_FAILED: deadline leaves no time for verified browser cleanup")
		return 2
	}

	b := browser.NewBrowser(*headless, browser.MainlandOnly(), browser.WithAccountFingerprint(), browser.WithStartupContext(ctx), browser.WithCleanupContext(lifetime))
	return withBrowserLifetime(b.Close, func() int {
		if *verifyID != "" {
			p, err := b.NewPageContext(ctx)
			if p != nil {
				defer b.ClosePage(p)
			}
			if err != nil {
				fmt.Println("VERIFY_UNKNOWN: browser page unavailable")
				return 3
			}
			p.MustNavigate(chatURL(userIDOf(*profile)))
			until := time.Now().Add(30 * time.Second)
			for ctx.Err() == nil && time.Now().Before(until) {
				observed, err := readReceiptSnapshot(p)
				if err == nil && persistedReceipt(observed, *verifyID, *senderUID, userIDOf(*profile), text) {
					fmt.Printf("VERIFY_OK: %s\n", *verifyID)
					return 0
				}
				waitContext(ctx, 300*time.Millisecond)
			}
			fmt.Println("VERIFY_UNKNOWN: no matching persisted outgoing message")
			return 3
		}
		return run(ctx, b, *profile, *senderUID, text, *dryRun, *shotDir)
	})
}

func run(ctx context.Context, b *browser.Browser, profileURL, senderUID, text string, dryRun bool, shotDir string) (code int) {
	defer func() {
		if r := recover(); r != nil {
			// A panic after the send button was clicked leaves the outcome unknown: say so, never guess.
			fmt.Printf("SEND_UNKNOWN: crashed while sending: %v\n", r)
			code = 3
		}
	}()
	page, err := b.NewPageContext(ctx)
	if page != nil {
		defer b.ClosePage(page)
	}
	if err != nil {
		fmt.Println(fail(dryRun), "browser page unavailable")
		return 1
	}
	monitor, monitorErr := StartHistoryMonitor(page, senderUID, []string{userIDOf(profileURL)})
	if monitorErr != nil {
		fmt.Println("SEND_FAILED: cannot observe server history")
		return 1
	}
	defer monitor.Stop()
	page.MustSetViewport(1440, 900, 1, false)

	shot := func(name string) {
		if shotDir == "" {
			return
		}
		_ = os.MkdirAll(shotDir, 0o700)
		page.MustScreenshot(filepath.Join(shotDir, name+".png"))
	}

	// The conversation with one person has a stable address (the 发消息 button opens exactly this), so go there
	// directly; the profile route below is the fallback for when that page does not come up with a composer.
	if uid := userIDOf(profileURL); uid != "" {
		page.Timeout(60 * time.Second).MustNavigate(chatURL(uid)).MustWaitLoad()
		humanize.Delay(ctx, humanize.AfterNavigate)
		waitContext(ctx, 2*time.Second)
		shot("1-chat")
	}
	box, inputSel := pick(page, inputSelectors, true)
	if box == nil {
		page.Timeout(60 * time.Second).MustNavigate(profileURL).MustWaitLoad()
		humanize.Delay(ctx, humanize.AfterNavigate)
		shot("1-profile")

		before := openTabs(page)
		chat, chatSel := pick(page, chatButtonSelectors, false)
		if chat == nil {
			fmt.Println(fail(dryRun), "no 私信 control on the profile (selectors:", strings.Join(chatButtonSelectors, " | "), ")")
			return 1
		}
		fmt.Printf("chat_button=%q\n", chatSel)
		if err := humanize.Click(chat); err != nil {
			fmt.Println(fail(dryRun), "could not open the conversation:", err)
			return 1
		}
		humanize.Delay(ctx, humanize.AfterClick)
		// 发消息 opens the conversation in a new tab; when it does, that tab is the one to work in.
		if opened := waitForChatTab(page, before, 10*time.Second); opened != nil {
			page = opened
			defer b.ClosePage(page)
			page.MustSetViewport(1440, 900, 1, false)
		}
		waitContext(ctx, 2*time.Second)
		box, inputSel = pick(page, inputSelectors, true)
	}
	fmt.Printf("chat_url=%s\n", page.MustInfo().URL)
	shot("2-chat")
	if box == nil {
		fmt.Println(fail(dryRun), "no message box in the conversation (selectors:", strings.Join(inputSelectors, " | "), ")")
		return 1
	}
	// Both identities come from rendered DOM, never the URL alone.
	proof, err := page.Eval(`(sender,peer) => {
 const own=[...document.querySelectorAll('a[href*="/user/profile/"]')].filter(a=>a.innerText.trim()==='我');
 const active=document.querySelectorAll('.xhs-im-conv-item--active');
 return own.some(a=>a.getAttribute('href')==='/user/profile/'+sender) && active.length===1 && active[0].getAttribute('data-conv-id')===peer && active[0].getAttribute('data-conv-kind')==='c2c' && document.querySelectorAll('.xhs-im-chat-window .xhs-im-input-bar-editor[contenteditable="true"]').length===1;
 }`, senderUID, userIDOf(profileURL))
	if err != nil || !proof.Value.Bool() {
		fmt.Println(fail(dryRun), "sender or active recipient identity could not be verified")
		return 1
	}
	fmt.Printf("input=%q\n", inputSel)
	send, sendSel := pick(page, sendButtonSelectors, true)
	fmt.Printf("send_button=%q\n", sendSel)

	// The conversation header carries the recipient's public avatar and nickname; the console shows a real face
	// instead of an initial once it has them. Read-only, and only for the person this conversation is with.
	reportPeer(page)

	if dryRun {
		fmt.Println("DRYRUN_OK: conversation reachable; nothing was typed or sent")
		return 0
	}

	before, err := validatedBaseline(page, monitor, senderUID, userIDOf(profileURL))
	if err != nil {
		fmt.Println("SEND_FAILED: cannot establish pre-send identity and history")
		return 1
	}
	if draft, err := box.Text(); err != nil || strings.TrimSpace(draft) != "" {
		fmt.Println("SEND_FAILED: composer is not empty; refusing to overwrite a draft")
		return 1
	}
	if err := humanize.Click(box); err != nil {
		fmt.Println("SEND_FAILED: could not focus the message box:", err)
		return 1
	}
	humanize.Delay(ctx, humanize.AfterClick)
	if err := humanize.Type(ctx, box, text); err != nil {
		fmt.Println("SEND_UNKNOWN: typing may have partially changed the composer; inspect before retrying:", err)
		return 3
	}
	humanize.Delay(ctx, humanize.AfterType)
	shot("3-typed")
	send, sendSel = pick(page, sendButtonSelectors, true)

	check, checkErr := validatedBaseline(page, monitor, senderUID, userIDOf(profileURL))
	before = check
	typed, typedErr := box.Text()
	if ctx.Err() != nil || checkErr != nil || typedErr != nil || typed != text {
		fmt.Println("SEND_UNKNOWN: composer or identity changed after typing; inspect before retrying")
		return 3
	}
	// From here the message may reach the recipient: every failure is UNKNOWN, never a retryable failure.
	if send != nil {
		if err := humanize.Click(send); err != nil {
			fmt.Println("SEND_UNKNOWN: send button click failed after typing:", err)
			return 3
		}
	} else if err := box.Type(input.Enter); err != nil {
		fmt.Println("SEND_UNKNOWN: Enter failed after typing:", err)
		return 3
	}
	humanize.Delay(ctx, humanize.AfterClick)
	waitContext(ctx, 2*time.Second)
	shot("4-sent")

	if id, ok := confirmSent(b, page, before, text, senderUID, userIDOf(profileURL), 30*time.Second); ok {
		fmt.Printf("SEND_OK: %s\n", id)
		return 0
	}
	fmt.Println("SEND_UNKNOWN: the message was submitted but could not be read back in the conversation; do not retry")
	return 3
}

// reportPeer prints the recipient's avatar url as the conversation header shows it (peer_avatar). Only the avatar:
// the nickname in that header is laid out next to timestamps, and a wrong name is worse than none.
func reportPeer(page *rod.Page) {
	res, err := page.Eval(`() => {
      for (const img of document.querySelectorAll('img')) {
        const src = img.getAttribute('src') || '';
        if (!/\/avatar\//i.test(src)) continue;
        const r = img.getBoundingClientRect();
        // the header avatar sits at the top of the conversation pane, right of the conversation list
        if (r.top > 150 || r.left < 400 || r.width < 20) continue;
        return src;
      }
      return '';
    }`)
	if err != nil {
		return
	}
	if url := strings.TrimSpace(res.Value.Str()); url != "" {
		fmt.Printf("peer_avatar=%s\n", url)
	}
}

func fail(dryRun bool) string {
	if dryRun {
		return "DRYRUN_FAILED:"
	}
	return "SEND_FAILED:"
}

/** the conversation with one person: what the profile's 发消息 button opens */
func chatURL(userID string) string {
	return "https://www.xiaohongshu.com/chat?openUid=" + userID
}

// openTabs records the browser's current tabs, so a conversation opened in a new one can be found afterwards.
func openTabs(page *rod.Page) map[proto.TargetTargetID]bool {
	out := map[proto.TargetTargetID]bool{}
	pages, err := page.Browser().Pages()
	if err != nil {
		return out
	}
	for _, p := range pages {
		out[p.TargetID] = true
	}
	return out
}

// waitForChatTab returns the conversation tab 发消息 opened, or nil when the conversation stayed in this tab.
func waitForChatTab(page *rod.Page, before map[proto.TargetTargetID]bool, within time.Duration) *rod.Page {
	ctx, cancel := context.WithTimeout(page.GetContext(), within)
	defer cancel()
	for ctx.Err() == nil {
		if pages, err := page.Browser().Context(ctx).Pages(); err == nil {
			for _, p := range pages {
				if before[p.TargetID] {
					continue
				}
				info, err := p.Context(ctx).Info()
				if err != nil {
					continue
				}
				if strings.Contains(info.URL, "/chat") || strings.Contains(info.URL, "/im") {
					return p.Context(page.GetContext())
				}
			}
		}
		waitContext(ctx, 400*time.Millisecond)
	}
	return nil
}

// pick returns the first matching selector's element: the first match for controls that must be unambiguous (the 私信
// button), the last for the composer, which sits at the end of the conversation.
func pick(page *rod.Page, selectors []string, last bool) (*rod.Element, string) {
	for _, sel := range selectors {
		els, err := page.Elements(sel)
		if err != nil || len(els) == 0 {
			continue
		}
		if last {
			return els[len(els)-1], sel
		}
		return els[0], sel
	}
	return nil, ""
}

func waitContext(ctx context.Context, delay time.Duration) {
	timer := time.NewTimer(delay)
	defer timer.Stop()
	select {
	case <-ctx.Done():
	case <-timer.C:
	}
}
