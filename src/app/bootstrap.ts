import { initializeAutomaticMessaging } from '../skills/sales/automatic-messages.ts';
import { pollInbox } from '../skills/sales/conversation/index.ts';
import { recoverCreations, closeCreations } from '../operator/content-creation.ts';
import { createSceneImages } from '../providers/scene-images/index.ts';
import { createContentImages } from '../providers/content-images/index.ts';
import { hasSalesAuthorization } from '../operator/account-duties.ts';
import { recoverWorkerTasks, closeWorkerTasks } from '../operator/workers.ts';
/**
 * Process bootstrap (ARCHITECTURE §10.5): one call wires the persistent database, providers, skills, workflows,
 * scheduler and operator from a validated AppConfig.
 *
 * - Database: `Db.open` applies pending migrations; a restart reopens the same file with all data intact.
 * - Workflows interrupted by a crash/restart are marked FAILED (resumable) before anything else runs.
 * - Xiaohongshu provider: exactly what the configuration says. For `mcp`, internal account ids resolve to platform
 *   account ids and per-account endpoints may come from `xhs_accounts.mcp_endpoint_url`; bearer tokens only from env.
 *   There is no fallback to simulation.
 * - Scheduler: dealer schedules are ensured at start and on every tick (dealers imported later get their daily rhythm).
 */
import { mkdirSync } from 'node:fs';
import { createInboxScheduler } from './inbox-scheduler.ts';
import type { Clock } from '../core/clock.ts';
import { SystemClock } from '../core/clock.ts';
import { createLogger, type Logger } from '../core/logger.ts';
import type { WorkflowRun } from '../core/types.ts';
import { Db } from '../db/database.ts';
import { AutomotiveOperator } from '../operator/operator.ts';
import { Scheduler } from '../operator/scheduler.ts';
import { WorkflowEngine, describeError } from '../operator/workflow-engine.ts';
import { buildWorkflows, missingScheduledWorkflows } from '../operator/workflows.ts';
import { createDecisionProvider, type DecisionProvider } from '../providers/decision/index.ts';
import { createLlmProvider, createStudioLlmProvider, type LlmProvider } from '../providers/llm/index.ts';
import { createXhsProvider, type McpEndpointConfig, type XhsProvider, type XhsProviderConfig } from '../providers/xhs/index.ts';
import { INBOX_REPLAY_OVERLAP_MS } from '../providers/xhs/dm-read.ts';
import { registerAllSkills } from '../skills/index.ts';
import { SkillRegistry } from '../skills/registry.ts';
import { redactConfig, type AppConfig } from './config.ts';
import { createAppContext, type AppContext } from './context.ts';

export interface Runtime {
  config: AppConfig;
  ctx: AppContext;
  engine: WorkflowEngine;
  scheduler: Scheduler;
  operator: AutomotiveOperator;
  /** runs found RUNNING at startup and marked FAILED (interrupted, resumable) */
  recovered: WorkflowRun[];
  /** start the dealer scheduler loop (idempotent); returns stop() */
  startScheduler(): () => void;
  /** idempotently create the daily schedules of every dealer */
  ensureSchedules(): number;
  close(): Promise<void>;
}

export interface CreateRuntimeOptions {
  clock?: Clock;
  xhs?: XhsProvider;
  llm?: LlmProvider;
  decision?: DecisionProvider;
  logger?: Logger;
  db?: Db;
}

const CLOSE_WAIT_MS = 10_000;

/** Contacted customers and currently assigned pending first touches in this account's dealer. */
export function resolveKnownInboxPeers(db: Db, internalAccountId: string): string[] {
  return db.all<{ platform_user_id: string }>(`
    SELECT DISTINCT l.platform_user_id
    FROM xhs_accounts a
    JOIN leads l ON l.dealer_id = a.dealer_id AND l.platform = 'xiaohongshu'
    WHERE a.id = ? AND (
      EXISTS (SELECT 1 FROM outreach o WHERE o.account_id = a.id AND o.lead_id = l.id AND o.status IN ('SENT', 'SENT_MANUALLY'))
      OR EXISTS (SELECT 1 FROM conversations c WHERE c.account_id = a.id AND c.lead_id = l.id)
      OR EXISTS (SELECT 1 FROM outreach o JOIN lead_assignments la ON la.lead_id=o.lead_id AND la.account_id=o.account_id AND la.active=1
        WHERE o.account_id=a.id AND o.lead_id=l.id AND o.status IN ('DRAFT','READY_FOR_REVIEW','APPROVED'))
    )
    ORDER BY l.platform_user_id
  `, internalAccountId).map((row) => row.platform_user_id);
}

