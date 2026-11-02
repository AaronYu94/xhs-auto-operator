/** Interaction for the conversation workbench, using existing review/record APIs only. */
export const CONVERSATION_JS = String.raw`
(() => {
  const page = document.querySelector('.cv');
  if (!page) return;
  // In 待你审核, a finished person leaves the list: go straight to the next one instead of reloading this one.
  const next = () => { if (page.dataset.next) location.href = page.dataset.next; else location.reload(); };
  // A draft is read in full before it is approved: its box grows to the text instead of scrolling inside itself.
  const fit = area => { area.style.height = 'auto'; area.style.height = area.scrollHeight + 2 + 'px'; };
  page.querySelectorAll('.cv-outreach textarea, .cv-draft textarea').forEach(fit);
  page.addEventListener('toggle', event => { if (event.target.matches && event.target.matches('.cv-draft')) event.target.querySelectorAll('textarea').forEach(fit); }, true);
  page.addEventListener('input', event => { if (event.target.matches('.cv-outreach textarea, .cv-draft textarea')) fit(event.target); });
  function toast(msg, kind) { let t = document.getElementById('toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.append(t); } t.textContent = msg; t.className = 'toast show ' + (kind || 'ok'); }
  async function copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }
  async function call(url, body) {
    const r = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-console-request': '1' }, body: JSON.stringify(body || {}) });
    let j = null; try { j = await r.json(); } catch {}
    if (r.status === 401) { location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search); throw new Error('请先登录'); }
    if (!r.ok) throw new Error(j && j.error && j.error.message ? j.error.message : '没有办成（' + r.status + '），文字已保留，稍后再试。');
    return j;
  }
  page.addEventListener('click', async event => {
    const button = event.target.closest('[data-outreach-action]');
    if (!button || button.disabled) return;
    const box = button.closest('[data-outreach]');
    const input = box.querySelector('textarea');
    const feedback = box.querySelector('.cv-reply-feedback');
    const action = button.dataset.outreachAction;
    if (button.dataset.confirm && button.dataset.armed !== '1') {
      button.dataset.armed = '1'; button.dataset.label = button.textContent; button.textContent = button.dataset.confirm;
      setTimeout(() => { if (button.dataset.armed === '1') { button.dataset.armed = ''; button.textContent = button.dataset.label; } }, 4000);
      return;
    }
    button.dataset.armed = '';
    if (action === 'copy') { toast(await copy(input.value) ? '已复制，去小红书粘贴发送，发完点「我已在小红书发送」' : '复制没有成功，请手动选择文字复制'); return; }
    const buttons = [...box.querySelectorAll('button')]; buttons.forEach(b => b.disabled = true); feedback.hidden = true;
    const label = button.dataset.label || button.textContent; button.textContent = action === 'approve' ? '正在核验…' : action === 'send' ? '正在发送…' : '正在登记…';
    try {
      if (action === 'approve') {
        const r = await call(button.dataset.url, { message: input.value.trim() || undefined });
        if (!r || !r.outreach || r.outreach.status !== 'APPROVED') throw new Error('没通过发送前检查，已拦下，没有复制。打开这位客户的线索页看原因并重新生成。');
        toast(await copy(input.value) ? '已通过并复制。去小红书粘贴发送，发完点「我已在小红书发送」。' : '已通过。复制没有成功，请手动复制。');
        next(); return;
      }
      if (action === 'send') {
        const r = await call(button.dataset.url);
        const st = r && r.outreach && r.outreach.status;
        if (st === 'BLOCKED') throw new Error('没通过发送前检查，没有发出。打开线索页看原因。');
        toast(st === 'SENT' ? '已发出，平台已确认' : '已提交，平台还没确认，结果出来前不会重发');
      } else if (action === 'mark-sent') { await call(button.dataset.url); toast('已登记为人工发送'); }
      else if (action === 'cancel') { await call(button.dataset.url, { reason: '运营在对话页取消' }); toast('已取消'); }
      next();
    } catch (error) {
      feedback.textContent = error.message; feedback.hidden = false; feedback.focus();
      buttons.forEach(b => b.disabled = false); button.textContent = label;
    }
  });
  const batchBoxes = [...page.querySelectorAll('[data-batch-select]')];
  const batchFeedback = page.querySelector('[data-batch-feedback]');
  const executeBatch = page.querySelector('[data-batch-execute]');
  let batchAction = null;
  const selectedBatch = () => batchBoxes.filter(x => x.checked && !x.disabled && !x.closest('[data-batch-item]').hidden);
  function clearBatch() { batchBoxes.forEach(x => x.checked = false); const all=page.querySelector('[data-batch-all]'); if(all) all.checked=false; syncBatch(); }
  function syncBatch() { const n=page.querySelector('[data-batch-count]'); if(n) n.textContent='已选 '+selectedBatch().length+' 条'; batchAction=null; if(executeBatch) executeBatch.hidden=true; if(batchFeedback) batchFeedback.hidden=true; }
  page.addEventListener('change', e => {
    if(e.target.matches('[data-batch-all]')) { let n=0; batchBoxes.forEach(x=>x.checked=e.target.checked && !x.disabled && !x.closest('[data-batch-item]').hidden && n++<50); syncBatch(); }
    if(e.target.matches('[data-batch-select]')) { if(selectedBatch().length>50) {e.target.checked=false;toast('每次最多审核50条');} syncBatch(); }
  });
  page.addEventListener('click', async e => {
    const preview=e.target.closest('[data-batch-preview]');
    if(preview) {
      const selected=selectedBatch(); if(!selected.length) {toast('请先选择私信');return;}
      batchAction=preview.dataset.batchPreview; batchFeedback.replaceChildren();
      const title=document.createElement('strong'); title.textContent=(batchAction==='approve'?'通过':'不发')+' '+selected.length+' 条 · 只审核，不发送';batchFeedback.append(title);
      selected.forEach(x=>{const p=document.createElement('p');p.textContent=x.closest('[data-batch-item]').querySelector('[data-batch-description]').textContent;batchFeedback.append(p);});
      batchFeedback.hidden=false;executeBatch.hidden=false;batchFeedback.focus();return;
    }
    if(e.target!==executeBatch || !batchAction || executeBatch.disabled) return;
    const selected=selectedBatch();const action=batchAction;
    const controls=[...page.querySelectorAll('.cv-batch button,.cv-batch input')]; controls.forEach(x=>x.disabled=true);
    try {
      const result=await call('/api/outreach/batch-review',{dealer_id:page.dataset.dealer,action,items:selected.map(x=>({id:x.dataset.id,expected_updated_at:x.dataset.version,snapshot_token:x.dataset.token}))});
      const labels={applied:'已完成',unchanged:'已处理，本次未更改',conflict:'内容已变化',blocked:'未通过检查',not_found:'记录不存在'};
      batchFeedback.textContent='审核完成，逐条结果如下。只审核，没有发送。';
      for(const r of result.results) {const x=selected.find(x=>x.dataset.id===r.id);if(!x)continue;const row=x.closest('[data-batch-item]');row.querySelector('[data-batch-result]').textContent=(labels[r.status]||'请刷新核对')+(r.reason?'：'+r.reason:'');if(['applied','unchanged'].includes(r.status)){x.checked=false;row.dataset.completed='1';x.disabled=true;}}
      window.dispatchEvent(new CustomEvent('steer:batch-reviewed'));
      try {
        const response=await fetch(location.href,{credentials:'same-origin'});
        if(!response.ok) throw new Error('refresh failed');
        const fresh=new DOMParser().parseFromString(await response.text(),'text/html');
        const freshPage=fresh.querySelector('.cv');
        if(!freshPage) throw new Error('missing conversation');
        // Keep the batch result ledger, and replace every operational projection from the same fresh page.
        for(const selector of ['.im-list-head','.im-tabs','.im-people','.cv-list-footer','.im > .im-main']) {
          const current=page.querySelector(selector);const replacement=freshPage.querySelector(selector);
          if(current && replacement) current.replaceWith(replacement);
        }
        const im=page.querySelector('.im');const freshIm=freshPage.querySelector('.im');
        if(im && freshIm) im.className=freshIm.className;
        for(const key of ['next','review']) {if(freshPage.dataset[key])page.dataset[key]=freshPage.dataset[key];else delete page.dataset[key];}
        page.querySelectorAll('.cv-outreach textarea,.cv-draft textarea').forEach(fit);
        page.querySelectorAll('[data-reply-draft]').forEach(draft=>{originals.set(draft,draft.querySelector('textarea').value);sync(draft);});
        const all=page.querySelector('[data-batch-all]');if(all)all.checked=false;
      } catch {
        batchFeedback.append(document.createTextNode(' 最新会话状态未能刷新，请点「刷新列表」核对后再操作。'));
        page.querySelectorAll('[data-outreach-action],[data-conversation-action]').forEach(button=>button.disabled=true);
      }
      executeBatch.hidden=true;batchAction=null;
    } catch(error) {batchFeedback.textContent='未确认全部结果，请刷新列表核对后再审核。'+error.message;executeBatch.hidden=true;batchAction=null;}
    finally {controls.forEach(x=>x.disabled=Boolean(x.closest('[data-completed]'))); batchFeedback.hidden=false;batchFeedback.focus();const n=page.querySelector('[data-batch-count]');if(n)n.textContent='已选 '+selectedBatch().length+' 条';}
  });
  // j / k (or ↓ / ↑) move between people while reviewing, the way a mail client moves between messages.
  if (page.dataset.review) document.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey || (event.target instanceof Element && event.target.closest('textarea,input,select'))) return;
    const step = event.key === 'j' || event.key === 'ArrowDown' ? 1 : event.key === 'k' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    const rows = [...page.querySelectorAll('[data-conversation-person]')];
    const at = rows.findIndex(r => r.classList.contains('is-open'));
    const to = rows[at + step];
    if (to) { event.preventDefault(); location.href = to.href; }
  });
  const accountSelect = page.querySelector('.im-compose-new select[name=account_id]');
  accountSelect?.addEventListener('change', () => {
    const note = page.querySelector('span[data-inbound-consequence]');
    if (note) note.textContent = accountSelect.selectedOptions[0]?.dataset.inboundConsequence || '';
  });
  const search = page.querySelector('#conversation-search');
  function filter() {
    clearBatch();
    const query = search.value.trim().toLocaleLowerCase();
    page.querySelectorAll('[data-batch-item]').forEach(row=>row.hidden=!row.dataset.search.toLocaleLowerCase().includes(query));
    let count = 0;
    for (const row of page.querySelectorAll('[data-conversation-person]')) { row.hidden = !row.dataset.search.toLocaleLowerCase().includes(query); if (!row.hidden) count++; }
    page.querySelector('#conversation-no-match').hidden = count > 0 || !query;
    page.querySelector('[data-conversation-count]').textContent = count + ' 个会话';
    const headingCount = page.querySelector('[data-conversation-header-count]');
    if (headingCount) headingCount.textContent = String(count);
  }
  search?.addEventListener('input', filter);
  const failureCopy = {
    reply_not_pending: '这份草稿已被处理，请刷新记录查看最新状态。',
    contact_suppressed: '客户已加入勿扰名单，不能继续发送。请查看客户线索。',
    not_owner: '负责账号已变化，请打开客户线索确认当前负责人。',
    account_blocked: '负责账号当前不可用。请到账号页检查状态后再试。',
    reply_verification_failed: '回复未通过事实或平台规则校验。请核对价格、库存和承诺用语，修改后再试。',
    validation_error: '内容不符合要求，请检查回复是否完整、是否超出字数限制。',
    not_found: '这份消息记录已不存在，请刷新页面。'
  };
  const originals = new WeakMap();
  page.querySelectorAll('[data-reply-draft]').forEach(draft => originals.set(draft, draft.querySelector('textarea').value));
  function sync(draft) {
    const changed = draft.querySelector('textarea').value !== originals.get(draft);
    draft.querySelector('[data-conversation-action=mark-sent]').disabled = changed || draft.dataset.busy === 'true' || draft.dataset.replyUncertain === 'true' || draft.dataset.replySubmitting === 'true';
    draft.querySelector('.cv-edit-warning').hidden = !changed;
    if (changed) draft.querySelector('.cv-manual-confirm').hidden = true;
  }
  page.addEventListener('input', event => { const draft = event.target.closest('[data-reply-draft]'); if (draft) { draft.querySelector('textarea').setCustomValidity(''); sync(draft); } });
  page.addEventListener('click', async event => {
    const button = event.target.closest('[data-conversation-action]');
    if (!button || button.disabled) return;
    const action = button.dataset.conversationAction;
    if (action === 'clear-search') { search.value = ''; filter(); search.focus(); return; }
    const draft = button.closest('[data-reply-draft]');
    if (!draft || draft.dataset.busy === 'true' || draft.dataset.replyUncertain === 'true' || draft.dataset.replySubmitting === 'true') return;
    const confirmation = draft.querySelector('.cv-manual-confirm');
    if (action === 'cancel-manual') { confirmation.hidden = true; draft.querySelector('[data-conversation-action=mark-sent]').focus(); return; }
    if (action === 'mark-sent') { confirmation.hidden = false; confirmation.querySelector('[data-conversation-action=confirm-manual]').focus(); return; }
    if (!['approve','send','confirm-manual'].includes(action)) return;
    const input = draft.querySelector('textarea');
    if (action === 'send' && input.value !== originals.get(draft)) { sync(draft); return; }
    if (action === 'confirm-manual' && input.value !== originals.get(draft)) { sync(draft); return; }
    if (action === 'send') {
      if (!input.value.trim()) input.setCustomValidity('请填写回复，不能只输入空格。');
      if (!input.reportValidity()) { input.focus(); return; }
      if (button.dataset.confirmText !== input.value) {
        button.dataset.confirmText = input.value;
        button.textContent = '确认发送给客户';
        return;
      }
      delete button.dataset.confirmText;
    }
    const feedback = draft.querySelector('.cv-reply-feedback');
    feedback.hidden = true; feedback.replaceChildren();
    const controls = [...draft.querySelectorAll('button')];
    const prior = controls.map(x => x.disabled);
    const text = button.textContent;
    draft.dataset.busy = 'true'; draft.setAttribute('aria-busy','true');
    controls.forEach(x => x.disabled = true); input.readOnly = true;
    button.setAttribute('aria-busy','true'); button.textContent = action === 'approve' ? '正在审核…' : action === 'send' ? '正在发送…' : '正在登记…';
    let uncertain = false;
    try {
      const response = await fetch(button.dataset.url, {method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-console-request':'1'},body:JSON.stringify(action === 'approve' ? {text:input.value} : {})});
      let result; try { result = await response.json(); } catch { uncertain = true; throw new Error('未收到完整结果。请先刷新记录，并在小红书核对是否已发出，避免重复发送。'); }
      if (response.status === 401) { feedback.textContent = '登录已过期。请先重新登录；当前文字仍保留在此页。'; const login = document.createElement('a');login.href='/login?next='+encodeURIComponent(location.pathname+location.search);login.target='_blank';login.rel='noopener';login.textContent='重新登录';feedback.append(login);feedback.hidden=false;return; }
      if (!response.ok) { uncertain = response.status >= 500; throw new Error(uncertain ? '请求未正常完成，发送结果待确认。请刷新记录并在小红书核对后再操作。' : failureCopy[result?.error?.code] || '操作未完成，文字已保留。请检查内容或账号状态后再试。'); }
      // A 200 with a draft is NOT a confirmed send. Re-render the audit-derived outcome.
      if (!result?.message || !['draft','sent','sent_manually'].includes(result.message.status)) { uncertain = true; throw new Error('尚未确认操作结果，请先刷新记录核对。'); }
      next();
    } catch (error) {
      if (error instanceof TypeError) uncertain = true;
      feedback.textContent = error instanceof TypeError ? '连接中断，发送结果待确认。请先刷新记录，并在小红书核对，避免重复发送。' : error.message;
      if (uncertain) { const refresh = document.createElement('a'); refresh.href=location.href;refresh.textContent='刷新记录';feedback.append(refresh); }
      feedback.hidden = false; feedback.focus();
    } finally {
      delete draft.dataset.busy; draft.removeAttribute('aria-busy');
      controls.forEach((x,i)=>x.disabled=prior[i]);
      input.readOnly = draft.dataset.replyState === 'uncertain';
      button.removeAttribute('aria-busy');button.textContent=text;
      sync(draft);
      if (uncertain) {
        draft.dataset.replyUncertain = 'true'; input.readOnly = true;
        draft.querySelectorAll('[data-conversation-action],[data-reply-copy]').forEach(control => { control.disabled = true; });
        draft.querySelectorAll('[data-reply-copy],[data-reply-paste]').forEach(control => { control.hidden = true; control.removeAttribute('href'); });
        confirmation.hidden = true;
      }
    }
  });
})();
`;
