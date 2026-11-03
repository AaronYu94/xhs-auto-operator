package main

import (
	"context"
	"encoding/json"
	"time"

	"github.com/go-rod/rod"
)

const strangerRowsPerPoll = 256

type strangerView struct {
	State string
	Peers []string
	Next  int
}

// The public /chat IM chunk renders this synthetic row only when it groups
// strangers. Its folder branch renders the current shared list of strangers,
// with no separate paging control. Offscreen rows are still rendered.
const strangerFolderJS = `(action, sender, peer, offset, limit) => {
 const answer=(State, Peers=[], Next=0)=>JSON.stringify({State, Peers, Next});
 const text=el=>(el?.textContent||'').trim();
 const visible=el=>!!el && el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && getComputedStyle(el).visibility==='visible';
 const shown=(root, selector)=>[...root.querySelectorAll(selector)].filter(visible);
 if(location.origin!=='https://www.xiaohongshu.com'||location.pathname!=='/chat'||document.readyState!=='complete') return answer('blocked');
 if(shown(document,'.login-container,.captcha-modal-content,.access-wrapper,.error-wrapper,.not-found-wrapper,.blocked-wrapper').length) return answer('blocked');
 const own=[...document.querySelectorAll('a[href^="/user/profile/"]')].filter(a=>text(a)==='我');
 if(!own.length || own.some(a=>new URL(a.href).pathname.replace(/\/$/,'').split('/').pop()!==sender)) return answer('blocked');

 const lists=shown(document,'.xhs-im-conv-list');
 if(lists.length!==1) return answer('unavailable');
 const list=lists[0];
 const scrolls=shown(list,':scope > .xhs-im-conv-list__scroll');
 const headers=shown(list,':scope > .xhs-im-conv-list__stranger-header');
 const titles=shown(list,'.xhs-im-conv-list__stranger-title');
 const backs=shown(list,'.xhs-im-conv-list__back-btn');
 const ordinary=scrolls.length===1 && !headers.length && !titles.length && !backs.length;
 if(action==='ordinary') return answer(ordinary?'ordinary':'unavailable');
 if(action==='open' && ordinary) {
  const entries=shown(scrolls[0],':scope > .xhs-im-conv-item[data-conv-id="__stranger_folder__"][data-conv-kind="stranger-folder"]');
  if(entries.length!==1 || text(entries[0].querySelector('.xhs-im-conv-item__name'))!=='陌生人消息') return answer('unavailable');
  entries[0].click();
  return answer('opened');
 }
 if(action==='back') {
  if(ordinary) return answer('ordinary');
  if(headers.length!==1 || backs.length!==1 || !headers[0].contains(backs[0])) return answer('unavailable');
  backs[0].click();
  return answer('returned');
 }
 if(scrolls.length!==1 || headers.length!==1 || backs.length!==1 || titles.length!==1
    || !headers[0].contains(backs[0]) || !headers[0].contains(titles[0]) || text(titles[0])!=='陌生人消息') return answer('unavailable');
 const scroll=scrolls[0];
 if(action==='open') return answer('opened');
 if(action==='select') {
  if(!/^[0-9a-f]{24}$/.test(peer)||peer===sender) return answer('unavailable');
  const rows=shown(scroll,':scope > .xhs-im-conv-item[data-conv-kind="c2c"][data-conv-id="'+peer+'"]');
  if(rows.length!==1 || !text(rows[0].querySelector('.xhs-im-conv-item__name'))) return answer('unavailable');
  rows[0].click();
  return answer('selected');
 }
 if(action!=='snapshot') return answer('unavailable');
 const rows=scroll.querySelectorAll(':scope > .xhs-im-conv-item');
 const empty=shown(scroll,':scope > .xhs-im-conv-list__empty');
 if(!rows.length && empty.length===1 && text(empty[0])==='暂无陌生人消息') return answer('empty');
 if(!rows.length || empty.length) return answer('unavailable');
 const start=offset<rows.length?offset:0;
 const end=Math.min(start+limit,rows.length);
 const peers=new Set();
 for(let index=start;index<end;index++) {
  const row=rows[index], id=row.getAttribute('data-conv-id');
  if(!visible(row) || row.getAttribute('data-conv-kind')!=='c2c' || !/^[0-9a-f]{24}$/.test(id)
     || id===sender || peers.has(id) || !text(row.querySelector('.xhs-im-conv-item__name'))) return answer('unavailable');
  peers.add(id);
 }
 return answer('partial',[...peers],end===rows.length?0:end);
}`

func strangerAction(page *rod.Page, state *cache, action, peer string) strangerView {
	r, err := page.Eval(strangerFolderJS, action, state.SenderUID, peer, state.StrangerOffset, strangerRowsPerPoll)
	if err != nil {
		return strangerView{State: "unavailable"}
	}
	var view strangerView
	if json.Unmarshal([]byte(r.Value.Str()), &view) != nil {
		return strangerView{State: "unavailable"}
	}
	return view
}

// Keep transition waits inside the caller's discovery or history deadline.
func awaitStrangerAction(ctx context.Context, page *rod.Page, state *cache, action, peer string) strangerView {
	for step := 0; step < 4; step++ {
		view := strangerAction(page, state, action, peer)
		if view.State != "unavailable" {
			return view
		}
		if step < 3 && !pause(ctx, 200*time.Millisecond) {
			break
		}
	}
	return strangerView{State: "unavailable"}
}

func discoverStrangerFolder(ctx context.Context, page *rod.Page, state *cache) (strangerView, bool) {
	if opening := strangerAction(page, state, "open", "").State; opening != "opened" {
		return strangerView{State: "unavailable"}, opening != "blocked"
	}
	view := awaitStrangerAction(ctx, page, state, "snapshot", "")
	switch view.State {
	case "partial", "empty":
	case "blocked":
		return view, false
	default:
		view = strangerView{State: "unavailable"}
	}
	// The exact back button is allowed even when the heading/rows were malformed.
	// If it cannot restore the list, a fresh normal /chat navigation resets it.
	strangerAction(page, state, "back", "")
	switch awaitStrangerAction(ctx, page, state, "ordinary", "").State {
	case "ordinary":
		return view, true
	case "blocked":
		return view, false
	}
	if err := page.Navigate("https://www.xiaohongshu.com/chat"); err != nil {
		return view, false
	}
	return view, page.WaitLoad() == nil && awaitStrangerAction(ctx, page, state, "ordinary", "").State == "ordinary"
}

func selectStrangerPeer(ctx context.Context, page *rod.Page, state *cache, peer string) string {
	if opening := awaitStrangerAction(ctx, page, state, "open", "").State; opening != "opened" {
		return opening
	}
	selected := awaitStrangerAction(ctx, page, state, "select", peer).State
	if selected == "unavailable" && strangerAction(page, state, "back", "").State == "blocked" {
		return "blocked"
	}
	return selected
}