/** Historical conversations remain known, but do not consume the active read slot. */
export function resolvePriorityInboxPeers(db: Db, internalAccountId: string, now: Date, cutoff?: string): string[] {
  const recent = new Date(now.getTime() - 5 * 60_000).toISOString();
  const pendingSince = cutoff ?? recent;
  const conversations = db.all<{ platform_user_id: string }>(`
    SELECT DISTINCT l.platform_user_id FROM conversations c
    JOIN xhs_accounts a ON a.id=c.account_id
    JOIN leads l ON l.id=c.lead_id AND l.dealer_id=a.dealer_id
    JOIN conversation_messages m ON m.id=json_extract(c.memory,'$.latest_message_id') AND m.direction='inbound'
    JOIN audit_events e ON e.entity_id=m.id AND e.action='conversation.message_received'
    WHERE c.account_id=? AND c.status<>'closed' AND l.suppressed=0
      AND json_extract(e.details,'$.source')='provider'
      AND COALESCE(json_extract(e.details,'$.history_baseline'),0)<>1
      AND (json_extract(e.details,'$.history_after') IS NULL OR json_extract(e.details,'$.history_after')>?)
      AND (m.created_at>? OR (m.created_at>? AND EXISTS (
        SELECT 1 FROM conversation_messages reply WHERE reply.conversation_id=c.id
          AND reply.direction='outbound' AND reply.status='draft'
          AND json_extract(reply.grounding,'$.source_message_id')=m.id
      ))) ORDER BY l.platform_user_id`, internalAccountId, pendingSince, recent, pendingSince).map(row => row.platform_user_id);
  const outreach = cutoff ? db.all<{ platform_user_id: string }>(`
    SELECT DISTINCT l.platform_user_id FROM outreach o
    JOIN xhs_accounts a ON a.id=o.account_id
    JOIN leads l ON l.id=o.lead_id AND l.dealer_id=a.dealer_id
    JOIN dealers d ON d.id=l.dealer_id
    JOIN lead_assignments assignment ON assignment.lead_id=l.id AND assignment.account_id=a.id AND assignment.active=1
    JOIN lead_signals signal ON signal.id=l.primary_signal_id
    WHERE o.account_id=? AND o.status IN ('DRAFT','READY_FOR_REVIEW','APPROVED') AND o.engine<>'human'
      AND o.created_at>? AND signal.created_at>? AND signal.signal_at>?
      AND l.suppressed=0 AND l.stage NOT IN ('WON','LOST')
      AND COALESCE(a.outreach_approval_policy,'REVIEW_REQUIRED')<>'DISABLED'
      AND COALESCE(json_extract(d.settings,'$.outreach_approval_policy'),'REVIEW_REQUIRED')<>'DISABLED'
      AND NOT EXISTS (SELECT 1 FROM audit_events e WHERE e.action='conversation.message_received'
        AND json_extract(e.details,'$.signal_id')=signal.id
        AND (json_extract(e.details,'$.history_baseline')=1 OR json_extract(e.details,'$.history_after')<=?))
    ORDER BY l.platform_user_id`, internalAccountId, cutoff, cutoff, cutoff, cutoff).map(row => row.platform_user_id) : [];
  return [...new Set([...conversations, ...outreach])].sort();
}

