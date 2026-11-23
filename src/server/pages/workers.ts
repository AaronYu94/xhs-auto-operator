import { workerResultLines, presentWorkerTask } from '../worker-results.ts';
/** 执行分工 own responsibilities; logged-in accounts remain shared resources. */
import { isRecentCheck } from './connection-state.ts';
import { NotFoundError } from '../../core/errors.ts';
import { DUTY_CATALOG, hasSalesAuthorization } from '../../operator/account-duties.ts';
import { getWorker, listWorkers, listWorkerTasks, WORKER_ACTIONS } from '../../operator/workers.ts';
import { queryString, type Reply, type RequestContext } from '../http.ts';
import { dataBody, emptyState, esc, fmtTime, hint, href, pill } from '../render.ts';
import { dealerTz, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

const STATUS: Record<string, string> = { QUEUED: '排队中', RUNNING: '执行中', SUCCEEDED: '已完成', FAILED: '失败' };

export function workersPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  const subLinks = dealer ? `<nav class="sub-links" aria-label="设置分区"><a href="${esc(href('/setup', { dealer: dealer.id }))}">门店信息</a><a class="is-on" href="${esc(href('/workers', { dealer: dealer.id }))}">执行分工</a></nav>` : '';
  const page = (body: string) => renderPage(env, rc, { title: '执行分工', active: 'workers', dealer, dealers, h1: '执行分工', subtitle: dealer?.name ?? '', help: ['为每个分工设置职责和可使用的账号。安排的任务独立记录，生成内容仍需人工审核。'], body: subLinks + body });
  if (!dealer) return page(noDealerBody());
  const workers = listWorkers(ctx, dealer.id);
  const selectedId = rc.params?.id ?? queryString(rc.query, 'worker');
  const selected = selectedId ? getWorker(ctx, selectedId) : null;
  if (selected && selected.dealer_id !== dealer.id) throw new NotFoundError('worker', selected.id);
  const accounts = ctx.db.table('xhs_accounts').findMany({}).filter(a => a.dealer_id === dealer.id && !a.removed_at);
  const accountOptions = accounts.map(a => ({ id: a.id, name: a.nickname, available: a.status === 'active' }));
  const assignments = ctx.db.table('lead_assignments').findMany({ active: true });
  const posts = ctx.db.table('posts').findMany({}).filter(p => p.dealer_id === dealer.id && ['PLANNED', 'DRAFTED', 'CHANGES_REQUIRED'].includes(p.status)).map(p => ({ id: p.id, account_id: p.account_id, name: p.title || p.angle || p.topic }));
  const leads = ctx.db.table('leads').findMany({}).filter(l => l.dealer_id === dealer.id && !l.suppressed && l.stage !== 'LOST').map(l => ({ id: l.id, name: l.username, account_id: assignments.find(a => a.lead_id === l.id)?.account_id ?? null }));
  const historyView = queryString(rc.query, 'view') === 'history';
  const duties = DUTY_CATALOG.map(duty => ({
    id: duty.id,
    name: duty.name,
    description: duty.id === 'sales'
      ? '启用分工后，可使用所选账号评估需求、收取客户回复。门店开启自动跟进后，也可使用这些账号发送符合门店规则的私信。'
      : WORKER_ACTIONS.filter(action => action.duty === duty.id).map(action => action.label).join(' · '),
  }));
  const config = { historyView, timezone: dealerTz(dealer), dealer_id: dealer.id, worker: selected, accounts: accountOptions, duties, actions: WORKER_ACTIONS, posts, leads };
  const url = (id: string) => href(`/workers/${encodeURIComponent(id)}`, { dealer: dealer.id });
  const salesAccounts = accounts.filter(a => a.status === 'active' && hasSalesAuthorization(ctx, a.id));
  const salesSettings = `<section id="sales-authorization" class="sales-authorization" aria-labelledby="sales-authorization-title"><div class="row"><h2 id="sales-authorization-title">销售跟进授权</h2>${hint('选择或新建一个分工，在「编辑与授权」中勾选「销售跟进」与负责账号，然后启用该分工。账号登录和发送条件会在执行时检查。')}</div><p class="small muted">${salesAccounts.length ? `已授权 ${salesAccounts.length} 个账号` : '尚无账号可以执行销售跟进'}</p></section>`;
  const toolbar = `<div class="workers-toolbar"><p class="muted">账号可授权给多个分工，登录与客户记录仍由门店管理。</p>${workers.length ? '<button type="button" class="btn btn-ink" data-worker-create>新建分工</button>' : ''}</div>`;
  const register = workers.length ? `<nav class="workers-register" aria-label="执行分工 列表">${workers.map(w => `<a class="worker-row${selected?.id === w.id ? ' is-selected' : ''}" href="${esc(url(w.id))}"${selected?.id === w.id ? ' aria-current="page"' : ''}><span><strong>${esc(w.name)}</strong><span class="small muted">${esc(w.duties.map(d => DUTY_CATALOG.find(c => c.id === d)?.name ?? d).join(' · ') || '尚未分配职责')}</span></span><span>${pill(w.status === 'active' ? '已启用' : '已暂停', w.status === 'active' ? 'green' : 'neutral')}<span class="small muted">${w.account_ids.length} 个账号资源</span></span></a>`).join('')}</nav>` : `${emptyState('创建第一个分工：为它命名、选择职责，再授权门店账号。任务由你手动发起。')}<div class="worker-empty-actions"><p><a class="link" href="${esc(href('/accounts', { dealer: dealer.id }))}#add-account">连接共享账号 →</a></p><button type="button" class="btn btn-primary" data-worker-create>新建分工</button></div>`;
  let detail = '<section class="worker-detail worker-placeholder"><h2>选择一个分工</h2><p class="muted">查看职责、账号授权与独立的执行记录。</p></section>';
  if (selected) {
    const tasks = listWorkerTasks(ctx, selected.id).filter(t => historyView || ['QUEUED','RUNNING'].includes(t.status));
    const permitted = WORKER_ACTIONS.filter(a => selected.duties.includes(a.duty));
    const grants = accounts.filter(a => selected.account_ids.includes(a.id));
    const usable = grants.filter(a => a.status === 'active');
    detail = `<section class="worker-detail" aria-labelledby="worker-heading"><div class="workers-toolbar"><div><h2 id="worker-heading">${esc(selected.name)}</h2>${selected.forked_from_id ? '<p class="small muted">由其他 分工 复制配置 · 独立任务记录</p>' : ''}</div><div class="row"><button class="btn btn-ghost" type="button" data-worker-edit>编辑与授权</button><button class="btn btn-ghost" type="button" data-worker-fork>复制分工</button><button class="btn btn-ghost" type="button" data-worker-toggle>${selected.status === 'active' ? '暂停' : '启用'}</button></div></div>
      <div class="worker-section"><h3>职责与技能</h3><p>${esc(selected.duties.map(d => DUTY_CATALOG.find(c => c.id === d)?.name ?? d).join(' · ') || '未分配职责')}</p><p class="small muted">可手动执行：${esc(permitted.map(a => a.label).join('、') || '请先分配职责')}</p>${selected.instructions ? `<p class="worker-instructions">${esc(selected.instructions)}</p>` : '<p class="small muted">尚未填写工作说明</p>'}</div>
      <div class="worker-section"><h3>授权账号</h3><p class="small muted">授权表示允许 分工 使用该账号，不代表登录或执行能力已就绪。任务开始前仍会核验。</p>${grants.length ? `<ul class="worker-grants">${grants.map(a => `<li><a class="link" href="${esc(href('/accounts', { dealer: dealer.id }))}#account-${esc(a.id)}">${esc(a.nickname)}</a>${a.status !== 'active' ? pill('账号已暂停', 'amber') : ''}${selected.duties.includes('sales') && selected.status === 'active' && a.status === 'active' && hasSalesAuthorization(ctx, a.id) ? pill('销售跟进已授权', 'green') : ''}${pill(!isRecentCheck(a.auth_checked_at, ctx.clock.now().getTime()) ? a.auth_checked_at ? '登录待复检' : '登录未检测' : a.auth_state === 'authenticated' ? '已登录' : a.auth_state === 'requires_auth' ? '需要登录' : '登录未确认', 'neutral')}</li>`).join('')}</ul>` : '<p class="muted">尚未授权账号，点击「编辑与授权」选择共享账号。</p>'}${accountOptions.some(a => a.available) ? '' : `<p><a class="link" href="${esc(href('/accounts', { dealer: dealer.id }))}#add-account">先连接一个小红书账号 →</a></p>`}</div>
      <div class="worker-section"><div class="workers-toolbar"><h3>手动任务</h3><button class="btn btn-primary" type="button" data-worker-task${selected.status !== 'active' || !permitted.length || !usable.length ? ' disabled' : ''}>执行任务</button></div><p class="small muted">${selected.status !== 'active' ? '分工 已暂停，启用后才能执行任务。' : !usable.length ? '请在「编辑与授权」中选择已启用的账号；执行前仍会检测登录与能力。' : !permitted.length ? '分配职责后才能执行任务。' : '任务由你手动启动，客户跟进按销售授权与门店规则执行。'}</p></div>
      <section class="worker-section" aria-labelledby="worker-history-title"><div class="workers-toolbar"><h3 id="worker-history-title">${historyView ? '工作记录' : '当前任务'} <span class="small muted" data-worker-task-count>${tasks.length}</span></h3><a class="btn btn-ghost" href="${esc(href(`/workers/${encodeURIComponent(selected.id)}`, { dealer: dealer.id, view: historyView ? undefined : 'history' }))}">${historyView ? '返回当前工作' : '查看工作记录'}</a><button type="button" class="btn btn-ghost" data-worker-refresh>刷新记录</button></div><p class="small muted" role="status" data-worker-poll-status></p><div data-worker-history>${tasks.length ? tasks.map(t => `<details class="worker-task" id="task-${esc(t.id)}" data-task-id="${esc(t.id)}"><summary data-worker-control="summary"><span>${esc(WORKER_ACTIONS.find(a => a.id === t.action)?.label ?? t.action)}</span>${pill(STATUS[t.status] ?? t.status, t.status === 'FAILED' ? 'red' : t.status === 'SUCCEEDED' ? 'green' : 'neutral')}<time>${esc(fmtTime(t.created_at, dealerTz(dealer)))}</time></summary><div class="worker-task-body"><p class="small muted">账号：${esc(accounts.find(a => a.id === t.account_id)?.nickname ?? '账号已移除')}</p>${t.error ? `<p class="worker-error">${esc(presentWorkerTask(t).display_error)}</p>` : ''}${t.status === 'SUCCEEDED' || Object.keys(t.output ?? {}).length ? `${workerResultLines(t.action, t.output).map(line => `<p>${esc(line)}</p>`).join('')}` : '<p class="muted">尚无执行结果</p>'}${t.workflow_run_id ? `<a class="link" data-worker-control="workflow" href="${esc(href(`/system/runs/${encodeURIComponent(t.workflow_run_id)}`, { dealer: dealer.id }))}">查看执行明细</a>` : ''}${t.status === 'FAILED' ? `<button type="button" class="btn btn-ghost" data-worker-control="retry" data-worker-retry="${esc(t.id)}"${selected.status !== 'active' ? ' disabled' : ''}>重新执行</button>` : ''}</div></details>`).join('') : '<p class="muted worker-empty">当前没有任务。已结束的工作可在工作记录中查看。</p>'}</div></section></section>`;
  }
  return page(`<div class="workers" data-workers="${dataBody(config)}">${salesSettings}${workers.length ? toolbar : ''}<p class="worker-error" role="alert" data-worker-error></p><div class="workers-layout">${register}${workers.length ? detail : ''}</div></div>`);
}
