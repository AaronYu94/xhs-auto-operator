/**
 * Two read-only views for the 工作台 home, from rows the pipeline already writes:
 * - the acquisition funnel of the last 30 days: every lead found in the window, counted at the furthest stage it ever
 *   reached (its stage history, so a lead contacted and then lost still counts as contacted);
 * - response speed: how long after a lead is found the first message goes out, and who has waited over a day.
 * Small numbers stay counts: a ratio is only given when the step it divides by has at least RATIO_MIN people.
 */
import type { AppContext } from '../app/context.ts';
import type { LeadStage } from '../core/types.ts';
import { STAGE_INDEX } from '../skills/operations/crm/index.ts';

export const INSIGHT_WINDOW_DAYS = 30;
/** Below this many people a percentage misleads (1 of 3 is not "33%"). */
export const RATIO_MIN = 20;
/** The smallest step a "biggest drop" is read from. */
export const DROP_MIN = 5;
export const WAIT_HOURS = 24;

const STEPS: { key: string; label: string; stage: LeadStage }[] = [
  { key: 'found', label: '发现', stage: 'DISCOVERED' },
  { key: 'qualified', label: '合格', stage: 'QUALIFIED' },
  { key: 'contacted', label: '已联系', stage: 'CONTACTED' },
  { key: 'replied', label: '有回复', stage: 'REPLIED' },
  { key: 'appointment', label: '约到店', stage: 'APPOINTMENT' },
  { key: 'visited', label: '到店', stage: 'VISITED' },
  { key: 'won', label: '成交', stage: 'WON' },
];
const SENT = "o.status IN ('SENT','SENT_MANUALLY') AND o.sent_at IS NOT NULL";
const WAITING_STAGES: readonly LeadStage[] = ['QUALIFIED', 'ASSIGNED', 'OUTREACH_READY'];

export interface FunnelStep { key: string; label: string; count: number; ratio: number | null }
export interface FunnelView {
  days: number;
  steps: FunnelStep[];
  /** the step pair where the most people fell out, read only from steps with at least DROP_MIN people */
  drop: { from: string; to: string; before: number; after: number } | null;
}

export function workspaceFunnel(ctx: AppContext, dealerId: string): FunnelView {
  const since = new Date(ctx.clock.now().getTime() - INSIGHT_WINDOW_DAYS * 86400000).toISOString();
  const leads = ctx.db.all<{ id: string; stage: LeadStage }>('SELECT id, stage FROM leads WHERE dealer_id = ? AND created_at >= ?', dealerId, since);
  const furthest = new Map(leads.map((l) => [l.id, l.stage === 'LOST' ? 0 : STAGE_INDEX[l.stage]]));
  const history = ctx.db.all<{ lead_id: string; to_stage: LeadStage }>(
    `SELECT t.lead_id, t.to_stage FROM lead_stage_transitions t JOIN leads l ON l.id = t.lead_id
     WHERE l.dealer_id = ? AND l.created_at >= ? AND t.to_stage <> 'LOST'`,
    dealerId,
    since,
  );
  for (const h of history) furthest.set(h.lead_id, Math.max(furthest.get(h.lead_id) ?? 0, STAGE_INDEX[h.to_stage]));
  const reach = [...furthest.values()];
  const steps: FunnelStep[] = STEPS.map((s, i) => {
    const count = i === 0 ? reach.length : reach.filter((x) => x >= STAGE_INDEX[s.stage]).length;
    return { key: s.key, label: s.label, count, ratio: null };
  });
  // The biggest drop is where the most people fell out (20 of 25 lost matters more than 5 of 5 not yet replied).
  let drop: FunnelView['drop'] = null;
  let mostLost = 0;
  for (let i = 1; i < steps.length; i++) {
    const before = steps[i - 1]!.count;
    const after = steps[i]!.count;
    if (before >= RATIO_MIN) steps[i]!.ratio = Math.round((after / before) * 1000) / 1000;
    if (before >= DROP_MIN && before - after > mostLost) {
      mostLost = before - after;
      drop = { from: steps[i - 1]!.label, to: steps[i]!.label, before, after };
    }
  }
  return { days: INSIGHT_WINDOW_DAYS, steps, drop };
}

export interface SpeedView {
  days: number;
  /** median time from a lead being found to its first sent message, over leads found in the window; null when none */
  median_ms: number | null;
  measured: number;
  /** leads ready to be contacted, found over WAIT_HOURS ago, with nothing sent yet */
  waiting: number;
  /** of those, how many already have a message written and waiting for review */
  waiting_drafted: number;
  examples: { id: string; username: string; waited_ms: number; drafted: boolean; href: string }[];
}

export function responseSpeed(ctx: AppContext, dealerId: string): SpeedView {
  const nowMs = ctx.clock.now().getTime();
  const since = new Date(nowMs - INSIGHT_WINDOW_DAYS * 86400000).toISOString();
  const firsts = ctx.db.all<{ created_at: string; first_sent: string }>(
    `SELECT l.created_at, MIN(o.sent_at) AS first_sent FROM leads l JOIN outreach o ON o.lead_id = l.id
     WHERE l.dealer_id = ? AND l.created_at >= ? AND ${SENT} GROUP BY l.id`,
    dealerId,
    since,
  );
  const deltas = firsts.map((r) => Date.parse(r.first_sent) - Date.parse(r.created_at)).filter((d) => Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const median = deltas.length === 0 ? null : deltas.length % 2 ? deltas[(deltas.length - 1) / 2]! : (deltas[deltas.length / 2 - 1]! + deltas[deltas.length / 2]!) / 2;
  const cutoff = new Date(nowMs - WAIT_HOURS * 3600000).toISOString();
  // "written and waiting for review" means a draft someone can approve now, not a draft the guards blocked.
  const waiting = ctx.db.all<{ id: string; username: string; created_at: string; drafted: number }>(
    `SELECT l.id, l.username, l.created_at,
            EXISTS (SELECT 1 FROM outreach r WHERE r.lead_id = l.id AND r.status = 'READY_FOR_REVIEW') AS drafted
       FROM leads l
     WHERE l.dealer_id = ? AND l.suppressed = 0 AND l.stage IN (${WAITING_STAGES.map(() => '?').join(',')}) AND l.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND ${SENT})
     ORDER BY l.score DESC, l.created_at ASC`,
    dealerId,
    ...WAITING_STAGES,
    cutoff,
  );
  const q = '?dealer=' + encodeURIComponent(dealerId);
  return {
    days: INSIGHT_WINDOW_DAYS,
    median_ms: median,
    measured: deltas.length,
    waiting: waiting.length,
    waiting_drafted: waiting.filter((w) => w.drafted).length,
    examples: waiting.slice(0, 3).map((w) => ({
      id: w.id,
      username: w.username,
      waited_ms: nowMs - Date.parse(w.created_at),
      drafted: Boolean(w.drafted),
      href: '/leads/' + encodeURIComponent(w.id) + q,
    })),
  };
}
