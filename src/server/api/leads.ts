import { deliverContacts, csvCell, contactDelivery } from '../../skills/operations/crm/contact-delivery.ts';
import { LEAD_ORIGINS_SQL, leadOrigins, type LeadOrigin } from '../lead-origins.ts';
import { contactVersion, updateLeadContact } from '../../skills/operations/crm/contact.ts';
/**
 * Lead inbox, lead detail and lead actions (assignment, research, qualification, do-not-contact, funnel moves,
 * won/lost), scoring configuration and the global do-not-contact list.
 */
import type { AppContext } from '../../app/context.ts';
import { ValidationError } from '../../core/errors.ts';
import {
  ACTOR_TYPES,
  DATA_MODES,
  LEAD_STAGES,
  SCORE_TIERS,
  SIGNAL_SOURCE_TYPES,
  type Lead,
  type LeadStage,
} from '../../core/types.ts';
import { v } from '../../core/validate.ts';
import { assignLead } from '../../skills/acquisition/account-assignment/index.ts';
import { rescreenLeads } from '../../skills/acquisition/lead-discovery/rescreen.ts';
import { researchLead } from '../../skills/acquisition/lead-research/index.ts';
import { getScoringConfig, updateScoringConfig } from '../../skills/acquisition/lead-scoring/index.ts';
import {
  buildLeadCard,
  getLeadDetail,
  type AnalyticsFilters,
  type LeadCard,
} from '../../skills/operations/analytics/index.ts';
import { recordConversion, reopenLead, suppressContact, transitionLead } from '../../skills/operations/crm/index.ts';
import { qualifyLead } from '../../skills/sales/qualification/index.ts';
import { queryEnum, queryString, type RequestContext, type Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { getTaskLeadResults } from '../lead-task-results.ts';
import { normalizeFilters, leadScope } from '../../skills/operations/analytics/filters.ts';
import type { SqlParam } from '../../db/database.ts';
import { json, likePattern, paging, readBody, requireDealer, requireRow } from './common.ts';

export interface LeadCardView extends LeadCard {
  origins: LeadOrigin[];
  data_mode: Lead['data_mode'];
  actor_type: Lead['actor_type'];
  has_phone: boolean;
  has_wechat: boolean;
}

export interface InboxQuery {
  dealer_id: string;
  filters: AnalyticsFilters;
  contact?: 'any' | 'phone' | 'wechat' | 'none';
  tier?: (typeof SCORE_TIERS)[number];
  q?: string;
  data_mode?: (typeof DATA_MODES)[number];
  actor_type?: (typeof ACTOR_TYPES)[number];
  /** hide closed leads (LOST / WON) unless a stage was asked for explicitly; default true */
  open_only?: boolean;
  search_term?: string;
  workflow_run_id?: string;
  goal_id?: string;
  discovered_from?: string;
  discovered_to?: string;
  limit: number;
  offset: number;
}

const view = (ctx: AppContext, card: LeadCard, lead?: Lead): LeadCardView => {
  const row = lead ?? ctx.db.table('leads').get(card.lead_id);
  return { ...card, origins: [], data_mode: row?.data_mode ?? 'unknown', actor_type: row?.actor_type ?? null, has_phone: Boolean(row?.contact.phone?.trim()), has_wechat: Boolean(row?.contact.wechat?.trim()) };
};

/** All inbox predicates and totals share one parameterized scope before pagination. */
export function leadInbox(ctx: AppContext, q: InboxQuery, counts?: { total: number }): LeadCardView[] {
  const f = normalizeFilters(ctx, { ...q.filters, dealer_id: q.dealer_id });
  const scope = leadScope(f, 'l');
  const where = [scope.sql];
  const params: SqlParam[] = [...scope.params];
  const add = (sql: string, ...values: SqlParam[]) => { where.push(sql); params.push(...values); };
  const phone = "length(trim(coalesce(json_extract(l.contact, '$.phone'), ''))) > 0";
  const wechat = "length(trim(coalesce(json_extract(l.contact, '$.wechat'), ''))) > 0";
  if (q.contact) add(q.contact === 'phone' ? phone : q.contact === 'wechat' ? wechat : q.contact === 'none' ? `NOT (${phone} OR ${wechat})` : `(${phone} OR ${wechat})`);
  if (q.tier) add('l.tier = ?', q.tier);
  if (!f.stage && q.open_only !== false) add("l.stage NOT IN ('LOST','WON')");
  if (q.data_mode) add('l.data_mode = ?', q.data_mode);
  if (q.actor_type) add('l.actor_type = ?', q.actor_type);
  if (f.from) add('l.last_signal_at >= ?', f.from);
  if (f.to) add('l.last_signal_at < ?', f.to);
  const dates = normalizeFilters(ctx, { dealer_id: q.dealer_id, from: q.discovered_from, to: q.discovered_to });
  if (dates.from) add('l.created_at >= ?', dates.from);
  if (dates.to) add('l.created_at < ?', dates.to);
  if (q.workflow_run_id) {
    const ids = getTaskLeadResults(ctx, q.dealer_id, q.workflow_run_id).lead_ids;
    add(ids.length ? `l.id IN (${ids.map(() => '?').join(',')})` : '0', ...ids);
  }
  if (q.goal_id) {
    const goal = ctx.db.table('operator_goals').get(q.goal_id);
    if (!goal || goal.dealer_id !== q.dealer_id) throw new ValidationError('goal_id', '目标不属于当前门店');
    const ids = [...new Set(ctx.db.table('workflow_runs').findMany({ dealer_id: q.dealer_id, goal_id: q.goal_id }).flatMap(run => getTaskLeadResults(ctx, q.dealer_id, run.id).lead_ids))];
    add(ids.length ? `l.id IN (${ids.map(() => '?').join(',')})` : '0', ...ids);
  }
  if (q.search_term) add(`EXISTS (SELECT 1 FROM (${LEAD_ORIGINS_SQL}) o WHERE o.lead_id=l.id AND o.query_text=? ${q.workflow_run_id ? 'AND o.workflow_run_id=?' : ''} ${q.goal_id ? 'AND o.workflow_run_id IN (SELECT id FROM workflow_runs WHERE dealer_id=? AND goal_id=?)' : ''})`, q.search_term,...(q.workflow_run_id ? [q.workflow_run_id] : []),...(q.goal_id ? [q.dealer_id,q.goal_id] : []));
  if (q.q) {
    const like = likePattern(q.q);
    add("(l.username LIKE ? ESCAPE '\\' OR l.platform_user_id = ? OR l.intent LIKE ? ESCAPE '\\' OR l.id IN (SELECT lead_id FROM lead_signals WHERE content LIKE ? ESCAPE '\\' OR post_title LIKE ? ESCAPE '\\'))", like, q.q, like, like, like);
  }
  if (counts) counts.total = Number(ctx.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM leads l WHERE ${where.join(' AND ')}`, ...params)?.n ?? 0);
  return ctx.db.all(`SELECT l.* FROM leads l WHERE ${where.join(' AND ')} ORDER BY l.score DESC,l.last_signal_at DESC,l.id ASC LIMIT ? OFFSET ?`, ...params, q.limit, q.offset)
    .map(row => { const lead = ctx.db.table('leads').decode(row); const card = view(ctx, buildLeadCard(ctx, lead), lead);
      card.origins = leadOrigins(ctx,q.dealer_id,lead.id,q.workflow_run_id,q.search_term,q.goal_id);
      const origin = card.origins[0];
      if (origin || q.workflow_run_id || q.goal_id || q.search_term) {
        const signal = origin ? ctx.db.table('lead_signals').get(origin.signal_id) : null;
        const post = signal?.public_post_id ? ctx.db.table('public_posts').get(signal.public_post_id) : null;
        card.original_signal = signal?.content ?? '';
        card.original_signal_id = signal?.id ?? null;
        card.intent_chips = signal?.evidence.map(e => e.label) ?? [];
        card.source = { type: signal?.source_type ?? null,post_title: signal?.post_title ?? null,url:post?.url ?? null,signal_at:signal?.signal_at ?? null,query_text:origin?.query_text ?? null,workflow_run_id:origin?.workflow_run_id ?? null,searched_at:origin?.observed_at ?? null,search_run_id:null };
      }
      return card; });
}

export function inboxQueryFrom(rc: RequestContext, dealerId: string): InboxQuery {
  const { limit, offset } = paging(rc, 50, 500);
  return {
    dealer_id: dealerId,
    search_term: queryString(rc.query, 'search_term', 300),
    workflow_run_id: queryString(rc.query, 'workflow_run_id'),
    goal_id: queryString(rc.query, 'goal_id'),
    discovered_from: queryString(rc.query, 'discovered_from'),
    discovered_to: queryString(rc.query, 'discovered_to'),
    filters: {
      dealer_id: dealerId,
      account_id: queryString(rc.query, 'account_id'),
      brand: queryString(rc.query, 'brand'),
      model: queryString(rc.query, 'model'),
      location: queryString(rc.query, 'location'),
      from: queryString(rc.query, 'from'),
      to: queryString(rc.query, 'to'),
      source_type: queryEnum(rc.query, 'source_type', SIGNAL_SOURCE_TYPES),
      stage: queryEnum(rc.query, 'stage', LEAD_STAGES),
    },
    contact: queryEnum(rc.query, 'contact', ['any', 'phone', 'wechat', 'none'] as const),
    tier: queryEnum(rc.query, 'tier', SCORE_TIERS),
    q: queryString(rc.query, 'q', 100),
    data_mode: queryEnum(rc.query, 'data_mode', DATA_MODES),
    actor_type: queryEnum(rc.query, 'actor_type', ACTOR_TYPES),
    open_only: queryString(rc.query, 'closed') !== '1',
    limit,
    offset,
  };
}

const reasonBody = v.object({ reason: v.string({ min: 1, max: 300 }) });
const rescreenBody = v.object({
  dealer_id: v.string({ min: 1 }),
  limit: v.optional(v.number({ int: true, min: 1, max: 1000 })),
  apply_area: v.optional(v.boolean()),
});
const assignBody = v.object({ reassign_to: v.optional(v.string({ min: 1, max: 80 })), reason: v.optional(v.string({ max: 300 })) });
const reopenBody = v.object({ to: v.literal(['CANDIDATE', 'QUALIFIED'] as const), reason: v.string({ min: 1, max: 300 }) });
const stageBody = v.object({ to: v.literal(LEAD_STAGES), reason: v.string({ min: 1, max: 300 }) });
const wonBody = v.object({ amount: v.optional(v.number({ int: true, min: 0, max: 100_000_000 })), vehicle_id: v.optional(v.string({ min: 1 })) });
const dncBody = v.object({ platform_user_id: v.string({ min: 1, max: 120 }), reason: v.string({ min: 1, max: 300 }) });
const scoringBody = v.object({ weights: v.optional(v.record(v.number({ min: 0, max: 100 }))), thresholds: v.optional(v.record(v.number({ min: 0, max: 100 }))) });

export function registerLeadRoutes(router: Router, runtime: ServerRuntime): void {
  const { ctx } = runtime;
  const lead = (id: string) => requireRow(ctx.db.table('leads').get(id), 'lead', id);

  router.post('/api/contact-results/batch', async (rc) => {
    const input = await readBody(rc, v.object({ dealer_id: v.string({ min: 1, max: 100 }), action: v.literal(['assign', 'accept', 'reopen', 'export']), salesperson: v.optional(v.string({ max: 80 })), items: v.array(v.object({ id: v.string({ min: 1, max: 100 }), revision: v.number({ min: 0, int: true }) }), { min: 1, max: 100 }) }));
    const dealerId = requireDealer(ctx, input.dealer_id);
    if (input.action !== 'export') return json({ processed: deliverContacts(ctx, dealerId, input.items, input.action, input.salesperson ?? '', rc.actor) });
    const rows = input.items.map(item => {
      const row = lead(item.id);
      if (row.dealer_id !== dealerId || !(row.contact.phone?.trim() || row.contact.wechat?.trim())) throw new ValidationError('items', '只能导出当前门店已留资的客户');
      const delivery = contactDelivery(ctx, row.id);
      return [row.username, row.contact.phone ?? '', row.contact.wechat ?? '', delivery?.salesperson ?? '', delivery?.accepted_at ? '已接手' : '待接手'];
    });
    ctx.audit.event({ actor: rc.actor, action: 'lead.contacts_exported', entity_type: 'dealer', entity_id: dealerId, details: { lead_ids: input.items.map(i => i.id), count: rows.length } });
    return json({ csv: '\uFEFF' + [['客户', '手机', '微信', '销售', '接手状态'], ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') });
  });

  router.patch('/api/leads/:id/contact', async (rc) => {
    const dealerId = requireDealer(ctx, queryString(rc.query, 'dealer') ?? queryString(rc.query, 'dealer_id') ?? '');
    const body = await readBody(rc, v.object({ phone: v.optional(v.nullable(v.string({ max: 40 }))), wechat: v.optional(v.nullable(v.string({ max: 40 }))), reason: v.string({ min: 1, max: 300 }), expected_updated_at: v.string({ min: 1 }), expected_contact_version: v.string({ min: 1 }) }));
    if (body.phone === undefined && body.wechat === undefined) throw new ValidationError('contact', '请选择要补录、更正或清除的联系方式');
    const patch = { ...(body.phone !== undefined ? { phone: body.phone } : {}), ...(body.wechat !== undefined ? { wechat: body.wechat } : {}) };
    const updated = updateLeadContact(ctx, rc.params.id, patch, { dealer_id: dealerId, actor: rc.actor, reason: body.reason, source: 'operator', expected_updated_at: body.expected_updated_at, expected_contact_version: body.expected_contact_version });
    return json({ lead: updated, contact_version: contactVersion(updated) });
  });

  router.get('/api/leads', (rc) => {
    const dealerId = requireDealer(ctx, queryString(rc.query, 'dealer_id') ?? queryString(rc.query, 'dealer') ?? '');
    const q = inboxQueryFrom(rc, dealerId);
    const counts = { total: 0 };
    const leads = leadInbox(ctx, q, counts);
    return json({ leads, total: counts.total, limit: q.limit, offset: q.offset });
  });

  router.get('/api/leads/:id', (rc) => {
    const detail = getLeadDetail(ctx, rc.params.id);
    return json({ contact_version: contactVersion(detail.lead), ...detail, data_mode: detail.lead.data_mode ?? 'unknown', actor_type: detail.lead.actor_type ?? null });
  });

  router.post('/api/leads/:id/assign', async (rc) => {
    lead(rc.params.id);
    const input = await readBody(rc, assignBody);
    const result = assignLead(ctx, rc.params.id, { reassign_to: input.reassign_to, reason: input.reason, actor: rc.actor });
    return json(result);
  });

  // maintenance: re-check open leads made before the LLM screen (closes owners / dealers / chatter, never deletes)
  router.post('/api/leads/rescreen', async (rc) => {
    const input = await readBody(rc, rescreenBody);
    return json(await rescreenLeads(ctx, input), 200);
  });

  router.post('/api/leads/:id/research', async (rc) => {
    lead(rc.params.id);
    return json(await researchLead(ctx, rc.params.id));
  });

  router.post('/api/leads/:id/qualify', (rc) => {
    lead(rc.params.id);
    return json(qualifyLead(ctx, rc.params.id));
  });

  router.post('/api/leads/:id/suppress', async (rc) => {
    const row = lead(rc.params.id);
    const { reason } = await readBody(rc, reasonBody);
    const result = suppressContact(ctx, { platform_user_id: row.platform_user_id, reason, source: rc.actor, actor: rc.actor });
    return json(result);
  });

  router.post('/api/leads/:id/stage', async (rc) => {
    lead(rc.params.id);
    const input = await readBody(rc, stageBody);
    if (input.to === 'WON' || input.to === 'LOST') throw new ValidationError('to', 'use /won or /lost to record the outcome');
    return json(transitionLead(ctx, rc.params.id, input.to as LeadStage, { reason: input.reason, actor: rc.actor }));
  });

  router.post('/api/leads/:id/lost', async (rc) => {
    lead(rc.params.id);
    const { reason } = await readBody(rc, reasonBody);
    return json({ conversion: recordConversion(ctx, { lead_id: rc.params.id, outcome: 'lost', lost_reason: reason, actor: rc.actor }) });
  });

  router.post('/api/leads/:id/won', async (rc) => {
    lead(rc.params.id);
    const input = await readBody(rc, wonBody);
    return json({ conversion: recordConversion(ctx, { lead_id: rc.params.id, outcome: 'won', amount: input.amount, vehicle_id: input.vehicle_id, actor: rc.actor }) });
  });

  router.post('/api/leads/:id/reopen', async (rc) => {
    lead(rc.params.id);
    const input = await readBody(rc, reopenBody);
    return json({ lead: reopenLead(ctx, rc.params.id, input.to, { reason: input.reason, actor: rc.actor }) });
  });

  router.get('/api/dnc', (rc) => {
    const { limit, offset } = paging(rc, 100, 500);
    const q = queryString(rc.query, 'q', 120);
    const rows = q
      ? ctx.db.table('contact_suppressions').query("platform_user_id LIKE ? ESCAPE '\\' OR reason LIKE ? ESCAPE '\\'", [likePattern(q), likePattern(q)], { orderBy: 'created_at DESC', limit, offset })
      : ctx.db.table('contact_suppressions').findMany({}, { orderBy: 'created_at DESC', limit, offset });
    return json({ suppressions: rows, total: ctx.db.table('contact_suppressions').count() });
  });

  router.post('/api/dnc', async (rc) => {
    const input = await readBody(rc, dncBody);
    return json(suppressContact(ctx, { platform_user_id: input.platform_user_id, reason: input.reason, source: rc.actor, actor: rc.actor }), 201);
  });

  router.get('/api/scoring/:dealerId', (rc) => json({ config: getScoringConfig(ctx, requireDealer(ctx, rc.params.dealerId)) }));

  router.put('/api/scoring/:dealerId', async (rc) => {
    const dealerId = requireDealer(ctx, rc.params.dealerId);
    const input = await readBody(rc, scoringBody);
    return json({ config: updateScoringConfig(ctx, dealerId, { weights: input.weights, thresholds: input.thresholds }, rc.actor) });
  });
}
