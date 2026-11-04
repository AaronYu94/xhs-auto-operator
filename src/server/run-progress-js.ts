/** Read-only fragment updates: never navigate or replace the surrounding workspace. */
export const RUN_PROGRESS_JS = String.raw`(() => {
  const root = document.querySelector('[data-run-progress]');
  if (!root || root.dataset.running !== 'true') return;
  const status = root.querySelector('[data-run-sync-status]');
  const cancelFeedback = root.querySelector('[data-run-cancel-feedback]');
  let timer, request, disposed = false, generation = 0, cancelling = false, accepted = false;
  const cancelGroup = () => root.querySelector('[data-run-cancel]');
  const runHeading = () => root.querySelector('.run-headline');
  function setConfirmation(group, open) {
    const trigger = group.querySelector('[data-run-cancel-open]');
    const panel = group.querySelector('[data-run-cancel-confirm]');
    panel.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    (open ? panel.querySelector('[data-run-cancel-keep]') : trigger).focus();
  }
  function refreshNow() {
    generation++;
    clearTimeout(timer);
    request?.abort();
    if (root.dataset.running === 'true') void refresh();
  }
  root.addEventListener('keydown', event => {
    const panel = event.target.closest('[data-run-cancel-confirm]');
    if (event.key !== 'Escape' || !panel || panel.hidden) return;
    event.preventDefault();
    setConfirmation(panel.closest('[data-run-cancel]'), false);
  });
  root.addEventListener('click', async event => {
    const group = event.target.closest('[data-run-cancel]');
    const button = event.target.closest('button');
    if (!group || !button || cancelling || accepted) return;
    if (button.matches('[data-run-cancel-open],[data-run-cancel-keep]')) {
      setConfirmation(group, button.matches('[data-run-cancel-open]'));
      return;
    }
    const panel = group.querySelector('[data-run-cancel-confirm]');
    if (!button.matches('[data-run-cancel-submit]') || panel.hidden) return;
    cancelling = true;
    runHeading()?.focus({preventScroll:true});
    panel.hidden = true;
    const trigger = group.querySelector('[data-run-cancel-open]');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.disabled = true;
    cancelFeedback.textContent = '正在提交取消请求…';
    try {
      const response = await fetch(group.dataset.runCancel, {
        method:'POST', credentials:'same-origin', signal:AbortSignal.timeout(15000),
        headers:{'content-type':'application/json','x-console-request':'1'},
        body:JSON.stringify({reason:'运营取消'}),
      });
      const data = await response.json();
      if (!response.ok) {
        cancelFeedback.textContent = data.error?.message || '未能确认取消请求，请重试。';
        return;
      }
      accepted = true;
      cancelFeedback.textContent = response.status === 202 && data.cancellation?.requested_at
        ? '取消请求已提交。Rovi 将在可安全停止时结束本次执行。'
        : '取消请求已提交，正在更新执行记录。';
    } catch {
      cancelFeedback.textContent = '未能确认取消请求，正在重新读取记录。';
    } finally {
      cancelling = false;
      if (!accepted) trigger.disabled = false;
      refreshNow();
    }
  });
  const blocked = () => cancelling || Boolean(root.querySelector('[aria-busy="true"],[data-armed="1"]')) || document.hidden || document.querySelector('#modal,dialog[open],[data-busy="1"]')
    || document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')
    || Boolean(window.getSelection()?.toString());
  // Reconcile in place so disclosures, focus and nested scroll containers keep their DOM identity.
  function patch(target, source) {
    // Keep the open confirmation intact while refreshing the rest of an eligible run.
    if (target.nodeType === 1 && target.dataset?.runCancel && target.dataset.runCancel === source.dataset?.runCancel
      && (accepted || target.querySelector('[data-run-cancel-confirm]:not([hidden])'))) return true;
    if (target.nodeType !== source.nodeType || target.nodeName !== source.nodeName) {
      if (target.contains?.(document.activeElement)) return false;
      target.replaceWith(source.cloneNode(true)); return true;
    }
    if (target.nodeType !== 1) { if (target.nodeValue !== source.nodeValue) target.nodeValue = source.nodeValue; return true; }
    for (const attr of [...target.attributes]) if (!(target.tagName === 'DETAILS' && attr.name === 'open') && !source.hasAttribute(attr.name)) target.removeAttribute(attr.name);
    for (const attr of [...source.attributes]) if (!(target.tagName === 'DETAILS' && attr.name === 'open') && target.getAttribute(attr.name) !== attr.value) target.setAttribute(attr.name,attr.value);
    let complete = true;
    const previous = [...target.childNodes], incoming = [...source.childNodes];
    for (let i = 0; i < Math.max(previous.length,incoming.length); i++) {
      if (!previous[i]) target.append(incoming[i].cloneNode(true));
      else if (!incoming[i]) { if (previous[i].contains?.(document.activeElement)) complete = false; else previous[i].remove(); }
      else if (!patch(previous[i],incoming[i])) complete = false;
    }
    return complete;
  }
  async function refresh() {
    if (disposed) return;
    const current = generation;
    try {
      if (blocked()) return;
      const controller = new AbortController(); request = controller;
      const timeout = setTimeout(() => controller.abort(), 15000);
      let response, html;
      try {
        response = await fetch(location.href, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal });
        if (!response.ok || response.redirected) throw new Error('read failed');
        html = await response.text();
      } finally { clearTimeout(timeout); if (request === controller) request = null; }
      if (disposed || current !== generation || blocked()) return;
      const next = new DOMParser().parseFromString(html, 'text/html').querySelector('[data-run-progress]');
      if (!next || next.dataset.runProgress !== root.dataset.runProgress) throw new Error('wrong run');
      const group = cancelGroup();
      const nextGroup = next.querySelector('[data-run-cancel]');
      if (group && !nextGroup && group.contains(document.activeElement)) runHeading()?.focus({preventScroll:true});
      const savedFeedback = next.querySelector('[data-run-cancel-feedback]')?.textContent;
      if (cancelFeedback && (savedFeedback || accepted && !nextGroup || next.dataset.running !== 'true')) {
        cancelFeedback.textContent = savedFeedback || '';
      }
      const scroll = [];
      for (let node = root.parentElement; node; node = node.parentElement) scroll.push([node,node.scrollTop,node.scrollLeft]);
      let complete = true;
      for (const region of root.querySelectorAll('[data-run-region]')) {
        const replacement = next.querySelector('[data-run-region="' + region.dataset.runRegion + '"]');
        if (!replacement) throw new Error('missing region');
        for (const node of region.querySelectorAll('*')) if (node.scrollTop || node.scrollLeft) scroll.push([node,node.scrollTop,node.scrollLeft]);
        if (!patch(region,replacement)) complete = false;
      }
      for (const [node,top,left] of scroll) { node.scrollTop = top; node.scrollLeft = left; }
      if (complete) root.dataset.running = next.dataset.running;
      status.textContent = '';
    } catch {
      if (!disposed && current === generation) status.textContent = '暂时无法更新进度，已保留当前内容，将自动重试。';
    } finally {
      if (!disposed && current === generation && root.dataset.running === 'true') timer = setTimeout(refresh, 5000);
    }
  }
  timer = setTimeout(refresh, 5000);
  addEventListener('pagehide', () => { disposed = true; generation++; clearTimeout(timer); request?.abort(); });
  addEventListener('pageshow', event => { if (!event.persisted) return; disposed = false; if (root.dataset.running === 'true') refresh(); });
})();`;
