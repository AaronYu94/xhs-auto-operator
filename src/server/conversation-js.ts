/** Interaction for the conversation workbench, using existing review/record APIs only. */
export const CONVERSATION_JS = String.raw`
(() => {
  const page = document.querySelector('.cv');
  if (!page) return;
  const accountSelect = page.querySelector('.im-compose-new select[name=account_id]');
  accountSelect?.addEventListener('change', () => {
    const note = page.querySelector('span[data-inbound-consequence]');
    if (note) note.textContent = accountSelect.selectedOptions[0]?.dataset.inboundConsequence || '';
  });
  const search = page.querySelector('#conversation-search');
  const rows = [...page.querySelectorAll('[data-conversation-person]')];
  function filter() {
    const query = search.value.trim().toLocaleLowerCase();
    let count = 0;
    for (const row of rows) { row.hidden = !row.dataset.search.toLocaleLowerCase().includes(query); if (!row.hidden) count++; }
    page.querySelector('#conversation-no-match').hidden = count > 0 || !query;
    page.querySelector('[data-conversation-count]').textContent = count + ' 个会话';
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
    draft.querySelector('[data-conversation-action=mark-sent]').disabled = changed || draft.dataset.busy === 'true';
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
    if (!draft || draft.dataset.busy === 'true') return;
    const confirmation = draft.querySelector('.cv-manual-confirm');
    if (action === 'cancel-manual') { confirmation.hidden = true; draft.querySelector('[data-conversation-action=mark-sent]').focus(); return; }
    if (action === 'mark-sent') { confirmation.hidden = false; confirmation.querySelector('[data-conversation-action=confirm-manual]').focus(); return; }
    if (!['approve','confirm-manual'].includes(action)) return;
    const input = draft.querySelector('textarea');
    if (action === 'confirm-manual' && input.value !== originals.get(draft)) { sync(draft); return; }
    if (action === 'approve') {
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
    button.setAttribute('aria-busy','true'); button.textContent = action === 'approve' ? '正在核验并发送…' : '正在登记…';
    let uncertain = false;
    try {
      const response = await fetch(button.dataset.url, {method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-console-request':'1'},body:JSON.stringify(action === 'approve' ? {text:input.value} : {})});
      let result; try { result = await response.json(); } catch { uncertain = true; throw new Error('未收到完整结果。请先刷新记录，并在小红书核对是否已发出，避免重复发送。'); }
      if (response.status === 401) { feedback.textContent = '登录已过期。请先重新登录；当前文字仍保留在此页。'; const login = document.createElement('a');login.href='/login?next='+encodeURIComponent(location.pathname+location.search);login.target='_blank';login.rel='noopener';login.textContent='重新登录';feedback.append(login);feedback.hidden=false;return; }
      if (!response.ok) { uncertain = response.status >= 500; throw new Error(uncertain ? '请求未正常完成，发送结果待确认。请刷新记录并在小红书核对后再操作。' : failureCopy[result?.error?.code] || '操作未完成，文字已保留。请检查内容或账号状态后再试。'); }
      // A 200 with a draft is NOT a confirmed send. Re-render the audit-derived outcome.
      if (!result?.message || !['draft','sent','sent_manually'].includes(result.message.status)) { uncertain = true; throw new Error('尚未确认操作结果，请先刷新记录核对。'); }
      location.reload();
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
      if (uncertain) { const approve = draft.querySelector('[data-conversation-action=approve]'); if (approve) approve.disabled=true; }
    }
  });
})();
`;
