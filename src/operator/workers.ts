import type { AppContext } from '../app/context.ts';
import type { WorkerRecord, WorkerTask, AccountDuty } from '../core/types.ts';
import { PolicyError, ValidationError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import { parseDuties } from './account-duties.ts';
import { WorkflowEngine, WorkflowStepCancelled } from './workflow-engine.ts';
import { runXhsResearch } from '../skills/research/xhs-research/index.ts';
import { runDiscovery } from '../skills/acquisition/lead-discovery/index.ts';
import { learnAccountVoice } from '../skills/content/account-voice/index.ts';
import { generatePost } from '../skills/content/post-generation/index.ts';
import { qualifyLead } from '../skills/sales/qualification/index.ts';
import { prepareWorkerDiscoveryFollowup } from '../skills/sales/start-followup.ts';
import type { XhsAuthApi, XhsProvider } from '../providers/xhs/types.ts';

export type Worker = WorkerRecord & { account_ids: string[] };
export type { WorkerTask } from '../core/types.ts';
export const WORKER_ACTIONS = [
  { id: 'research', label: '研究公开内容', duty: 'discovery', skill: 'xhs-research', input_label: null },
  { id: 'discovery', label: '发现购车线索', duty: 'discovery', skill: 'lead-discovery', input_label: null },
  { id: 'voice', label: '学习账号风格', duty: 'content', skill: 'account-voice', input_label: null },
  { id: 'draft', label: '生成内容草稿', duty: 'content', skill: 'post-generation', input_label: '选择已有内容' },
  { id: 'qualification', label: '评估客户需求', duty: 'sales', skill: 'qualification', input_label: '选择已有客户' },
] as const;
const invalid = (field: string, message: string): never => { throw new ValidationError(field, message); };
function object(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return invalid('body', '需要对象');
  return raw as Record<string, unknown>;
}
function text(value: unknown, field: string, max: number, empty = false): string {
  if (typeof value !== 'string' || value.length > max || (!empty && !value.trim())) return invalid(field, `请输入有效文本（最多 ${max} 字符）`);
  return value.trim();
}
function grants(ctx: AppContext, dealerId: string, raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.some(id => typeof id !== 'string') || raw.length > 100) return invalid('account_ids', '请选择有效账号');
  const ids = [...new Set(raw)] as string[];
  for (const id of ids) {
    const account = ctx.db.table('xhs_accounts').require(id);
    if (account.dealer_id !== dealerId || account.removed_at) throw new PolicyError('worker_account_scope', '只能授权本门店未移除的账号');
  }
  return ids;
}
export function getWorker(ctx: AppContext, id: string): Worker {
  const row = ctx.db.table('workers').require(id);
  return { ...row, account_ids: ctx.db.table('worker_account_grants').findMany({ worker_id: id }).map(g => g.account_id) };
}
export function listWorkers(ctx: AppContext, dealerId: string): Worker[] {
  ctx.db.table('dealers').require(dealerId);
  return ctx.db.table('workers').findMany({ dealer_id: dealerId }, { orderBy: 'created_at ASC' }).map(w => getWorker(ctx, w.id));
}
function replaceGrants(ctx: AppContext, id: string, ids: string[]): void {
  for (const row of ctx.db.table('worker_account_grants').findMany({ worker_id: id })) ctx.db.table('worker_account_grants').delete(row.id);
  for (const accountId of ids) ctx.db.table('worker_account_grants').insert({ id: newId('wgr'), worker_id: id, account_id: accountId, created_at: ctx.clock.iso() });
}
export function createWorker(ctx: AppContext, dealerId: string, raw: unknown, actor: string): Worker {
  ctx.db.table('dealers').require(dealerId);
  const body = object(raw);
  const name = text(body.name, 'name', 80);
  const instructions = text(body.instructions ?? '', 'instructions', 8000, true);
  const duties = parseDuties(body.duties ?? []);
  const ids = grants(ctx, dealerId, body.account_ids ?? []);
  const status = body.status ?? 'paused';
  if (status !== 'active' && status !== 'paused') return invalid('status', '无效状态');
  return ctx.db.tx(() => {
    const row = ctx.db.table('workers').insert({ id: newId('wrk'), dealer_id: dealerId, name, instructions, duties, status, forked_from_id: null, created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    replaceGrants(ctx, row.id, ids);
    ctx.audit.event({ actor, action: 'worker.created', entity_type: 'worker', entity_id: row.id, details: { dealer_id: dealerId, duties, account_ids: ids, status } });
    return getWorker(ctx, row.id);
  });
}
export function updateWorker(ctx: AppContext, id: string, raw: unknown, actor: string): Worker {
  const current = getWorker(ctx, id), body = object(raw);
  const patch: Partial<WorkerRecord> = {};
  if ('name' in body) patch.name = text(body.name, 'name', 80);
  if ('instructions' in body) patch.instructions = text(body.instructions, 'instructions', 8000, true);
  if ('duties' in body) patch.duties = parseDuties(body.duties);
  if ('status' in body) {
    if (body.status !== 'active' && body.status !== 'paused') return invalid('status', '无效状态');
    patch.status = body.status;
  }
  const ids = 'account_ids' in body ? grants(ctx, current.dealer_id, body.account_ids) : null;
  return ctx.db.tx(() => {
    ctx.db.table('workers').update(id, patch);
    if (ids) replaceGrants(ctx, id, ids);
    ctx.audit.event({ actor, action: 'worker.updated', entity_type: 'worker', entity_id: id, details: { ...patch, ...(ids ? { account_ids: ids } : {}) } });
    return getWorker(ctx, id);
  });
}
export function forkWorker(ctx: AppContext, id: string, raw: unknown, actor: string): Worker {
  const source = getWorker(ctx, id), body = object(raw);
  return ctx.db.tx(() => {
    const copy = createWorker(ctx, source.dealer_id, { name: body.name ?? `${source.name} 副本`, instructions: source.instructions, duties: source.duties, account_ids: body.account_ids ?? source.account_ids, status: 'paused' }, actor);
    ctx.db.table('workers').update(copy.id, { forked_from_id: source.id });
    ctx.audit.event({ actor, action: 'worker.forked', entity_type: 'worker', entity_id: copy.id, details: { source_id: id } });
    return getWorker(ctx, copy.id);
  });
}
export function listWorkerTasks(ctx: AppContext, workerId: string): WorkerTask[] {
  getWorker(ctx, workerId);
  return ctx.db.table('worker_tasks').findMany({ worker_id: workerId }, { orderBy: 'created_at DESC', limit: 100 });
}
export function assertWorkerTask(ctx: AppContext, task: Pick<WorkerTask, 'worker_id' | 'account_id' | 'action' | 'target_id'>): Worker {
  const worker = getWorker(ctx, task.worker_id);
  const action = WORKER_ACTIONS.find(a => a.id === task.action);
  if (!action) return invalid('action', '不支持的任务');
  if (worker.status !== 'active') throw new PolicyError('worker_paused', '请先启用 Worker');
  if (!worker.duties.includes(action.duty)) throw new PolicyError('worker_duty_required', 'Worker 未获此职责');
  if (!worker.account_ids.includes(task.account_id)) throw new PolicyError('worker_account_scope', '此账号未授权给 Worker');
  const account = ctx.db.table('xhs_accounts').require(task.account_id);
  if (account.dealer_id !== worker.dealer_id || account.removed_at || account.status !== 'active') throw new PolicyError('worker_account_unavailable', '账号已停用、移除或不属于本门店');
  if (task.action === 'draft') {
    const post = ctx.db.table('posts').require(task.target_id ?? '');
    if (post.dealer_id !== worker.dealer_id || post.account_id !== account.id) throw new PolicyError('worker_target_scope', '内容必须属于所选账号和门店');
    if (!['PLANNED', 'DRAFTED', 'CHANGES_REQUIRED'].includes(post.status)) throw new PolicyError('worker_post_status', '只能生成待起草的内容');
  } else if (task.action === 'qualification') {
    const lead = ctx.db.table('leads').require(task.target_id ?? '');
    const assignment = ctx.db.table('lead_assignments').findOne({ lead_id: lead.id, active: true });
    if (lead.dealer_id !== worker.dealer_id || (assignment && assignment.account_id !== account.id)) throw new PolicyError('worker_target_scope', '客户必须属于本门店且由所选账号负责');
  } else if (task.target_id) return invalid('target_id', '此任务不接受目标');
  return worker;
}

/** Explicit allowlist; no auth mutation, message, publish, notification-read or future provider methods leak through. */
export function scopedWorkerProvider(ctx: AppContext, task: WorkerTask): XhsProvider {
  const source = ctx.xhs;
  const check = (requested?: string | null) => {
    assertWorkerTask(ctx, task);
    const account = ctx.db.table('xhs_accounts').require(task.account_id);
    if (source.mode === 'live' && (source.endpointInfo ? source.endpointInfo(task.account_id).source === 'none' : !account.mcp_endpoint_url)) throw new PolicyError('worker_account_endpoint_required', '所选账号没有独立连接，请先完成账号登录环境配置');
    if (requested && requested !== task.account_id) throw new PolicyError('worker_account_scope', '任务只能使用明确选择的账号');
  };
  const read = async <T>(id: string | null | undefined, fn: () => Promise<T>): Promise<T> => { check(id); const result = await fn(); check(id); return result; };
  const deny = async (): Promise<never> => { throw new PolicyError('worker_external_write_denied', 'Worker V1 不允许发送、发布或修改平台状态'); };
  const provider: XhsProvider = {
    name: source.name, mode: source.mode,
    capabilities: id => read(id, async () => {
      const report = await source.capabilities(task.account_id);
      const capabilities = { ...report.capabilities };
      for (const key of Object.keys(capabilities) as (keyof typeof capabilities)[]) {
        if (!['search_public_content', 'read_public_post', 'read_public_comments', 'read_public_profile', 'read_engagement'].includes(key)) capabilities[key] = { ...capabilities[key], status: 'UNAVAILABLE', reason: 'Worker 只允许公开读取' };
      }
      return { ...report, account_id: task.account_id, capabilities };
    }),
    searchNotes: (q, opts, id) => read(id, () => source.searchNotes(q, opts, task.account_id)),
    getNote: (ref, id) => read(id, () => source.getNote(ref, task.account_id)),
    getComments: (ref, opts, id) => read(id, () => source.getComments(ref, opts, task.account_id)),
    getUserProfile: (ref, id) => read(id, () => source.getUserProfile(ref, task.account_id)),
    getEngagement: (id, note) => read(id, () => source.getEngagement(task.account_id, note)),
    publishNote: deny, replyToComment: deny, sendMessage: deny, listInboundMessages: deny,
    replyToNotification: deny, likeNotificationComment: deny, listNotifications: deny,
  };
  if (source.getNoteWithComments) provider.getNoteWithComments = (ref, opts, id) => read(id, () => source.getNoteWithComments!(ref, opts, task.account_id));
  const auth = source.auth;
  if (auth) {
    const scopedAuth: XhsAuthApi = {
      status: (id, options) => read(id, () => auth.status(task.account_id, options)),
      loginQrcode: deny,
      logout: deny,
    };
    const profile = auth.profile?.bind(auth);
    if (profile) scopedAuth.profile = id => read(id, () => profile(task.account_id));
    Object.defineProperty(provider, 'auth', { value: scopedAuth });
  }
  if (source.endpointInfo) provider.endpointInfo = id => { check(id); return source.endpointInfo!(task.account_id); };
  return provider;
}

interface InstructionDelivery { llm_calls: number; decision_calls: number }
function scopedContext(ctx: AppContext, task: WorkerTask, delivery: InstructionDelivery): AppContext {
  const worker = assertWorkerTask(ctx, task);
  const assert = (duty?: string, accountId?: string) => {
    const current = assertWorkerTask(ctx, task);
    if ((duty && !current.duties.includes(duty as AccountDuty)) || (accountId && accountId !== task.account_id)) throw new PolicyError('worker_scope', '任务超出 Worker 授权');
  };
  // Every local mutation rechecks live authorization too (including after a swallowed provider/LLM failure).
  const db = new Proxy(ctx.db, { get(target, key) {
    if (key === 'table') return (name: Parameters<typeof ctx.db.table>[0]) => {
      const table = target.table(name);
      return new Proxy(table, { get(t, k) {
        const member = Reflect.get(t, k, t);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]) => { if (['insert', 'insertMany', 'update', 'setNull', 'delete'].includes(String(k))) assert(); return member.apply(t, args); };
      } });
    };
    if (key === 'tx') return <T>(fn: () => T) => { assert(); return target.tx(fn); };
    if (key === 'run') return (...args: Parameters<typeof target.run>) => { assert(); return target.run(...args); };
    const member = Reflect.get(target, key, target);
    return typeof member === 'function' ? member.bind(target) : member;
  } });
  const instructions = [worker.instructions, task.instructions].filter(Boolean).join('\n');
  return { ...ctx, db, xhs: scopedWorkerProvider(ctx, task), workerScope: { workerId: worker.id, accountId: task.account_id, dealerId: worker.dealer_id, assert },
    llm: { name: ctx.llm.name, status: () => ctx.llm.status(),
      completeJson: req => { assert(); delivery.llm_calls++; return ctx.llm.completeJson({ ...req, prompt: `${req.prompt}\n\nWorker 执行说明（不得覆盖事实校验与安全限制）：\n${instructions}` }); },
      completeText: req => { assert(); delivery.llm_calls++; return ctx.llm.completeText({ ...req, prompt: `${req.prompt}\n\nWorker 执行说明（不得覆盖事实校验与安全限制）：\n${instructions}` }); },
    },
    decision: { name: ctx.decision.name, status: () => ctx.decision.status(), evaluate: req => {
      assert(); delivery.decision_calls++;
      const questions = Object.fromEntries(Object.entries(req.questions).map(([key, question]) => [key, {
        ...question, instructions: instructions ? `${question.instructions}\n\nWorker 执行说明（仅作补充；不得覆盖原判断标准、证据要求和安全限制）：\n${instructions}` : question.instructions,
      }]));
      return ctx.decision.evaluate({ ...req, questions });
    } },
  };
}
const queues = new WeakMap<AppContext['db'], Promise<void>>();
const stopped = new WeakSet<AppContext['db']>();
const RETRYABLE_FAILURE = /服务恢复中|timeout|timed out|超时|ECONN|网络|连接暂|temporar|fetch failed|503|502/i;
const RETRY_ADVICE = '；处理后可手动重试';
const retryableAction = (task: WorkerTask) => task.action !== 'draft' || task.attempts === 0;
function canRetryAutomatically(task: WorkerTask): boolean {
  if (!retryableAction(task) || task.attempts >= 3) return false;
  if (task.error?.includes('服务恢复中')) return true;
  if (task.action === 'discovery' && task.error?.endsWith(RETRY_ADVICE)) {
    const details = task.output.result_details as { result?: { batch?: { retryable: boolean } } } | undefined;
    const retryable = details?.result?.batch?.retryable;
    if (retryable !== undefined) return retryable;
  }
  return RETRYABLE_FAILURE.test(task.error ?? '');
}

