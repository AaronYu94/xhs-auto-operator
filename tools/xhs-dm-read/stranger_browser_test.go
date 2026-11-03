package main

import (
	"context"
	"fmt"
	"os"
	"sync/atomic"
	"testing"
	"time"

	"github.com/go-rod/rod"
	"github.com/go-rod/rod/lib/launcher"
	"github.com/go-rod/rod/lib/proto"
)

// Exercise the production Rod navigation and monitors against a synthetic chat
// page. The fixture fulfills all requests locally and uses an empty profile.
func TestIsolatedChromeFolderHistoryAndOrdinaryFallback(t *testing.T) {
	chromeBin := os.Getenv("XHS_DM_TEST_CHROME_BIN")
	if chromeBin == "" {
		t.Skip("set XHS_DM_TEST_CHROME_BIN to run the offline Chromium regression")
	}
	const stranger = "aaaaaaaaaaaaaaaaaaaaaaaa"
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	launch := launcher.New().Context(ctx).Bin(chromeBin).UserDataDir(t.TempDir()).Headless(true).
		Set("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE localhost").Set("no-proxy-server")
	control, err := launch.Launch()
	if err != nil {
		t.Fatal(err)
	}
	defer launch.Cleanup()
	defer launch.Kill()
	browser := rod.New().Context(ctx).ControlURL(control)
	if err := browser.Connect(); err != nil {
		t.Fatal(err)
	}
	defer browser.Close()
	page := browser.MustPage()
	router := page.HijackRequests()
	var documents, lateRanges, strangerReads atomic.Int32
	if err := router.Add("*", "", func(h *rod.Hijack) {
		url := h.Request.URL()
		h.Response.SetHeader("Cache-Control", "no-store", "Access-Control-Allow-Origin", "*")
		switch url.Host + url.Path {
		case "www.xiaohongshu.com/chat":
			firstDocument := documents.Add(1) == 1
			h.Response.SetHeader("Content-Type", "text/html;charset=utf-8").SetBody(fmt.Sprintf(`<!doctype html><meta charset="utf-8">
<a href="/user/profile/%s">我</a><div class="xhs-im-conv-list"></div><section></section>
<script>
const list=document.querySelector('.xhs-im-conv-list');
const win=document.querySelector('section');
const stranger='%s', ordinary='%s', own='%s';
const api='https://edith.xiaohongshu.com';
const firstDocument=%t;
let strangerLoaded=firstDocument, showingFolder=false;
fetch(api+'/api/im/web/v3/chats').then(r=>r.json());
if(!firstDocument) setTimeout(async () => {
 await fetch(api+'/api/im/web/v3/chats?page=1').then(r=>r.json());
 strangerLoaded=true;
 if(showingFolder) folderView();
}, 9000);
function row(id, kind, name) {return '<div class="xhs-im-conv-item" data-conv-id="'+id+'" data-conv-kind="'+kind+'"><span class="xhs-im-conv-item__name">'+name+'</span></div>'}
function root(content) {return '<div class="xhs-im-conv-list__scroll">'+content+'</div>'}
function ordinaryView() {
 showingFolder=false;
 list.innerHTML=root(row(ordinary,'c2c','普通会话')+row('__stranger_folder__','stranger-folder','陌生人消息'));
 list.querySelector('[data-conv-kind="stranger-folder"]').onclick=folderView;
 list.querySelector('[data-conv-kind="c2c"]').onclick=()=>choose(ordinary);
}
function folderView() {
 showingFolder=true;
 list.innerHTML='<div class="xhs-im-conv-list__stranger-header"><button class="xhs-im-conv-list__back-btn">返回</button><span class="xhs-im-conv-list__stranger-title">陌生人消息</span></div>'+root(strangerLoaded?row(stranger,'c2c','陌生会话'):'<div class="xhs-im-conv-list__empty">暂无陌生人消息</div>');
 list.querySelector('button').onclick=ordinaryView;
 if(strangerLoaded) list.querySelector('[data-conv-kind="c2c"]').onclick=()=>choose(stranger);
}
function choose(id) {
 const selected=list.querySelector('[data-conv-id="'+id+'"]');
 if(!selected) return;
 selected.classList.add('xhs-im-conv-item--active');
 const label=selected.textContent;
 const message=id+'.'+own+'.1';
 win.innerHTML='<div class="xhs-im-chat-window"><span class="xhs-im-chat-window__header-name">'+label+'</span><img class="xhs-im-chat-window__header-avatar" src="/avatar"><div class="xhs-im-msg-list-wrap"><div class="chat-item" data-content-type="1" data-message-id="'+message+'"><img class="chat-item__avatar-img" src="/avatar"><div class="chat-item__content--left chat-item__bubble--other"><span class="xhs-im-bubble__text">fixture incoming</span></div></div></div></div>';
 fetch(api+'/api/im/web/messages/history?fixture='+id).then(r=>r.json());
}
ordinaryView();
const route=new URLSearchParams(location.search).get('openUid');
if(route===stranger) {
 // The route can show a chat without exposing a verified active row.
 win.innerHTML='<div class="xhs-im-chat-window"><span class="xhs-im-chat-window__header-name">陌生会话</span></div>';
} else if(route) choose(route);
</script>`, own, stranger, peer, own, firstDocument))
		case "edith.xiaohongshu.com/api/im/web/v3/chats":
			chats := []map[string]any{{"user_id": own, "chat_user_id": peer, "start_store_id": 0, "max_store_id": 1}}
			if url.Query().Get("page") == "1" {
				lateRanges.Add(1)
				chats = append(chats, map[string]any{"user_id": own, "chat_user_id": stranger, "start_store_id": 0, "max_store_id": 1})
			}
			h.Response.SetHeader("Content-Type", "application/json").SetBody(historyTestEnvelope(map[string]any{"chats": chats}))
		case "edith.xiaohongshu.com/api/im/web/messages/history":
			id := url.Query().Get("fixture")
			if id == stranger {
				strangerReads.Add(1)
			}
			h.Response.SetHeader("Content-Type", "application/json").SetBody(historyTestEnvelope(map[string]any{
				"result": map[string]any{"success": true, "code": 0},
				"out_message_list": []map[string]any{{
					"id": id + "." + own + ".1", "sender_id": id, "receiver_id": own, "store_id": 1, "content": `{"content_type":1,"content":"fixture incoming"}`,
				}},
			}))
		default:
			h.Response.Fail(proto.NetworkErrorReasonBlockedByClient)
		}
	}); err != nil {
		t.Fatal(err)
	}
	go router.Run()
	defer router.Stop()

	c, _ := fixture()
	discoveryStatus, why, evidence := discoverPeers(ctx, page, &c, t.TempDir()+"/cache.json")
	if discoveryStatus != "ok" || evidence == nil || evidence.StrangerFolder != "partial" || len(evidence.StrangerPeers) != 1 || evidence.StrangerPeers[0] != stranger {
		t.Fatalf("browser discovery status=%s reason=%s evidence=%+v", discoveryStatus, why, evidence)
	}
	if got := strangerAction(page, &c, "ordinary", "").State; got != "ordinary" {
		t.Fatalf("discovery view not restored: %s", got)
	}
	before := documents.Load()
	status, why, scope := scanPeer(ctx, page, &c, stranger)
	if status != "ok" || len(c.Messages) != 1 || c.Messages[0].From != stranger || documents.Load() != before+1 ||
		lateRanges.Load() != 1 || strangerReads.Load() != 1 {
		t.Fatalf("folder scan: %s %s %s, documents %d -> %d, late ranges %d, stranger reads %d, messages=%+v",
			status, why, scope, before, documents.Load(), lateRanges.Load(), strangerReads.Load(), c.Messages)
	}
	read := func() (snapshot, error) { return readSnapshot(page) }
	if got := historyFailureScope(&c, stranger, read); got != failurePeer {
		t.Fatalf("selected folder thread failure scope=%s", got)
	}
	c.StrangerPeers = append(c.StrangerPeers, peer) // peer moved to ordinary; cache still remembers folder provenance
	before = documents.Load()
	status, why, scope = scanPeer(ctx, page, &c, peer)
	if status != "ok" || len(c.Messages) != 2 || c.Messages[1].From != peer || documents.Load() != before+1 {
		t.Fatalf("ordinary fallback: %s %s %s, messages=%+v", status, why, scope, c.Messages)
	}
	// Model a route for the stranger whose ordinary view still has a different
	// active row. Opening the folder hides that row from the snapshot.
	if _, err := page.Eval(`(target) => history.replaceState(null, '', '?openUid='+target)`, stranger); err != nil {
		t.Fatal(err)
	}
	ordinary, err := read()
	if err != nil || ordinary.Peer != peer || historyFailureScope(&c, stranger, read) != failureAccount {
		t.Fatalf("fixture needs a conflicting ordinary peer: %+v %v", ordinary, err)
	}
	if got := strangerAction(page, &c, "open", "").State; got != "opened" {
		t.Fatalf("could not open fixture folder: %s", got)
	}
	folder, err := read()
	if err != nil || folder.Peer != "" || historyFailureScope(&c, stranger, read) != failureAccount {
		t.Fatalf("hidden ordinary peer changed failure scope: %+v %v", folder, err)
	}
}
