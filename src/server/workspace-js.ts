import { LEAD_FILTERS_JS } from './lead-filters-js.ts';
import { readFileSync } from 'node:fs';
/** UI-only enhancements. API calls, payload collection and business transitions remain in assets.ts. */
export const WORKSPACE_JS = String.raw`
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
${LEAD_FILTERS_JS}
  // A 「?」 bubble opens beside its mark; wherever that mark sits, the bubble is moved back inside the screen.
  document.addEventListener('toggle', event => {
    const hint = event.target;
    if (!(hint instanceof HTMLDetailsElement) || !hint.classList.contains('hint') || !hint.open) return;
    const body = hint.querySelector('.hint-body');
    if (!body) return;
    body.style.translate = '';
    const box = body.getBoundingClientRect(), edge = 12, width = document.documentElement.clientWidth;
    const shift = box.left < edge ? edge - box.left : box.right > width - edge ? width - edge - box.right : 0;
    if (shift) body.style.translate = Math.round(shift) + 'px 0';
  }, true);
  const connectionIndicator = document.querySelector('.connection-indicator');
  document.addEventListener('click', event => { if (connectionIndicator && !connectionIndicator.contains(event.target)) connectionIndicator.open = false; });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && connectionIndicator?.open) { connectionIndicator.open = false; connectionIndicator.querySelector('summary').focus(); } });
  // Broken remote avatars must reveal their existing neutral fallback, never a broken-image glyph.
  const failedAvatar = img => { if(img.matches('.avatar img,.acct-avatar img')) { img.hidden=true; img.removeAttribute('src'); } };
  document.addEventListener('error', event => { if(event.target instanceof HTMLImageElement)failedAvatar(event.target); }, true);
  document.querySelectorAll('.avatar img,.acct-avatar img').forEach(img=>{if(img.complete&&!img.naturalWidth)failedAvatar(img);});
  document.querySelectorAll('[data-image-preview] img').forEach(img => {
    const failed = () => { const wrap = img.closest('[data-image-preview]'); if (!wrap) return; img.remove(); wrap.classList.add('is-empty'); const fallback=wrap.querySelector('[data-image-fallback]');if(fallback)fallback.hidden = false; };
    img.addEventListener('error', failed);
    if (img.complete && !img.naturalWidth) failed();
  });
  document.querySelectorAll('[data-settings-panel]').forEach(panel => {
    const view = panel.querySelector('[data-settings-view]');
    const editor = panel.querySelector('[data-settings-editor]');
    const edit = panel.querySelector('[data-settings-edit]');
    const form = editor.querySelector('form');
    edit.addEventListener('click', () => {
      view.hidden = true; editor.hidden = false; edit.setAttribute('aria-expanded', 'true');
      form.querySelector('input,select,textarea')?.focus();
    });
    panel.querySelector('[data-settings-cancel]').addEventListener('click', () => {
      if (form.querySelector('[type=submit]')?.disabled) return;
      form.reset();
      form.querySelectorAll('input,select,textarea').forEach(clearError);
      editor.hidden = true; view.hidden = false; edit.setAttribute('aria-expanded', 'false'); edit.focus();
    });
  });
  let fieldId = 0;
  const fieldSelector = 'input:not([type=hidden]),textarea,select';
  function clearError(field) {
    if (field.dataset.uiValidity) { field.setCustomValidity(''); delete field.dataset.uiValidity; }
    field.removeAttribute('aria-invalid');
    const id = field.id + '-error';
    document.getElementById(id)?.remove();
    const rest = (field.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== id);
    if (rest.length) field.setAttribute('aria-describedby', rest.join(' ')); else field.removeAttribute('aria-describedby');
  }
  function fieldError(field) {
    if (!field.id) field.id = 'control-' + (++fieldId);
    if (!field.hasAttribute('aria-label') && field.labels?.length) {
      const label = field.labels[0].cloneNode(true);
      label.querySelectorAll('input,select,textarea,.hint,.field-error').forEach(node => node.remove());
      if (label.textContent.trim()) field.setAttribute('aria-label', label.textContent.trim());
    }
    const id = field.id + '-error';
    let error = $(id);
    if (!error) { error = document.createElement('span'); error.id = id; error.className = 'field-error'; field.insertAdjacentElement('afterend', error); }
    error.textContent = field.validity.valueMissing || field.dataset.uiValidity ? '请填写此项，不能只输入空格。' : field.validationMessage;
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', [...new Set((field.getAttribute('aria-describedby') || '').split(' ').filter(Boolean).concat(id))].join(' '));
  }
  function validate(root) {
    if (!root) return true;
    let first = null;
    for (const field of root.querySelectorAll(fieldSelector)) {
      if (field.disabled || field.readOnly) continue;
      if (field.required && field.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea') && !field.value.trim()) {
        field.dataset.uiValidity = 'required'; field.setCustomValidity('请填写此项，不能只输入空格。');
      }
      if (!field.checkValidity()) { fieldError(field); first ||= field; }
    }
    if (first) first.focus();
    return !first;
  }
  document.addEventListener('invalid', event => {
    if (!event.target.matches(fieldSelector)) return;
    event.preventDefault(); fieldError(event.target);
    const root = event.target.form || event.target.closest('.inline-form,.stack');
    setTimeout(() => root?.querySelector(':invalid')?.focus());
  }, true);
  document.addEventListener('input', event => { if (event.target.matches(fieldSelector)) clearError(event.target); });
  document.addEventListener('change', event => { if (event.target.matches(fieldSelector)) clearError(event.target); });
  document.addEventListener('submit', event => {
    if (!event.target.matches('form[data-api]')) return;
    if (!validate(event.target)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    const root = button.dataset.form ? document.querySelector(button.dataset.form) : button.form?.matches('[data-api]') && button.type === 'submit' ? button.form : null;
    if (root && !validate(root)) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  const contentPane = document.querySelector('.content');
  const listKey = 'steer-list-scroll:' + location.pathname + location.search;
  const listPage = ['/leads', '/vehicles'].includes(location.pathname);
  if (listPage && contentPane) {
    try { contentPane.scrollTop = Number(sessionStorage.getItem(listKey)) || 0; } catch {}
    document.addEventListener('click', event => {
      if (event.target.closest('a[href]')) try { sessionStorage.setItem(listKey, String(contentPane.scrollTop)); } catch {}
    });
  }
  function openAnchor() {
    let id; try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
    const target = document.getElementById(id);
    if (!target) return;
    for (let node = target; node; node = node.parentElement) if (node instanceof HTMLDetailsElement) node.open = true;
    target.scrollIntoView({ block: 'start' });
  }
  window.addEventListener('hashchange', openAnchor);
  if (location.hash) openAnchor();
  function syncFaq(form) {
    const output = form.querySelector('input[name=faqs][data-type=json]');
    if (!output) return;
    const questions = [...form.querySelectorAll('[data-vehicle-faq-question]')];
    const answers = [...form.querySelectorAll('[data-vehicle-faq-answer]')];
    output.value = JSON.stringify(questions.map((field, i) => ({ question: field.value, answer: answers[i]?.value || '' })).filter(row => row.question.trim() || row.answer.trim()));
  }
  document.addEventListener('input', event => { if (event.target.matches('[data-vehicle-faq-question],[data-vehicle-faq-answer]') && event.target.form) syncFaq(event.target.form); });
  document.addEventListener('submit', event => { if (event.target instanceof HTMLFormElement) syncFaq(event.target); }, true);
  document.querySelectorAll('.table-wrap').forEach(table => { table.tabIndex = 0; table.setAttribute('role', 'region'); table.setAttribute('aria-label', '数据表格，可横向滚动'); });
  document.querySelectorAll('.nav-item').forEach(link => {
    const label = link.querySelector('.nav-label')?.textContent?.trim();
    if (label) { link.setAttribute('aria-label', label); link.title = label; }
  });
  document.querySelectorAll('[data-nav-section]').forEach(group => {
    const key = 'st_nav_' + group.dataset.navSection;
    if (!document.body.classList.contains('is-rail')) try { group.open = localStorage.getItem(key) !== '0'; } catch {}
    group.querySelector('summary').addEventListener('click', event => {
      event.preventDefault(); group.open = !group.open;
      try { localStorage.setItem(key, group.open ? '1' : '0'); } catch {}
    });
  });
  function syncRail() {
    const collapsed = document.body.classList.contains('is-rail');
    document.querySelectorAll('[data-action=rail]').forEach(button => {
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute('aria-label', collapsed ? '展开导航' : '收起导航');
      button.title = collapsed ? '展开导航' : '收起导航';
    });
    document.querySelectorAll('.nav-business').forEach(group => {
      if (collapsed && !group.hasAttribute('data-rail-open')) {
        group.dataset.railOpen = String(group.open);
        group.open = true;
      } else if (!collapsed && group.hasAttribute('data-rail-open')) {
        group.open = group.dataset.railOpen === 'true';
        delete group.dataset.railOpen;
      }
    });
  }
  syncRail();
  new MutationObserver(syncRail).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  const navScroll = document.querySelector('.nav');
  navScroll?.addEventListener('scroll', () => { try { sessionStorage.setItem('st_nav_scroll', String(navScroll.scrollTop)); } catch {} });
  const sidebar = document.querySelector('.sidebar');
  const navToggle = document.querySelector('[data-action=mobile-nav]');
  function closeNav() { if (!sidebar) return; const wasOpen = sidebar.classList.contains('mobile-open'); sidebar.classList.remove('mobile-open'); navToggle?.setAttribute('aria-expanded', 'false'); if (wasOpen) navToggle?.focus(); }
  document.addEventListener('click', event => {
    if (event.target.closest('[data-action=mobile-nav]')) { const open = sidebar.classList.toggle('mobile-open'); navToggle.setAttribute('aria-expanded', String(open)); }
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !$('modal')) closeNav();
    const group = event.target.closest('.view-tabs,.tabs,.settings-nav,.msg-tabs,.im-tabs');
    if (!group || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
    const controls = [...group.querySelectorAll('a[href],button:not(:disabled)')];
    const index = controls.indexOf(event.target); if (index < 0) return;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + controls.length) % controls.length;
    event.preventDefault(); controls[next].focus();
  });
  const workspace = document.querySelector('.account-workspace');
  if (!workspace) return;
  const authStateKey = (rows, now) => JSON.stringify(rows.map(([id,state,checked]) => {
    const elapsed = now - Date.parse(checked);
    return [id,state,!checked ? 'unchecked' : Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 900000 ? 'recent' : 'stale'];
  }));
  const initialAuthKey = authStateKey(JSON.parse(workspace.dataset.authSnapshot), Number(workspace.dataset.authRenderedAt) || Date.now());
  let authBusy = false;
  async function pollAccountState() {
    if (authBusy || document.hidden || document.querySelector('#modal,dialog[open],[data-busy="1"]') || document.activeElement?.matches('input,textarea,select') || document.querySelector('#account-search')?.value || [...document.querySelectorAll('#account-state,#account-type')].some(select => select.selectedIndex > 0)) return;
    authBusy = true;
    try {
      const response = await fetch('/api/accounts?dealer=' + encodeURIComponent(workspace.dataset.dealer), {signal:AbortSignal.timeout(15000)});
      if (!response.ok) return;
      const data = await response.json();
      const snapshot = authStateKey(data.sessions.map(s => [s.account_id,s.auth_state,s.auth_checked_at]),Date.now());
      const previous = initialAuthKey;
      let notice = document.querySelector('[data-account-update]');
      if (snapshot !== previous && !notice) {
        notice = document.createElement('p'); notice.className = 'small muted'; notice.dataset.accountUpdate = ''; notice.setAttribute('role','status');
        notice.append(document.createTextNode('账号连接状态已更新。'));
        const link = document.createElement('button'); link.type = 'button'; link.className = 'btn btn-ghost btn-sm'; link.textContent = '查看最新状态'; link.addEventListener('click',()=>location.reload()); notice.append(link); workspace.insertAdjacentElement('beforebegin',notice); syncMode();
      } else if (snapshot === previous) notice?.remove();
    } catch {} finally { authBusy = false; }
  }
  let authTimer = setInterval(pollAccountState,30000);
  addEventListener('pagehide', () => clearInterval(authTimer));
  addEventListener('pageshow', event => { if (event.persisted) { clearInterval(authTimer); authTimer = setInterval(pollAccountState,30000); } });
  const inspector = workspace.querySelector('.account-inspector');
  const panels = [...workspace.querySelectorAll('[data-account-panel]')];
  const rows = [...workspace.querySelectorAll('[data-account-row]')];
  const openers = [...workspace.querySelectorAll('[data-account-open]')];
  const media = matchMedia('(max-width:900px)');
  let selected = null;
  function syncMode() {
    const modal = !inspector.hidden && media.matches;
    for (const node of document.querySelectorAll('.account-register,.topbar,.sidebar,.workspace-status,.content > :not(.account-workspace),.account-add,[data-account-update]')) {
      // The shared business-page wrapper may contain the inspector: never inert the dialog's ancestors.
      if (node.contains(inspector)) {
        if (node.hasAttribute('data-account-inert')) { node.inert = node.dataset.accountInert === 'true'; delete node.dataset.accountInert; }
        continue;
      }
      if (modal && !node.hasAttribute('data-account-inert')) { node.dataset.accountInert = String(node.inert); node.inert = true; }
      if (!modal && node.hasAttribute('data-account-inert')) { node.inert = node.dataset.accountInert === 'true'; delete node.dataset.accountInert; }
    }
    if (modal) { inspector.setAttribute('role', 'dialog'); inspector.setAttribute('aria-modal', 'true'); }
    else { inspector.removeAttribute('role'); inspector.removeAttribute('aria-modal'); }
  }
  function closeAccount(restore = true) {
    const prior = selected; selected = null; inspector.hidden = true; workspace.classList.remove('has-inspector');
    panels.forEach(panel => panel.hidden = true); openers.forEach(button => button.setAttribute('aria-expanded','false')); rows.forEach(row => row.classList.remove('is-selected'));
    syncMode();
    if (location.hash.startsWith('#account-')) history.replaceState(null,'',location.pathname + location.search);
    if (restore) openers.find(button => button.dataset.accountOpen === prior)?.focus({preventScroll:true});
  }
  function openAccount(id) {
    if (!panels.some(panel => panel.dataset.accountPanel === id)) return;
    selected = id; inspector.hidden = false; workspace.classList.add('has-inspector');
    panels.forEach(panel => panel.hidden = panel.dataset.accountPanel !== id);
    openers.forEach(button => button.setAttribute('aria-expanded',String(button.dataset.accountOpen === id)));
    rows.forEach(row => row.classList.toggle('is-selected',row.dataset.accountRow === id));
    syncMode(); history.replaceState(null,'',location.pathname + location.search + '#account-' + encodeURIComponent(id));
    if (media.matches) inspector.querySelector('[data-action=account-close]').focus();
  }
  let initial = null;
  try { if (location.hash.startsWith('#account-')) initial = decodeURIComponent(location.hash.slice(9)); } catch { /* Ignore malformed URL fragments. */ }
  closeAccount(false); if (initial) openAccount(initial);
  function filterAccounts() {
    const query = $('account-search').value.trim().toLowerCase(),state = $('account-state').value,type = $('account-type').value;
    let count = 0;
    for (const row of rows) {
      row.hidden = !(row.dataset.accountName.toLowerCase().includes(query) && (!type || row.dataset.accountType === type) && (state === 'all' || (state === 'paused' ? row.dataset.accountPaused === 'true' : row.dataset.accountAttention === 'true')));
      if (!row.hidden) count++;
      if (row.hidden && row.dataset.accountRow === selected) closeAccount(false);
    }
    $('account-empty').hidden = count > 0; $('account-results').textContent = '显示 ' + count + ' / ' + rows.length + ' 个账号';
  }
  $('account-search').addEventListener('input',filterAccounts);
  $('account-state').addEventListener('change',filterAccounts);
  $('account-type').addEventListener('change',filterAccounts);
  function openAdd() { const details = document.querySelector('.account-add'); if (details) details.open = true; $('add-account')?.querySelector('input')?.focus(); }
  document.addEventListener('click',event => {
    const opener = event.target.closest('[data-account-open]'); if (opener) openAccount(opener.dataset.accountOpen);
    if (event.target.closest('[data-action=account-close]')) closeAccount();
    if (event.target.closest('[data-action=account-reset]')) { $('account-search').value='';$('account-state').value='all';$('account-type').value='';filterAccounts();$('account-search').focus(); }
    if (event.target.closest('a[href="#add-account"]')) { event.preventDefault();openAdd(); }
  });
  if (location.hash === '#add-account') openAdd();
  media.addEventListener('change',()=>{syncMode();if (!inspector.hidden && media.matches) inspector.querySelector('[data-action=account-close]').focus();});
  inspector.addEventListener('keydown',event => {
    if ($('modal')) return;
    if (event.key==='Escape') { event.preventDefault(); closeAccount(); return; }
    if (event.key!=='Tab' || !media.matches) return;
    const controls=[...inspector.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary')].filter(node=>node.getClientRects().length);
    const first=controls[0],last=controls[controls.length-1];
    if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
    else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
  });
})();
` + readFileSync(new URL('./function-icons.js', import.meta.url), 'utf8');