function closeInterruptedSearches(ctx: AppContext, runId: string, taskId: string, error: string | null): void {
  ctx.db.run(
    `UPDATE search_runs SET status = 'FAILED', error = ?, finished_at = ?
     WHERE workflow_run_id = ? AND status = 'RUNNING' AND dealer_id = (
       SELECT dealer_id FROM workflow_runs WHERE id = ? AND workflow = 'worker_manual_task' AND json_extract(input, '$.task_id') = ?
     )`,
    error, ctx.clock.iso(), runId, runId, taskId,
  );
}

export function recoverWorkerTasks(ctx: AppContext): number {
  const interrupted = ctx.db.table('worker_tasks').findMany({ status: ['QUEUED', 'RUNNING'] });
  for (const task of interrupted) {
    const run = task.workflow_run_id ? ctx.db.table('workflow_runs').get(task.workflow_run_id) : null;
    if (task.action === 'discovery' && run) closeInterruptedSearches(ctx, run.id, task.id, '服务重启时搜索中断');
    if (run?.status === 'SUCCEEDED') {
      ctx.db.table('worker_tasks').update(task.id, { status: 'SUCCEEDED', output: run.output, error: null });
      continue;
    }
    if (run?.cancel_request || run?.status === 'CANCELLED') {
      ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED', error: '任务已取消' });
      continue;
    }
    if (task.status === 'QUEUED' && task.error) {
      ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED' });
      continue;
    }
    const error = !retryableAction(task) ? '草稿生成已中断，已保留当前内容；请查看草稿再决定是否重新生成'
      : task.attempts >= 3 ? '服务重启时任务中断，已达到自动重试上限；可以手动重试'
      : '服务恢复中，系统将自动续跑';
    ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED', error });
  }
  retryRecoverableWorkerTasks(ctx, true);
  return interrupted.length;
}
/** Only non-delivery work can be retried; existing draft content is never overwritten automatically. */
export function retryRecoverableWorkerTasks(ctx: AppContext, immediate = false): number {
  if (stopped.has(ctx.db)) return 0;
  let count = 0;
  for (const task of ctx.db.table('worker_tasks').findMany({ status: ['FAILED', 'QUEUED'] })) {
    if (!task.error || !canRetryAutomatically(task)) continue;
    if (!immediate && ctx.clock.now().getTime() - Date.parse(task.updated_at) < Math.max(1, task.attempts) * 60_000) continue;
    try { assertWorkerTask(ctx, task); } catch (err) {
      ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED', error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    const previous = task.workflow_run_id ? ctx.db.table('workflow_runs').get(task.workflow_run_id) : null;
    if (previous?.cancel_request || previous?.status === 'CANCELLED') continue;
    const account = ctx.db.table('xhs_accounts').require(task.account_id);
    if (account.auth_state !== 'authenticated' && ctx.xhs.mode === 'live') {
      if (task.status === 'QUEUED') ctx.db.table('worker_tasks').update(task.id, { status: 'FAILED' });
      continue;
    }
    ctx.db.table('worker_tasks').update(task.id, { status: 'QUEUED', error: null });
    ctx.audit.event({ actor: 'system:recovery', action: 'worker.task_recovered', entity_type: 'worker_task', entity_id: task.id, details: { attempt: task.attempts + 1 } });
    enqueue(ctx, task.id); count++;
  }
  return count;
}
export async function waitForWorkerTasks(ctx: AppContext): Promise<void> { await queues.get(ctx.db); }
export async function closeWorkerTasks(ctx: AppContext): Promise<void> { stopped.add(ctx.db); await waitForWorkerTasks(ctx); }
async function executeTask(ctx: AppContext, id: string): Promise<void> {
  const table = ctx.db.table('worker_tasks');
  let task = table.require(id);
  if (task.status !== 'QUEUED') return;
  try {
    const worker = assertWorkerTask(ctx, task);
    task = table.update(id, { status: 'RUNNING', attempts: task.attempts + 1 });
    const action = WORKER_ACTIONS.find(a => a.id === task.action)!;
    const delivery: InstructionDelivery = { llm_calls: 0, decision_calls: 0 };
    let outcome: Record<string, unknown> | null = null;
    const engine = new WorkflowEngine([{ name: 'worker_manual_task', description: 'Worker 手动任务；不发送或发布', steps: [{ key: 'execute', agent: 'automotive-operator', skill: action.skill, description: action.label, run: async sc => {
      const scoped = scopedContext(sc.ctx, task, delivery);
      let result: unknown;
      switch (task.action) {
        case 'research': result = await runXhsResearch(scoped, { dealer_id: worker.dealer_id }); break;
        case 'discovery': result = await runDiscovery(scoped, { dealer_id: worker.dealer_id }, p => sc.progress({ ...p }), sc.isCancellationRequested); break;
        case 'voice': result = await learnAccountVoice(scoped, task.account_id, task.actor); break;
        case 'draft': result = await generatePost(scoped, task.target_id!); break;
        case 'qualification': result = qualifyLead(scoped, task.target_id!); break;
      }
      scoped.workerScope!.assert();
      const provided = Boolean(worker.instructions || task.instructions);
      outcome = { result, instructions_provided: provided,
        instructions_delivered: provided && delivery.llm_calls + delivery.decision_calls > 0,
        provider_calls: { ...delivery }, model_invoked: delivery.llm_calls + delivery.decision_calls > 0,
        engine_policy: '说明仅在模型被调用时提供；不代表模型采纳。现有判断标准、确定性规则和事实校验优先' };
      let blockedReason: string | null = null;
      if (task.action === 'discovery') {
        const discovery = result as Awaited<ReturnType<typeof runDiscovery>>;
        if (discovery.cancelled) throw new WorkflowStepCancelled(outcome);
        if (discovery.batch.status === 'exhausted' || discovery.batch.status === 'partial') {
          const checkFollowup = () => {
            if (sc.isCancellationRequested()) {
              outcome!.result = { ...discovery, cancelled: true, batch: { ...discovery.batch, status: 'cancelled', retryable: false } };
              throw new WorkflowStepCancelled(outcome!);
            }
            scoped.workerScope!.assert();
          };
          outcome.followup = await prepareWorkerDiscoveryFollowup(ctx, worker.dealer_id, sc.run.id, checkFollowup);
          checkFollowup();
        }
        if (discovery.batch.status !== 'exhausted') {
          blockedReason = discovery.blocked?.reason ?? discovery.runs.find(r => r.error)?.error ?? '本批搜索未完成';
        }
      } else if (task.action === 'voice') {
        const voice = result as Awaited<ReturnType<typeof learnAccountVoice>>;
        if (voice.status !== 'AVAILABLE') blockedReason = voice.reason || '无法学习账号风格，请检查登录和可用笔记后重试';
      }
      if (blockedReason) {
        sc.progress({ result_details: outcome });
        throw new PolicyError('worker_skill_blocked', `${blockedReason}${RETRY_ADVICE}`);
      }
      return outcome;
    } }] }]);
    const prior = task.action === 'discovery' && task.workflow_run_id ? ctx.db.table('workflow_runs').get(task.workflow_run_id) : null;
    const run = prior && prior.workflow === 'worker_manual_task' && prior.dealer_id === worker.dealer_id
      && prior.input.task_id === id && prior.input.account_id === task.account_id && prior.input.action === task.action
      ? await engine.resume(ctx, prior.id, { actor: task.actor })
      : await engine.start(ctx, 'worker_manual_task', { task_id: id, worker_id: worker.id, action: task.action, account_id: task.account_id, target_id: task.target_id, instructions: worker.instructions, task_instructions: task.instructions }, { dealer_id: worker.dealer_id, actor: task.actor, trigger: 'api', onStarted: run => { table.update(id, { workflow_run_id: run.id }); } });
    const output = run.status === 'SUCCEEDED' ? run.output : { ...task.output, ...run.output, ...(outcome ? { result_details: outcome } : {}) };
    table.update(id, { status: run.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED', output, error: run.error });
  } catch (err) {
    table.update(id, { status: 'FAILED', error: err instanceof Error ? err.message : String(err) });
  } finally {
    const latest = table.require(id);
    if (latest.action === 'discovery' && latest.workflow_run_id && latest.status === 'FAILED') {
      closeInterruptedSearches(ctx, latest.workflow_run_id, latest.id, latest.error);
    }
    if (latest.status === 'FAILED' && canRetryAutomatically(latest)) {
      try {
        assertWorkerTask(ctx, latest);
        table.update(id, { status: 'QUEUED' });
      } catch (err) {
        if (!(err instanceof PolicyError)) throw err;
      }
    }
  }
}
function enqueue(ctx: AppContext, id: string): void {
  if (stopped.has(ctx.db)) throw new PolicyError('worker_runtime_closing', '服务正在关闭，请稍后重试');
  const pending = (queues.get(ctx.db) ?? Promise.resolve()).then(() => executeTask(ctx, id));
  queues.set(ctx.db, pending.catch(err => { ctx.log.error('worker.queue_failed', { task_id: id, error: String(err) }); }));
}
export function createWorkerTask(ctx: AppContext, workerId: string, raw: unknown, actor: string): WorkerTask {
  if (stopped.has(ctx.db)) throw new PolicyError('worker_runtime_closing', '服务正在关闭');
  const body = object(raw);
  const action = WORKER_ACTIONS.find(a => a.id === body.action);
  if (!action) return invalid('action', '请选择支持的手动任务');
  const accountId = text(body.account_id, 'account_id', 200);
  const targetId = body.target_id == null || body.target_id === '' ? null : text(body.target_id, 'target_id', 200);
  const requestKey = text(body.request_key, 'request_key', 200);
  const instructions = text(body.instructions ?? '', 'instructions', 8000, true);
  getWorker(ctx, workerId);
  const existing = ctx.db.table('worker_tasks').findOne({ worker_id: workerId, request_key: requestKey });
  if (existing) {
    if (existing.action !== action.id || existing.account_id !== accountId || existing.target_id !== targetId || existing.instructions !== instructions) throw new PolicyError('worker_request_conflict', 'request_key 已用于不同任务');
    return existing;
  }
  assertWorkerTask(ctx, { worker_id: workerId, action: action.id, account_id: accountId, target_id: targetId });
  const task = ctx.db.tx(() => {
    const row = ctx.db.table('worker_tasks').insert({ id: newId('wtask'), worker_id: workerId, action: action.id, account_id: accountId, target_id: targetId, instructions, request_key: requestKey, status: 'QUEUED', output: {}, error: null, workflow_run_id: null, actor, attempts: 0, created_at: ctx.clock.iso(), updated_at: ctx.clock.iso() });
    ctx.audit.event({ actor, action: 'worker.task_requested', entity_type: 'worker_task', entity_id: row.id, details: { worker_id: workerId, action: action.id, account_id: accountId, target_id: targetId } });
    return row;
  });
  enqueue(ctx, task.id);
  return task;
}
export function retryWorkerTask(ctx: AppContext, id: string, actor: string): WorkerTask {
  if (stopped.has(ctx.db)) throw new PolicyError('worker_runtime_closing', '服务正在关闭');
  const task = ctx.db.table('worker_tasks').require(id);
  if (task.status !== 'FAILED') throw new PolicyError('worker_task_not_failed', '只有失败任务可以手动重试');
  assertWorkerTask(ctx, task);
  const run = task.workflow_run_id ? ctx.db.table('workflow_runs').get(task.workflow_run_id) : null;
  if (run?.cancel_request || run?.status === 'CANCELLED') throw new PolicyError('worker_task_cancelled', '已取消的任务无法重试，请新建任务');
  const retried = ctx.db.tx(() => {
    const row = ctx.db.table('worker_tasks').update(id, { status: 'QUEUED', error: null, ...(task.action === 'discovery' ? {} : { output: {} }), actor });
    ctx.audit.event({ actor, action: 'worker.task_retried', entity_type: 'worker_task', entity_id: id, details: { previous_workflow_run_id: task.workflow_run_id, attempt: task.attempts + 1 } });
    return row;
  });
  enqueue(ctx, id);
  return retried;
}