function buildXhsProvider(config: AppConfig, db: Db, clock: Clock): XhsProvider {
  const cfg = config.xhs;
  if (cfg.kind === 'mcp') {
    const accountRow = (accountId: string) =>
      db.table('xhs_accounts').get(accountId) ?? db.table('xhs_accounts').findOne({ platform_account_id: accountId });
    const resolveAccount = (internalAccountId: string): string | null => db.table('xhs_accounts').get(internalAccountId)?.platform_account_id ?? db.get<{ platform_account_id: string }>('SELECT platform_account_id FROM account_onboarding WHERE id = ?', internalAccountId)?.platform_account_id ?? null;
    const resolveAccountUid = (internalAccountId: string): string | null => accountRow(internalAccountId)?.platform_user_id ?? db.get<{ platform_user_id: string }>('SELECT platform_user_id FROM account_onboarding WHERE id = ?', internalAccountId)?.platform_user_id ?? null;
    const token = config.xhs_default_token ?? undefined;
    const resolveEndpoint = (accountId: string): McpEndpointConfig | null => {
      const url = accountRow(accountId)?.mcp_endpoint_url ?? db.get<{ endpoint: string }>('SELECT endpoint FROM account_onboarding WHERE id = ?', accountId)?.endpoint;
      if (!url) return null;
      return token ? { url, token } : { url };
    };
    const withResolvers: XhsProviderConfig = {
      ...cfg,
      resolveAccount: cfg.resolveAccount ?? resolveAccount,
      resolveAccountUid: cfg.resolveAccountUid ?? resolveAccountUid,
      resolveEndpoint: cfg.resolveEndpoint ?? resolveEndpoint,
      resolveInboxPeers: cfg.resolveInboxPeers ?? ((id) => resolveKnownInboxPeers(db, id)),
      resolvePriorityInboxPeers: cfg.resolvePriorityInboxPeers ?? ((id) => resolvePriorityInboxPeers(db, id, clock.now(),
        config.automatic_messaging?.enabled ? config.automatic_messaging.cutover_at ?? undefined : undefined)),
      inboxSeedStore: cfg.inboxSeedStore ?? {
        load: (account, sender) => db.get(`SELECT active_after AS activeAfter, backlog_after AS backlogAfter, initial_since AS initialSince
          FROM inbox_seed_cursors WHERE account_id=? AND sender_uid=?`, account, sender),
        save: (account, sender, cursor) => db.run(`INSERT INTO inbox_seed_cursors(account_id,sender_uid,active_after,backlog_after,initial_since)
          VALUES (?,?,?,?,?) ON CONFLICT(account_id,sender_uid) DO UPDATE SET
            active_after=excluded.active_after, backlog_after=excluded.backlog_after`,
          account, sender, cursor.activeAfter, cursor.backlogAfter, cursor.initialSince),
        replaySince: (account, sender, peer) => {
          const replay = db.get<{ replayed_at: string }>(`SELECT replayed_at FROM inbox_seed_replay
            WHERE account_id=? AND sender_uid=? AND peer_id=?`, account, sender, peer);
          return replay ? new Date(Date.parse(replay.replayed_at) - INBOX_REPLAY_OVERLAP_MS).toISOString() : undefined;
        },
      },
    };
    return createXhsProvider(clock, withResolvers);
  }
  if (cfg.kind === 'simulation') {
    const options = { ...(cfg.options ?? {}) };
    if (!options.account_platform_ids) {
      const map: Record<string, string> = {};
      for (const a of db.table('xhs_accounts').findMany({})) if (a.platform_account_id) map[a.id] = a.platform_account_id;
      options.account_platform_ids = map;
    }
    return createXhsProvider(clock, { ...cfg, options });
  }
  return createXhsProvider(clock, cfg);
}

export async function createRuntime(config: AppConfig, opts: CreateRuntimeOptions = {}): Promise<Runtime> {
  const clock = opts.clock ?? opts.db?.clock ?? new SystemClock();
  const log = opts.logger ?? createLogger(config.log_level);
  if (config.database_path !== ':memory:') mkdirSync(config.data_dir, { recursive: true });
  const db = opts.db ?? Db.open(config.database_path, { clock });
  if (opts.db) db.migrate();

  let closed = false;
  try {
    const xhs = opts.xhs ?? buildXhsProvider(config, db, clock);
    const llm = opts.llm ?? createLlmProvider(config.llm_env);
    const decision = opts.decision ?? createDecisionProvider(config.decision_env);
    const skills = registerAllSkills(new SkillRegistry());
    const ctx = createAppContext({ db, clock, xhs, llm, decision, skills, log, automaticMessaging: config.automatic_messaging });
    initializeAutomaticMessaging(ctx);
    if (config.app_env !== 'test') ctx.contentImages = createContentImages(config.data_dir);
    ctx.sceneImages = createSceneImages(config.data_dir, config.image_env ?? {});

    ctx.creationLlm = opts.llm ?? createStudioLlmProvider(llm, config.llm_env);
    recoverCreations(ctx);

    const workflows = buildWorkflows();
    const missing = missingScheduledWorkflows(workflows);
    if (missing.length > 0) throw new Error(`workflows missing for the daily schedule: ${missing.join(', ')}`);
    const engine = new WorkflowEngine(workflows);
    const recovered = engine.recoverInterrupted(ctx);
    recoverWorkerTasks(ctx);
    const scheduler = new Scheduler(engine);
    const operator = new AutomotiveOperator(engine);

    const ensureSchedules = (): number => {
      const dealers = ctx.db.table('dealers').findMany({});
      for (const d of dealers) scheduler.ensureSchedules(ctx, d.id);
      return dealers.length;
    };
    const dealerCount = ensureSchedules();

    // Ingest the full account batch before bounded dispatch; no send occurs inside ingestion transactions.
    let inboxTimer: ReturnType<typeof setInterval> | null = null;
    let inboxScheduler: ReturnType<typeof createInboxScheduler> | null = null;
    const inboxInterval = config.dm_poll_interval_ms ?? (ctx.automaticMessaging?.enabled ? 60_000 : null);
    if ((ctx.automaticMessaging?.enabled || (config.xhs.kind === 'mcp' && config.xhs.mcp.dm_reader)) && inboxInterval !== null && inboxInterval !== undefined) {
      if (!Number.isSafeInteger(inboxInterval) || inboxInterval < 1_000 || inboxInterval > 86_400_000) throw new Error('Invalid inbox polling interval');
      const isEligible = (account: { id: string; status: string }): boolean =>
        account.status === 'active' && hasSalesAuthorization(ctx, account.id);
      inboxScheduler = createInboxScheduler({
        list: () => ctx.db.table('xhs_accounts').findMany({ status: 'active' }).filter(isEligible).map(account => account.id),
        now: () => ctx.clock.now().getTime(),
        intervalMs: inboxInterval,
        async poll(id) {
          const account = ctx.db.table('xhs_accounts').get(id);
          if (!account || !isEligible(account)) return;
          const result = await pollInbox(ctx, id, { respectBackoff: true });
          if (!result.deferred && result.status !== 'AVAILABLE') log.warn('inbox.poll_status', { account_id: '…' + id.slice(-8), status: result.status });
        },
        onError: id => log.warn('inbox.poll_failed', { ...(id ? { account_id: '…' + id.slice(-8) } : {}), status: 'FAILED' }),
      });
      ctx.wakeInbox = inboxScheduler.wake;
      inboxTimer = setInterval(inboxScheduler.tick, inboxInterval);
      inboxTimer.unref();
    }

    let timer: ReturnType<typeof setInterval> | null = null;
    let kickoff: ReturnType<typeof setTimeout> | null = null;
    let ticking: Promise<void> | null = null;
    const tick = (): Promise<void> => {
      if (ticking || closed) return ticking ?? Promise.resolve();
      ticking = (async () => {
        try {
          ensureSchedules();
          const runs = await scheduler.tick(ctx);
          if (runs.length > 0) log.info('scheduler.tick', { runs: runs.map((r) => ({ id: r.id, workflow: r.workflow, dealer_id: r.dealer_id, status: r.status })) });
        } catch (err) {
          log.error('scheduler.tick_failed', { error: describeError(err) });
        } finally {
          ticking = null;
        }
      })();
      return ticking;
    };
    const stopScheduler = () => {
      if (timer) clearInterval(timer);
      if (kickoff) clearTimeout(kickoff);
      if (timer) log.info('scheduler.stopped', {});
      timer = null;
      kickoff = null;
    };

    log.info('runtime.started', {
      app_env: config.app_env,
      database_path: config.database_path,
      xhs_provider: { name: xhs.name, mode: xhs.mode },
      llm: llm.status(),
      decision: decision.status(),
      skills: skills.list().length,
      workflows: engine.list().map((w) => w.name),
      dealers: dealerCount,
      recovered_runs: recovered.map((r) => r.id),
      config: redactConfig(config),
    });
    for (const w of config.warnings) log.warn('config.warning', { warning: w });
    if (xhs.mode === 'simulation') log.warn('xhs.simulation_mode', { message: '小红书模拟数据模式：数据不是真实客户，仅用于测试/演示' });

    return {
      config,
      ctx,
      engine,
      scheduler,
      operator,
      recovered,
      ensureSchedules,
      startScheduler() {
        if (closed) throw new Error('runtime is closed');
        if (!timer) {
          timer = setInterval(() => void tick(), config.scheduler.interval_ms);
          timer.unref();
          kickoff = setTimeout(() => void tick(), 0);
          kickoff.unref();
          log.info('scheduler.started', { interval_ms: config.scheduler.interval_ms });
        }
        return stopScheduler;
      },
      async close() {
        if (closed) return;
        closed = true;
        stopScheduler();
        if (inboxTimer) clearInterval(inboxTimer);
        inboxTimer = null;
        await inboxScheduler?.close();
        closeCreations(ctx);
        const pending = ticking as Promise<void> | null;
        if (pending) {
          await Promise.race([pending, new Promise<void>((resolve) => setTimeout(resolve, CLOSE_WAIT_MS).unref())]);
        }
        await closeWorkerTasks(ctx);
        db.close();
        log.info('runtime.closed', {});
      },
    };
  } catch (err) {
    closed = true;
    if (!opts.db) db.close();
    throw err;
  }
}
