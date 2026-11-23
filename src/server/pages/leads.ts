import { automaticMessageView, type AutomaticMessageView } from '../automatic-message-state.ts';
import { presentBusinessRun } from '../business-history.ts';
import { getTaskLeadResults } from '../lead-task-results.ts';
import { leadTaskBatches } from '../lead-task-batches.ts';
import { LEAD_ORIGINS_SQL, taskTitle } from '../lead-origins.ts';
import { contactVersion } from '../../skills/operations/crm/contact.ts';
import { messageQueueBucket } from '../message-queue.ts';
import { currentBuyerCount } from '../console-metrics.ts';
import { localDateKey } from '../../core/time.ts';
/** 线索: lead inbox cards (§18 — evidence never hidden) and the complete lead detail with outreach review workflow. */
import type { AppContext } from '../../app/context.ts';
import {
  LEAD_STAGES,
  SCORE_TIERS,
  SIGNAL_SOURCE_TYPES,
  type DmChannel,
  type GuardResult,
  type Lead,
  type LeadStage,
  type Outreach,
  type ScoreTier,
} from '../../core/types.ts';
import { getBrandInfo } from '../../domain/automotive-lexicon.ts';
import { avatarHtml as avatar } from './components.ts';
import { DM_SEND_IN_PROGRESS_MARK, DM_SEND_UNKNOWN_MARK } from '../../providers/xhs/dm-send.ts';
import { SCREEN_ROLE_LABEL, type ScreenRole } from '../../skills/acquisition/lead-discovery/buyer-screen.ts';
import { lostReasonText } from '../../skills/operations/crm/index.ts';
import { UNKNOWN_MODEL_LABEL, getLeadDetail, type LeadDetail } from '../../skills/operations/analytics/index.ts';
import { listOutreachQueue, type OutreachQueueItem } from '../../skills/sales/outreach/index.ts';
import { queryString, type Reply, type RequestContext } from '../http.ts';
import { inboxQueryFrom, leadInbox, type LeadCardView } from '../api/leads.ts';
import { WORKFLOW_LABEL, DATA_MODE, LEAD_STAGE, PURCHASE_STAGE, TIER, actorPill, ago, appointmentStatusPill, cny, dataBody, dataModePill, emptyState, esc, fmtTime, href, leadStagePill, messageStatusPill, outreachStatusPill, pill, scoreBars, sectionHead, sourceLink, table, tierPill, previewText, unfinishedButton, rovi, roviTag } from '../render.ts';
import { hint } from '../hint.ts';
import { humanActor, humanAgent, humanCapability, scrubInternals } from '../humanize.ts';
import { isRecentCheck } from './connection-state.ts';
import { decisionText, decisionTitle } from './decision-view.ts';
import { dealerTz, latestCapability, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

const SOURCE_LABEL: Record<string, string> = { post: '发布笔记', comment: '评论', profile: '主页笔记', reply: '私信回复', import: '导入' };
const TIMEFRAME_LABEL: Record<string, string> = { this_week: '本周', soon: '近期', this_month: '本月内', within_3_months: '三个月内', later: '较晚/观望' };

/**
 * 「AI 复核」 (older rows: 「大模型复核」) is how the pipeline names itself in stored reasons and evidence labels. A salesperson reads what
 * actually happened: the AI read the person's own words. The stored text is untouched — this only rewrites the display.
 */
function sayHuman(text: string | null | undefined): string {
  return scrubInternals(text)
    .replace(/信号距今/g, '评分时信号距当时')
    .replace(/(?:大模型|AI )复核（不是本地在市买家）[：:]\s*/g, 'Rovi 看过他的原话：')
    .replace(/(?:大模型|AI )复核[：:]\s*/g, 'Rovi 看过他的原话：')
    .replace(/(?:大模型|AI )复核/g, 'Rovi 看过原话')
    // 「阈值」 is a word from the scoring config, not from a showroom: the number stays, the sentence changes.
    .replace(/线索分\s*(\d+)（[^）]*）达到(候选|合格)阈值\s*(\d+)/g, (_m, score, kind, cut) => `意向 ${score} 分，超过 ${cut} 分就算${kind}`)
    .replace(/达到(候选|合格)阈值\s*[（(]?≥?\s*(\d+)\s*[)）]?/g, (_m, kind, cut) => `超过 ${cut} 分就算${kind}`)
    .replace(/线索分\s*(\d+)\s*低于自动发送阈值\s*(\d+)[，,]?\s*需人工审核/g, (_m, score, cut) => `意向 ${score} 分，没超过 ${cut} 分，发之前要人工看一眼`)
    .replace(/线索分\s*(\d+)\s*低于合格阈值\s*(\d+)/g, (_m, score, cut) => `意向 ${score} 分，没超过 ${cut} 分`)
    .replace(/线索分\s*(\d+)/g, (_m, score) => `意向 ${score} 分`)
    // a scrubbed English state leaves a dangling separator behind: 「账号健康（，健康分100）」
    .replace(/[（(]\s*[，,、]\s*/g, '（')
    // an English state scrubbed out of the middle of a sentence leaves an empty bracket behind
    .replace(/[（(]\s*[)）]/g, '');
}

/**
 * Evidence comes in two lengths: a label ('询问现车') and a sentence ('AI 看过他的原话：本人在等车提车配置…').
 * A 20-character sentence in a tag is not a tag, so the short ones stay chips and the long ones become read-as-text
 * lines underneath. Mixing both in one wrapping chip row is what made this look like generated filler.
 */
function evidenceBlock(items: { label: string; quote?: string | null }[], limit: number): string {
  const seen = items.slice(0, limit).map((e) => ({ text: sayHuman(e.label), quote: e.quote ?? '' }));
  const chips = seen.filter((e) => Array.from(e.text).length <= 12);
  const lines = seen.filter((e) => Array.from(e.text).length > 12);
  return `${chips.length ? `<div class="chips">${chips.map((e) => `<span class="ev" title="${esc(e.quote)}">${esc(e.text)}</span>`).join('')}</div>` : ''}${
    lines.length ? `<ul class="ev-lines">${lines.map((e) => `<li title="${esc(e.quote)}">${esc(e.text)}</li>`).join('')}</ul>` : ''
  }`;
}

/** 一个车型名里的英文品牌一律显示中文：`XPeng G6` → `小鹏 G6`，`BMW` → `宝马`。 */
function zhModelLabel(label: string): string {
  const s = String(label ?? '').trim();
  if (!s) return label;
  const head = s.split(' ')[0] ?? '';
  const zh = getBrandInfo(head)?.brand_zh;
  if (!zh) return label;
  const rest = s.slice(head.length).trim();
  return rest ? `${zh} ${rest}` : zh;
}

/** The 10 pre-send guards (ARCHITECTURE §6), in the words of the person who has to act on them. */
const GUARD_LABEL: Record<GuardResult['check'], string> = {
  duplicate: '有没有重复私信',
  previous_contact: '以前联系过没有',
  factual_verification: '说的价格和政策对不对',
  account_health: '这个号状态好不好',
  rate_limit: '今天发得多不多',
  platform_rules: '有没有踩小红书的规矩',
  negative_feedback: '对方是不是说过别再联系',
  approval_policy: '需不需要人工审一遍',
  provider_capability: '这个号现在能不能发',
  ownership: '是不是该由这个号来发',
};

/**
 * Score factors are stored with the reason the engine wrote at the time, and older rows still carry English state
 * names. The page renders them through the same 说人话 pass as everything else.
 */
const humanFactors = <T extends { reason: string }>(factors: readonly T[]): T[] => factors.map((f) => ({ ...f, reason: sayHuman(scrubInternals(f.reason)) }));

/** 0–100% is a precision the system does not have; three plain words are honest. */
const confidenceWord = (confidence: number): string => (confidence >= 0.8 ? '很确定' : confidence >= 0.55 ? '比较确定' : '不太确定');

const ISO_TIME_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g;
const ACTOR_RE = /\b(?:operator|user|agent|system):[^\s，。、）)]+/g;

/**
 * The manual-send steps are written by the outreach skill, which has no timezone and no display names. The page puts
 * them in the store's own clock and words: an ISO stamp becomes `09/20 09:18`, `operator:张三` becomes 张三.
 */
function humanInstruction(step: string, tz: string): string {
  return scrubInternals(step)
    .replace(ISO_TIME_RE, (m) => fmtTime(m, tz))
    .replace(ACTOR_RE, (m) => humanActor(m))
    .replace(/\b(?:REQUIRES_REVIEW|REQUIRES_AUTH|UNAVAILABLE|AVAILABLE|SENT_MANUALLY|SENT|FAILED|PENDING)\b\s*[:：]?\s*/g, '')
    .trim();
}

function options<T extends string>(values: readonly T[], selected: string | undefined, label: (v: T) => string, empty: string): string {
  return `<option value="">${esc(empty)}</option>${values.map((x) => `<option value="${esc(x)}"${x === selected ? ' selected' : ''}>${esc(label(x))}</option>`).join('')}`;
}

/**
 * What the words on this page mean, for the states this store actually has (counted live). Every definition describes
 * a real rule in the pipeline: tiers come from the scoring thresholds, stages from the CRM funnel, and the close
 * reasons from what was recorded when the lead was closed.
 */
const TIER_MEANING: Partial<Record<ScoreTier, string>> = {
  immediate: '分数最高的一档：本人在问价格或现车，且就在目标地区，当天联系',
  high_intent: '有明确购车动作（问落地价、问提车周期、已试驾），优先联系',
  qualified: '达到合格线，可以分配账号并写私信',
  candidate: '有购车迹象但证据还不够，先继续观察，新的发言会重新评分',
  none: '未达候选线，只作为公开信号留存，不进入跟进',
};

const STAGE_MEANING: Partial<Record<LeadStage, string>> = {
  DISCOVERED: '刚从公开内容里发现，还没评分',
  CANDIDATE: '分数未到合格线，暂不联系',
  QUALIFIED: '已达合格线，等待分配负责账号',
  ASSIGNED: '已分配账号，等待生成私信',
  OUTREACH_READY: '私信草稿已写好，等你审核后在小红书人工发送',
  CONTACTED: '销售已发出私信，等待对方回复',
  REPLIED: '对方回复了，对话在「对话」页',
  SALES_QUALIFIED: '销售确认了预算、车型和时间，是真实购车需求',
  CONTACT_ACQUIRED: '已拿到联系方式',
  APPOINTMENT: '已约好到店时间',
  VISITED: '已到店',
  NEGOTIATING: '正在谈价',
  WON: '已成交',
  LOST: '不再跟进。可能是机器判定不是目标客户，也可能是销售跟进后放弃',
};

/** Close reasons (`lost_reason`) and the screen verdicts recorded with them. */
const CLOSE_MEANING: Record<string, string> = {
  llm_screen: 'Rovi 看过他的原话后，判断他不是本地要买车的人，自动关掉（具体判断见下一组）',
  industry_account: '研究对方主页时，按账号名认出是门店或销售账号',
  out_of_area: '本人确实在买车，但 IP 属地或本人写明的地点不在经营目标指定的地区',
  owner: '本人已经买了或已下订，不在市场上',
  dealer: '车商、销售或中介，在评论区招揽客户',
  advice: '在回答或建议别人，本人没有表达购车需求',
  chatter: '闲聊、吐槽、玩笑，与购车无关',
  buyer: '本人在买车（这一档只有在地区不符时才会被关闭）',
};

function legend(ctx: AppContext, dealerId: string): string {
  const cells = (sql: string, label: (key: string) => string, meaning: Record<string, string | undefined>) =>
    ctx.db
      .all<{ k: string | null; n: number }>(sql, dealerId)
      .filter((r) => r.k !== null && meaning[r.k])
      .map((r) => `<div class="legend-term">${esc(label(r.k as string))}<span class="legend-n">${esc(r.n)}</span></div><div>${esc(meaning[r.k as string] ?? '')}</div>`);

  const tiers = cells(
    "SELECT tier AS k, COUNT(*) AS n FROM leads WHERE dealer_id = ? AND stage NOT IN ('LOST','WON') GROUP BY tier",
    (k) => TIER[k as ScoreTier]?.[0] ?? k,
    TIER_MEANING,
  );
  const stages = cells('SELECT stage AS k, COUNT(*) AS n FROM leads WHERE dealer_id = ? GROUP BY stage', (k) => LEAD_STAGE[k as LeadStage]?.[0] ?? k, STAGE_MEANING);
  const closed = cells("SELECT lost_reason AS k, COUNT(*) AS n FROM leads WHERE dealer_id = ? AND stage = 'LOST' GROUP BY lost_reason", (k) => sayHuman(lostReasonText(k)), CLOSE_MEANING);
  const verdicts = cells(
    `SELECT json_extract(e.details, '$.role') AS k, COUNT(*) AS n FROM audit_events e
     WHERE e.action = 'lead.rescreened' AND e.entity_id IN (SELECT id FROM leads WHERE dealer_id = ?) GROUP BY k`,
    (k) => (k === 'out_of_area' ? '不在目标地区' : (SCREEN_ROLE_LABEL[k as ScreenRole] ?? k)),
    CLOSE_MEANING,
  );
  const block = (title: string, list: string[]) => (list.length ? `<h4 class="legend-head">${esc(title)}</h4><div class="legend-grid">${list.join('')}</div>` : '');
  const body = [
    block('意向分层（数字是当前进行中的线索数）', tiers),
    block('阶段（数字含已关闭线索）', stages),
    block('关闭原因', closed),
    block('Rovi 看过原话后的判断', verdicts),
  ].join('');
  if (!body) return '';
  return `<details class="legend"><summary>这些状态代表什么</summary><div class="legend-body">${body}<div class="legend-note">关闭的线索不会被删除。${hint([
    '原话、出处和判断理由都留着，点「显示已流失 / 已成交」就能看到。',
    '要是判断错了，打开那条线索可以重新打开它。',
  ])}</div></div></details>`;
}

/**
 * How many different values each filter could pick from **in the list the operator is looking at** (open leads, or all
 * of them when 已流失 is shown). A dropdown that cannot split that list is dead furniture and is not rendered.
 */
function filterVariants(ctx: AppContext, dealerId: string, openOnly: boolean): { stage: number; source_type: number } {
  const scope = openOnly ? " AND l.stage NOT IN ('LOST', 'WON')" : '';
  const count = (expr: string, from = 'leads l') => Number(ctx.db.get<{ n: number }>(`SELECT COUNT(DISTINCT ${expr}) AS n FROM ${from} WHERE l.dealer_id = ?${scope}`, dealerId)?.n ?? 0);
  return {
    stage: count('l.stage'),
    source_type: count('s.source_type', 'lead_signals s JOIN leads l ON l.id = s.lead_id'),
  };
}

const closedCount = (ctx: AppContext, dealerId: string): number =>
  Number(ctx.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM leads WHERE dealer_id = ? AND stage IN ('LOST', 'WON')", dealerId)?.n ?? 0);

/**
 * The inbox is a work table, not a set of cards: every lead is one row, and the things a salesperson needs are
 * aligned into three regions. Identity/quote links open the lead; source and disclosures keep their own controls.
 * Narrow screens stack the regions, retaining source provenance.
 */
const ROW_STATUS: Record<string, { text: string; tone: 'wait' | 'stop' | 'calm' }> = {
  READY_FOR_REVIEW: { text: '私信待审核', tone: 'wait' },
  APPROVED: { text: '待人工发送', tone: 'wait' },
  BLOCKED: { text: '私信发送受阻', tone: 'stop' },
  FAILED: { text: '发送失败', tone: 'stop' },
  SENT: { text: '已发送', tone: 'calm' },
  SENT_MANUALLY: { text: '已发送', tone: 'calm' },
  DRAFT: { text: '草稿', tone: 'calm' },
  CANCELLED: { text: '私信已作废', tone: 'calm' },
};

/** What this lead is waiting for (the status column). */
function rowStatus(c: Pick<LeadCardView, 'suppressed' | 'stage' | 'outreach_status' | 'assigned_account' | 'tier'>): { text: string; tone: 'wait' | 'stop' | 'calm' } {
  if (c.suppressed) return { text: '勿扰', tone: 'stop' };
  if (c.stage === 'LOST') return { text: '已流失', tone: 'calm' };
  if (c.stage === 'WON') return { text: '已成交', tone: 'calm' };
  const outreach = c.outreach_status ? ROW_STATUS[c.outreach_status] : undefined;
  if (outreach) return outreach;
  if (c.stage === 'OUTREACH_READY' && !c.outreach_status) return { text: '未找到私信草稿', tone: 'stop' };
  if (['REPLIED', 'SALES_QUALIFIED', 'CONTACT_ACQUIRED', 'APPOINTMENT', 'VISITED', 'NEGOTIATING'].includes(c.stage)) return { text: LEAD_STAGE[c.stage][0], tone: 'wait' };
  if (!c.assigned_account) return { text: c.tier === 'candidate' || c.tier === 'none' ? '继续观察' : '待分配账号', tone: 'calm' };
  return { text: '待写私信', tone: 'wait' };
}

/**
 * Row preview of the signal: Xiaohongshu topic tags (`#小鹏[话题]#`) and emoji codes (`[哭惹R]`) are dropped so the
 * sentence is readable at a glance. The stored text is untouched; the detail page shows it verbatim.
 */
/** 'IP属地：浙江' is long in a row; the qualifier stays (it is not a stated place), the punctuation goes. */
const shortPlace = (label: string): string => label.replace(/^IP属地[:：]\s*/, 'IP 属地 ');

/** A model label that only names the brand repeats on every row of a single-brand store: drop it. */
const namesModel = (label: string): boolean => label !== UNKNOWN_MODEL_LABEL && /[\s\d]/.test(label);

/** Recommendation is a triage label, not a promise of purchase or permission to contact. */
function followUpLabel(c: Pick<LeadCardView, 'suppressed' | 'stage' | 'tier'>): string {
  if (c.suppressed) return '请勿联系';
  if (c.stage === 'WON') return '已成交';
  if (c.stage === 'LOST') return '已结束';
  if (['REPLIED', 'SALES_QUALIFIED', 'CONTACT_ACQUIRED', 'APPOINTMENT', 'VISITED', 'NEGOTIATING'].includes(c.stage)) return '继续跟进';
  if (c.tier === 'immediate' || c.tier === 'high_intent') return '优先跟进';
  if (c.tier === 'qualified') return '可以跟进';
  return '先观察';
}

function leadFollowUpAction(
  lead: Pick<LeadCardView, 'lead_id' | 'suppressed' | 'stage' | 'has_phone' | 'has_wechat'>,
  dealerId: string,
  hasConversation: boolean,
  primary = false,
): string {
  const cls = 'btn btn-sm ' + (primary ? 'btn-primary' : 'btn-ghost');
  if (hasConversation) {
    return `<a class="${cls}" href="${esc(href('/conversations', { dealer: dealerId, lead: lead.lead_id, record: '1' }))}">查看对话</a>`;
  }
  const eligible = ['QUALIFIED', 'ASSIGNED', 'OUTREACH_READY'].includes(lead.stage);
  if (lead.suppressed || lead.has_phone || lead.has_wechat || !eligible) return '';
  return `<div class="lead-action" data-lead-follow-up><button class="${cls}" type="button" data-start-follow-up="${esc(href(`/api/leads/${lead.lead_id}/start-followup`, { dealer: dealerId }))}">开始跟进</button><p class="small muted" data-follow-up-status role="status"></p></div>`;
}

const ROW_COLUMNS = ['客户与意向', '搜索词与来源任务', '跟进与操作'] as const;

/**
 * Avatar of a person or a managed account. Xiaohongshu images are fetched through the console's own proxy
 * (`/media/xhs-image`, xhscdn only); when the platform never showed an avatar the circle keeps the first character of
 * the name, so an unknown face never looks like a stock photo.
 */
function leadRow(c: LeadCardView, dealerId: string, nowMs: number, tz: string, returnTo = '', taskScoped = false, automatic: AutomaticMessageView | null = null, automaticEnabled = false, hasConversation = false): string {
  const hot = c.tier === 'high_intent' || c.tier === 'immediate';
  const status = automatic ? {text: automatic.title, tone: automatic.bucket === 'needs_human' ? 'stop' : 'wait'} : rowStatus(c);
  const nextLabel = c.suppressed || ['LOST', 'WON'].includes(c.stage) ? '查看记录' : c.stage === 'APPOINTMENT' ? '查看预约' : ['REPLIED', 'SALES_QUALIFIED', 'CONTACT_ACQUIRED', 'VISITED', 'NEGOTIATING'].includes(c.stage) ? '跟进客户' : c.outreach_status === 'READY_FOR_REVIEW' && !automaticEnabled ? '审核私信' : c.stage === 'OUTREACH_READY' && !c.outreach_status ? '核对记录' : !c.assigned_account ? '查看并分配' : '查看跟进';
  const actionAnchor = c.stage === 'APPOINTMENT' ? '#appointments' : c.outreach_status ? '#outreach' : '';
  const action = leadFollowUpAction(c, dealerId, hasConversation);
  const assignmentStale = !c.assigned_account ? ' data-follow-up-unassigned' : '';

  const facts = [shortPlace(c.location_label), namesModel(c.model_label) ? zhModelLabel(c.model_label) : '', ago(c.source.signal_at, nowMs)].filter(Boolean);
  const chips = c.intent_chips.slice(0, 2).map(sayHuman);
  const restChips = c.intent_chips.slice(2).map(sayHuman);
  const sourceType = c.source.type ? (SOURCE_LABEL[c.source.type] ?? c.source.type) : '来源未知';
  const quote = c.original_signal ? previewText(c.original_signal) : '';
  // a note's own text already IS the quote: repeating its title in the source column says nothing
  const title = c.source.post_title && !quote.includes(c.source.post_title) ? c.source.post_title : '';
  const post = title ? `${esc(sourceType)}《${esc(title)}》` : esc(sourceType);
  const originLine = (o: LeadCardView['origins'][number]) => `<div class="lead-origin-match"><strong>${o.query_text ? `搜索词「${esc(o.query_text)}」` : '未记录搜索词'}</strong>${taskScoped ? '' : `<div>${o.workflow_run_id ? `<a class="link" href="${esc(href('/leads', { ...Object.fromEntries(new URLSearchParams(returnTo.split('?')[1] ?? '')), dealer: dealerId, workflow_run_id: o.workflow_run_id, goal_id:undefined, search_term: undefined, offset: undefined }))}">${esc(sayHuman(o.task_title))}</a><span class="tiny muted"> · ${esc(fmtTime(o.task_started_at, tz, true))}</span>` : '未记录任务'}</div>`}</div>`;
  return `<div class="lead-row${hot ? ' is-hot' : ''}" data-follow-up-context>
  <div class="lead-customer">
    <div class="lead-identity">${avatar(c.username, c.avatar_url)}<a class="lead-open primary" aria-label="${esc(`查看${c.username}的线索`)}" href="${esc(href(`/leads/${c.lead_id}`, { dealer: dealerId, return: returnTo || undefined }))}">${esc(c.username)}</a><span class="small">${esc(followUpLabel(c))}</span></div>
    <a class="lead-row-quote" href="${esc(href(`/leads/${c.lead_id}`, { dealer: dealerId, return: returnTo || undefined }))}">${esc(chips.join('；') || quote || '（还没有保存该范围的客户原话）')}</a>
    <div class="small muted">${facts.map(esc).join(' · ')}${c.has_phone ? ' · 已获手机' : ''}${c.has_wechat ? ' · 已获微信' : ''}</div>
    <details class="lead-reason-details"><summary>意向 ${esc(Math.round(c.score))} · ${esc(TIER[c.tier][0])} · 查看依据与完整原话</summary><p>${esc(c.original_signal)}</p><p>${esc([...chips, ...restChips].join('；') || '暂无更多依据')}</p></details>
  </div>
  <div class="lead-col-origin">${c.origins[0] ? originLine(c.origins[0]) : `<strong>未记录搜索词</strong>${taskScoped ? '' : '<div>未记录任务</div>'}`}${c.origins.length > 1 ? `<details><summary>更多匹配（${c.origins.length - 1}）</summary>${c.origins.slice(1).map(originLine).join('')}</details>` : ''}<div class="tiny muted">${post}${c.source.url ? ` · ${sourceLink(c.source.url, '原帖')}` : ''}</div></div>
  <div class="lead-followup"><strong class="is-${status.tone}" data-follow-up-stale${assignmentStale}>${esc(status.text)}</strong><span class="small muted" data-follow-up-stale${assignmentStale}>${esc(LEAD_STAGE[c.stage][0])}</span><span class="lead-account small muted" data-follow-up-owner data-follow-up-name="${esc(c.assigned_account?.nickname ?? '')}">${c.assigned_account ? `${avatar(c.assigned_account.nickname,c.assigned_account.avatar_url,'avatar-sm')}${esc(c.assigned_account.nickname)}` : '未分配'}</span>${action || `<a class="link small" href="${esc(href(`/leads/${c.lead_id}`, { dealer: dealerId, return: returnTo || undefined }))}${actionAnchor}">${nextLabel}</a>`}</div>
</div>`;
}

export function leadsPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  if (!dealer) return renderPage(env, rc, { title: '线索', active: 'leads', dealer: null, dealers, h1: '线索', subtitle: '尚未配置门店', body: noDealerBody() });
  const originalQuery = new URLSearchParams(rc.query);
  const customerKeys = ['goal_id','q','tier','location','stage','contact','search_term','discovered_from','discovered_to','account_id','brand','model','from','to','data_mode','actor_type','source_type','closed'];
  const taskMode = rc.query.get('view') !== 'all' && (rc.query.has('workflow_run_id') || rc.query.get('view') === 'tasks' || !customerKeys.some(key => rc.query.has(key)));
  const batches = taskMode ? leadTaskBatches(ctx,dealer.id,rc.query) : null;
  const effective = new URLSearchParams(rc.query);
  if (taskMode && !effective.has('workflow_run_id') && effective.get('collapsed') !== '1' && batches?.items[0]) effective.set('workflow_run_id',batches.items[0].id);
  if (taskMode) effective.set('view','tasks');
  rc = {...rc,query:effective};
  const q = inboxQueryFrom(rc, dealer.id);
  const counts = { total: 0 };
  const cards = taskMode && !q.workflow_run_id ? [] : leadInbox(ctx, q, counts);
  const nowMs = ctx.clock.now().getTime();
  const f = q.filters;
  // Only filters that can actually split this store's leads are shown; the rest live under 更多筛选 (and always appear
  // when they carry a value, so a filter from a bookmarked URL can still be seen and cleared).
  const variants = filterVariants(ctx, dealer.id, q.open_only !== false);
  const tz = dealerTz(dealer);
  const tasks = ctx.db.table('workflow_runs').query(`dealer_id=? AND (workflow='lead_discovery' OR id IN (SELECT workflow_run_id FROM workflow_signal_hits WHERE dealer_id=?) OR id=?)`, [dealer.id,dealer.id,q.workflow_run_id ?? ''], { orderBy: 'started_at DESC', limit: 50 });
  if (q.workflow_run_id && !tasks.some(t => t.id === q.workflow_run_id)) tasks.unshift(ctx.db.table('workflow_runs').require(q.workflow_run_id));
  const terms = ctx.db.all<{query_text:string}>(`SELECT DISTINCT o.query_text FROM (${LEAD_ORIGINS_SQL}) o JOIN leads l ON l.id=o.lead_id WHERE l.dealer_id=? AND o.query_text IS NOT NULL ${q.workflow_run_id ? 'AND o.workflow_run_id=?' : ''} ${q.goal_id ? 'AND o.workflow_run_id IN (SELECT id FROM workflow_runs WHERE dealer_id=? AND goal_id=?)' : ''} ORDER BY o.query_text LIMIT 100`, dealer.id,...(q.workflow_run_id ? [q.workflow_run_id] : []),...(q.goal_id ? [dealer.id,q.goal_id] : [])).map(r => r.query_text);
  if (q.search_term && !terms.includes(q.search_term)) terms.push(q.search_term);
  const bar = [
    ...(taskMode ? [`<input type="hidden" name="workflow_run_id" value="${esc(q.workflow_run_id ?? '')}">`] : [`<label>来源任务<select name="workflow_run_id" data-lead-task-filter aria-label="来源任务">${options(tasks.map(t => t.id), q.workflow_run_id, id => { const run = tasks.find(t => t.id === id)!; return `${taskTitle(ctx,run)} · ${fmtTime(run.started_at,tz,true)}`; }, '全部任务的线索池')}</select></label>`]),
    `<label>搜索词<select name="search_term" aria-label="搜索词">${options(terms,q.search_term,x => x,'全部搜索词')}</select></label>`,
    `<input type="text" name="q" value="${esc(q.q ?? '')}" placeholder="用户 / 原话 / 车型" aria-label="搜索">`,
    `<select name="tier" aria-label="分层">${options(SCORE_TIERS, q.tier, (t) => TIER[t][0], '全部分层')}</select>`,
    `<input type="text" name="location" value="${esc(f.location ?? '')}" placeholder="地区">`,
  ];
  const more: string[] = [];
  const offer = (html: string, usable: boolean) => {
    if (usable) more.push(html);
  };
  offer(
    `<select name="stage" aria-label="阶段">${options(LEAD_STAGES, f.stage, (x) => LEAD_STAGE[x][0], '全部阶段')}</select>`,
    Boolean(f.stage) || variants.stage > 1,
  );
  offer(
    `<select name="source_type" aria-label="信号类型">${options(SIGNAL_SOURCE_TYPES, f.source_type, (x) => SOURCE_LABEL[x] ?? x, '全部信号类型')}</select>`,
    Boolean(f.source_type) || variants.source_type > 1,
  );
  const moreActive = Boolean(f.stage || f.source_type);
  const openQuery = new URLSearchParams(rc.query);
  for (const key of ['closed', 'stage', 'offset']) openQuery.delete(key);
  const scopeParts: string[] = [];
  if (q.workflow_run_id && (!taskMode || !batches?.items.some(t => t.id === q.workflow_run_id))) {
    const run = ctx.db.table('workflow_runs').require(q.workflow_run_id);
    scopeParts.push(`任务：${taskTitle(ctx,run)} · ${fmtTime(run.started_at,tz,true)}`);
  }
  if (q.search_term) scopeParts.push(`搜索词：${q.search_term}`);
  if (q.goal_id) scopeParts.push(`目标：${sayHuman(ctx.db.table('operator_goals').require(q.goal_id).text)}`);
  if (q.discovered_from || q.discovered_to) scopeParts.push(`入库日期：${q.discovered_from ?? '不限起始'} 至 ${q.discovered_to ?? '不限结束'}`);
  const scopeQuery = new URLSearchParams(rc.query);
  for (const key of ['workflow_run_id', 'search_term', 'goal_id', 'discovered_from', 'discovered_to', 'offset']) scopeQuery.delete(key);
  scopeQuery.set('view','all');
  const scopeNotice = scopeParts.length ? `<div class="row small lead-scope" aria-label="当前线索范围"><strong>当前范围</strong><span>${esc(scopeParts.join(' · '))}</span><a class="link" href="${esc(href('/leads', Object.fromEntries(scopeQuery)))}">移除范围</a></div>` : '';
  const filters = `<form class="filters" method="get" action="/leads">
  <input type="hidden" name="dealer" value="${esc(dealer.id)}">
  ${['view', 'task_q', 'task_state', 'task_offset', 'goal_id', 'discovered_from', 'discovered_to', 'closed', 'account_id', 'brand', 'model', 'from', 'to', 'data_mode', 'actor_type', 'limit'].map(key => rc.query.get(key) ? `<input type="hidden" name="${key}" value="${esc(rc.query.get(key)!)}">` : '').join('')}
  ${bar.join('\n  ')}
  <select name="contact" aria-label="联系方式">${options(['any', 'phone', 'wechat', 'none'] as const, q.contact, x => ({any:'已有联系方式',phone:'已获手机',wechat:'已获微信',none:'未留联系方式'}[x]), '全部留资状态')}</select>
  <button class="btn btn-ink btn-sm" type="submit">筛选</button>
  <a class="btn btn-ghost btn-sm" href="${esc(href('/leads', { dealer: dealer.id, view: taskMode ? 'tasks' : 'all', workflow_run_id:q.workflow_run_id }))}">清除</a>
  ${
    q.open_only === false || f.stage
      ? `<a class="btn btn-ghost btn-sm" href="${esc(href('/leads', Object.fromEntries(openQuery)))}">只看进行中</a>`
      : `<a class="btn btn-ghost btn-sm" href="${esc(href('/leads', { ...Object.fromEntries(rc.query), closed: '1' }))}">显示已流失 / 已成交${taskMode ? '' : `（${esc(closedCount(ctx, dealer.id))}）`}</a>`
  }
  ${
    more.length
      ? `<details class="filters-more"${moreActive ? ' open' : ''}><summary>更多筛选${moreActive ? '（已启用）' : ''}</summary><div class="filters-more-row">${more.join('')}${unfinishedButton('lead_filters_more', '品牌 · 负责账号 · 日期')}</div></details>`
      : unfinishedButton('lead_filters_more', '品牌 · 负责账号 · 日期')
  }
</form>`;
  const prev = q.offset > 0 ? `<a class="btn btn-ghost btn-sm" href="${esc(href('/leads', { ...Object.fromEntries(rc.query), offset: Math.max(0, q.offset - q.limit) }))}">上一页</a>` : '';
  const next = q.offset + cards.length < counts.total ? `<a class="btn btn-ghost btn-sm" href="${esc(href('/leads', { ...Object.fromEntries(rc.query), offset: q.offset + q.limit }))}">下一页</a>` : '';
  // Filters, the extra filters and the legend used to sit on three separate lines above the list. They are one row.
  const selectedTask = taskMode && q.workflow_run_id ? batches?.items.find(t => t.id === q.workflow_run_id) ?? {
    ...presentBusinessRun(ctx,dealer.id,ctx.db.table('workflow_runs').require(q.workflow_run_id)),
    customer_count:getTaskLeadResults(ctx,dealer.id,q.workflow_run_id).lead_ids.length,
  } : null;
  const emptyResults = selectedTask?.customer_count === 0
    ? `<div class="empty-state"><p>本次任务未关联客户。${selectedTask.problem ? ` ${esc(selectedTask.problem)}` : ''}</p><a class="link" href="${esc(selectedTask.next_action.href.startsWith('/leads') ? selectedTask.href : selectedTask.next_action.href)}">${esc(selectedTask.next_action.href.startsWith('/leads') ? '查看执行记录' : selectedTask.next_action.label)}</a></div>`
    : emptyState(taskMode && q.workflow_run_id ? '本次任务没有符合当前筛选的客户。可清除筛选，或显示已流失 / 已成交。' : '没有符合条件的线索。');
  const conversationLeads = new Set(ctx.db.all<{ id: string }>(
    `SELECT l.id FROM leads l JOIN json_each(?) visible ON visible.value = l.id
      WHERE l.dealer_id = ? AND (
        EXISTS (SELECT 1 FROM conversations c WHERE c.lead_id = l.id)
        OR (l.suppressed = 0 AND EXISTS (SELECT 1 FROM outreach o WHERE o.lead_id = l.id AND o.status <> 'CANCELLED'))
      )`,
    JSON.stringify(cards.map(c => c.lead_id)), dealer.id,
  ).map(row => row.id));
  const resultsBody = `${sectionHead(q.workflow_run_id || q.goal_id ? '任务线索' : '全部任务的线索池', {
    live: false,
    help: ['每条线索都留着他自己说过的原话、原帖链接，和判断的依据。', '关掉的线索不会删掉，点「显示已流失 / 已成交」还能看到。'],
    right: legend(ctx, dealer.id),
  })}
${scopeNotice}
${taskMode ? `<details class="task-result-filters"${customerKeys.some(key => originalQuery.has(key)) ? ' open' : ''}><summary>筛选本次客户</summary>${filters}</details>` : filters}
<p class="small muted lead-count-summary">${q.workflow_run_id || q.goal_id ? '当前任务范围（按当前开闭与筛选条件）' : '全部任务池'}${q.search_term ? ` · 搜索词「${esc(q.search_term)}」` : ''} · 筛选结果 ${counts.total} 位 · 本页 ${cards.length} 条</p>
${cards.length ? `<div class="lead-list"><div class="lead-head">${(taskMode ? ['客户与意向','搜索词与出处','跟进与操作'] : ROW_COLUMNS).map((h) => `<span>${esc(h)}</span>`).join('')}</div>${cards.map((c) => leadRow(c, dealer.id, nowMs, tz, href('/leads', Object.fromEntries(rc.query)),taskMode, (() => { const row = ctx.db.table('outreach').findOne({lead_id:c.lead_id},{orderBy:'created_at DESC'}); return row ? automaticMessageView(ctx,{kind:'outreach',id:row.id}) : null; })(), Boolean(ctx.automaticMessaging?.enabled), conversationLeads.has(c.lead_id))).join('')}</div>` : emptyResults}
<div class="pager">${prev}${next}</div><style>.lead-list{min-width:0;max-width:100%;container-type:inline-size}.lead-list .lead-head,.lead-list .lead-row{display:grid;grid-template-columns:minmax(0,1.35fr) minmax(0,1fr) minmax(128px,.55fr);gap:clamp(12px,2cqi,24px)}.lead-list .lead-head span{display:block}.lead-list .lead-row{padding:18px 12px;align-items:start}.lead-list .lead-col-origin{display:block;min-width:0;overflow-wrap:anywhere}.lead-list .lead-identity{display:flex;align-items:center;gap:8px;margin-bottom:8px}.lead-list .lead-row-quote{display:block;white-space:normal;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;margin-bottom:6px}.lead-list .lead-followup{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-wrap:anywhere}.lead-list details{position:relative;z-index:2;margin-top:8px;font-size:var(--st-fs-meta)}.lead-list details p{white-space:pre-wrap;overflow-wrap:anywhere}.lead-list .lead-origin-match{line-height:1.7;margin-bottom:8px}.lead-list .lead-origin-match strong{font-size:var(--st-fs-body);color:var(--st-text)}.lead-account{display:flex;align-items:center;gap:6px}.lead-followup .is-stop{color:var(--st-bad)}.lead-followup .is-wait{color:var(--st-gold-ink)}.lead-customer{min-width:0;overflow-wrap:anywhere}.lead-identity .lead-open{min-width:0}.lead-list .lead-open::after{display:none}.filters label{display:flex;flex-direction:column;gap:4px;font-size:var(--st-fs-meta)}.filters label select{max-width:360px;width:100%}@container (max-width:620px){.lead-list .lead-head{display:none}.lead-list .lead-row{grid-template-columns:minmax(0,1fr);gap:14px;padding:18px 0}.lead-list .lead-col-origin{display:block;grid-column:auto;grid-row:auto}.lead-list .lead-followup{padding-top:10px;border-top:1px solid var(--st-line)}.lead-list .lead-followup a{display:inline-flex;min-height:36px;align-items:center}}@media(max-width:900px){.filters label{width:100%}.filters label select{max-width:none}}</style>`;
  const allLink = href('/leads',{dealer:dealer.id,view:'all'});
  const taskLink = (id?: string, collapsed = false, taskOffset?: number) => href('/leads',{...Object.fromEntries(originalQuery),dealer:dealer.id,view:'tasks',task_offset:taskOffset ?? originalQuery.get('task_offset') ?? undefined,workflow_run_id:id,goal_id:undefined,search_term:undefined,offset:undefined,collapsed:collapsed ? '1' : undefined});
  const selected = q.workflow_run_id;
  const selectedOutside = selected && !batches?.items.some(t=>t.id===selected);
  const nav = `<nav class="toolbar lead-view-nav" aria-label="客户视图"><a class="link" href="${esc(taskLink())}"${taskMode ? ' aria-current="page"' : ''}>搜索任务</a><a class="link" href="${esc(allLink)}"${!taskMode ? ' aria-current="page"' : ''}>全部客户（含历史来源）</a><span class="spacer"></span><a class="btn btn-primary btn-sm" href="${esc(href('/operations',{dealer:dealer.id}))}#new-plan">新建寻客任务</a></nav>`;
  const taskToolbar = batches ? `<form class="filters task-toolbar" method="get" action="/leads"><input type="hidden" name="dealer" value="${esc(dealer.id)}"><input type="hidden" name="view" value="tasks"><input name="task_q" value="${esc(batches.search)}" placeholder="搜索任务名称" aria-label="搜索任务名称"><select name="task_state" aria-label="任务执行状态">${options(['PENDING','RUNNING','SUCCEEDED','FAILED','CANCELLED'],batches.state,k=>({PENDING:'等待执行',RUNNING:'执行中',SUCCEEDED:'执行结束',FAILED:'执行失败',CANCELLED:'已取消'}[k] ?? k),'全部执行状态')}</select><button class="btn btn-ink btn-sm">查找任务</button><a class="link" href="${esc(href('/leads',{dealer:dealer.id,view:'tasks'}))}">重置</a><span class="small muted">${batches.total} 次任务</span></form>` : '';
  const batchHtml = batches?.items.map(t => `<section class="lead-batch${selected===t.id ? ' is-selected' : ''}" aria-labelledby="batch-${esc(t.id)}"><div class="lead-batch-head"><time datetime="${esc(t.started_at)}">${esc(fmtTime(t.started_at,tz,true))}</time><div class="lead-batch-title"><h2 id="batch-${esc(t.id)}">${esc(t.title)}</h2><span class="small muted">${t.customer_count} 位客户 · ${esc(t.outcome_label)}${t.summary ? ' · '+esc(t.summary) : ''}</span></div><a class="btn btn-ghost btn-sm" aria-expanded="${selected===t.id}" href="${esc(selected===t.id ? taskLink(undefined,true) : taskLink(t.id))}">${selected===t.id ? '收起' : '查看本次客户'}</a></div>${selected===t.id ? `<div class="lead-batch-results">${resultsBody}</div>` : ''}</section>`).join('') ?? '';
  const taskPager = batches ? `<nav class="pager" aria-label="任务分页">${batches.offset ? `<a class="btn btn-ghost btn-sm" href="${esc(taskLink(undefined,false,Math.max(0,batches.offset-batches.limit)))}">上一页任务</a>` : ''}${batches.offset+batches.items.length<batches.total ? `<a class="btn btn-ghost btn-sm" href="${esc(taskLink(undefined,false,batches.offset+batches.limit))}">下一页任务</a>` : ''}</nav>` : '';
  const body = nav + (taskMode ? taskToolbar + (selectedOutside ? `<section class="lead-batch is-selected"><h2>当前指定任务</h2>${resultsBody}</section>` : '') + batchHtml + (!batches?.items.length ? `<p>没有符合条件的搜索任务。历史客户仍可在 <a class="link" href="${esc(allLink)}">全部客户</a> 查看。</p>` : '') + taskPager : resultsBody) + `<style>.lead-view-nav a[aria-current="page"]{font-weight:600;color:var(--st-accent);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:8px}.lead-batch{border-bottom:1px solid var(--st-line);padding:22px 0}.lead-batch-head{display:flex;align-items:center;gap:24px}.lead-batch-head time{color:var(--st-muted);font-size:var(--st-fs-meta);width:120px;flex-shrink:0;font-variant-numeric:tabular-nums}.lead-batch-title{flex:1;min-width:0}.lead-batch-title h2{font-size:var(--st-fs-head);margin:0 0 6px;overflow-wrap:anywhere}.lead-batch.is-selected>.lead-batch-head h2{color:var(--st-accent)}.lead-batch-results{margin-top:20px}.lead-batch-results>.section-head{display:none}.lead-batch-results>.filters{padding-block:10px}.lead-batch-results .lead-row{padding:14px 12px}.lead-batch-results .lead-identity{margin-bottom:4px}.lead-batch-results .lead-row-quote{margin-bottom:4px}.lead-batch-results .lead-followup{gap:4px}.task-toolbar{margin-block:8px 0}.lead-batch-results .lead-origin-match{margin-bottom:4px}@media(max-width:900px){.lead-batch-head{flex-wrap:wrap;gap:12px}.lead-batch-head time{width:auto}.lead-batch-title{flex-basis:70%;order:-1}.lead-batch-head .btn{margin-left:auto;min-height:44px}.lead-batch-results .lead-row{padding:16px 0}.lead-batch-results .lead-col-origin:before{content:'搜索词与出处';display:block;color:var(--st-muted);font-size:var(--st-fs-meta);margin-bottom:4px}.lead-batch-results .lead-followup a{min-height:44px}}</style>`;
  return renderPage(env, rc, {
    title: '线索',
    active: 'leads',
    dealer,
    dealers,
    h1: taskMode ? '搜索任务' : '全部客户',
    help: [
      '这里是系统在小红书上找到的、看起来正在买车的人，按有多少可能成交排好了队。',
      '每个人都留着他自己说过的原话和原帖链接，点进去能看到系统凭什么这么判断。',
      '私信要你看一眼才发得出去：系统写好草稿，你点头，再由人在小红书里发。',
    ],
    subtitle: dealer.name,
    body,
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Detail
// ─────────────────────────────────────────────────────────────────────────────

function intentKv(lead: Lead, detail: LeadDetail): string {
  const i = lead.intent ?? {};
  const flags = [
    i.price_intent && '询价/落地价',
    i.discount_intent && '问优惠',
    i.inventory_intent && '问现车',
    i.financing_intent && '贷款',
    i.leasing_intent && '租赁',
    i.trade_in_intent && '置换',
    i.dealer_selection_intent && '选店',
    i.visit_intent && '想到店',
  ].filter(Boolean) as string[];
  const budget =
    i.budget_min !== undefined || i.budget_max !== undefined
      ? `${i.budget_min !== undefined ? cny(i.budget_min) : ''}${i.budget_min !== undefined && i.budget_max !== undefined ? ' – ' : ''}${i.budget_max !== undefined ? cny(i.budget_max) : ''}`
      : '—';
  const contact = [lead.contact?.phone && `电话 ${lead.contact.phone}`, lead.contact?.wechat && `微信 ${lead.contact.wechat}`].filter(Boolean).join(' · ');
  const rows: [string, string | null][] = [
    ['车型', zhModelLabel(detail.card.model_label)],
    ['地区', detail.card.location_label],
    ['购买阶段', i.purchase_stage ? PURCHASE_STAGE[i.purchase_stage] : null],
    ['预算', budget === '—' ? null : budget],
    ['购车时间', i.purchase_timeframe ? (TIMEFRAME_LABEL[i.purchase_timeframe] ?? i.purchase_timeframe) : null],
    ['他想干什么', flags.length ? flags.join('、') : null],
    ['指定颜色', i.color_intent ?? null],
    ['还在比的车', i.competing_models?.join('、') || null],
    ['当前联系方式', contact || null],
    ['这单大概值', lead.estimated_value ? cny(lead.estimated_value) : null],
  ];
  const known = rows.filter((r): r is [string, string] => Boolean(r[1]));
  const missing = rows.filter((r) => !r[1]).map((r) => r[0]);
  return `<dl class="kv">${known.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join('')}</dl>${
    missing.length ? `<p class="kv-missing">还不知道：${esc(missing.join('、'))}${hint('这些是他自己还没说过的。等他回复之后，Rovi 会把新说的内容补到这里。')}</p>` : ''
  }`;
}

function guardList(o: Outreach): string {
  if (!o.guard_results?.length) return '';
  return `<ul class="guards">${o.guard_results
    .map((g) => {
      const cls = g.passed ? 'g-ok' : g.blocking ? 'g-block' : 'g-review';
      const mark = g.passed ? '✓' : g.blocking ? '✕' : '!';
      return `<li><span class="${cls}">${mark}</span><span><b>${esc(GUARD_LABEL[g.check] ?? '发送条件检查')}</b> ${esc(scrubInternals(g.detail))}</span></li>`;
    })
    .join('')}</ul>`;
}

/** where a salesperson of this store opens the conversation by hand */
const DM_CHANNEL_PLACE: Record<DmChannel, string> = { app: '小红书 App', pro: '专业号客服工作台' };

function outreachFacts(ctx: AppContext, outreach: Outreach, tz: string): string {
  const refs = new Map<string, string[]>();
  for (const fact of outreach.fact_refs ?? []) {
    const key = fact.kind + ':' + fact.id;
    refs.set(key, [...new Set([...(refs.get(key) ?? []), fact.claim])]);
  }
  if (!refs.size) return '';
  const rows = [...refs].map(([key, claims]) => {
    const offer = key.startsWith('offer:') ? ctx.db.table('offers').get(key.slice(6)) : null;
    const ownOffer = offer?.dealer_id === ctx.db.table('leads').get(outreach.lead_id)?.dealer_id ? offer : null;
    const expired = ownOffer && ownOffer.valid_until.slice(0,10) < localDateKey(ctx.clock.now(),tz);
    return '<li>' + esc(claims.join('；')) + (ownOffer ? ' <span class="'+(expired ? 'offer-expired' : 'muted')+'">'+esc(expired ? '优惠已过期 · 不可据此承诺' : '优惠有效至 '+ownOffer.valid_until.slice(0,10))+'</span>' : '') + '</li>';
  });
  return '<details class="lead-facts"><summary>引用的门店事实（'+refs.size+'）</summary><ul>'+rows.join('')+'</ul></details>';
}

function outreachPanel(ctx: AppContext, env: PageEnv, detail: LeadDetail, queue: Map<string, OutreachQueueItem>, channel: DmChannel, tz: string): string {
  const lead = detail.lead;
  const assignment = detail.assignment;
  if (ctx.automaticMessaging?.enabled) {
    const items = [...detail.outreach].sort((a,b) => b.created_at.localeCompare(a.created_at));
    return `<div class="panel stack" id="outreach"><h2 class="panel-title">私信跟进</h2><p class="small muted">新的合格消息由负责账号自动处理，确认发出后才计入已发送。历史未发送记录不会自动补发。</p>${items.map(o => {
      const state = automaticMessageView(ctx,{kind:'outreach',id:o.id})!;
      return `<details><summary>${esc(o.status === 'CANCELLED' ? '已取消 · 未发送' : state.title)} · ${esc(fmtTime(o.created_at,tz))}</summary><p>${esc(state.description)}</p><div class="quote"><p>${esc(o.message)}</p></div>${outreachFacts(ctx,o,tz)}${state.reconcile ? `<a class="btn btn-ink btn-sm" href="${esc(href('/conversations',{dealer:lead.dealer_id,lead:lead.id,filter:'needs_human'}))}">核对发送结果</a>` : ''}</details>`;
    }).join('') || '<p class="small muted">尚无私信记录。</p>'}</div>`;
  }
  const sendCap = assignment ? latestCapability(ctx, 'send_messages', assignment.account_id) : latestCapability(ctx, 'send_messages', null);
  const sendAvailable = sendCap?.status === 'AVAILABLE' && isRecentCheck(sendCap.checked_at, ctx.clock.now().getTime());
  // What the store can do right now, in one line; why it works that way is behind the 「?」 (never the tool name).
  const unresolved = detail.outreach.filter(o => messageQueueBucket(o.status, Boolean(o.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK))) === 'needs_human' && o.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK));
  const submitting = unresolved.some(o => o.blocked_reason === DM_SEND_IN_PROGRESS_MARK);
  const capNote = unresolved.length
    ? `<div class="small muted">${submitting ? '私信正在提交，请等待结果；不要另发一条。' : '有私信发送结果待核实，请先到小红书核实，勿重发。'}</div>`
    : sendAvailable
    ? `<div class="small muted">最近检测支持发送；提交时会再次核验，平台确认后才记为已发送。${hint([
        '用这个账号自己的登录状态发，跟销售本人在小红书里点发送是一回事。',
        '平台返回可核实的发送回执后，系统才会标成「已发送」；仅在页面看到文字不能确认送达。',
      ])}</div>`
    : `<div class="small muted">${esc(sendCap && isRecentCheck(sendCap.checked_at, ctx.clock.now().getTime()) ? sendCap.status === 'UNAVAILABLE' ? '需在小红书手动发送。' : humanCapability('send_messages', sendCap.status, sendCap.reason) : sendCap ? '发送能力待检测，上次发送检测已过期。' : '发送能力待检测。')}可由负责账号在${esc(DM_CHANNEL_PLACE[channel])}里自己发。${hint([
        '发送能力取决于当前账号连接与平台支持，不能以历史检测结果保证可用。',
        `销售在${DM_CHANNEL_PLACE[channel]}发完，回到这里点「我已在小红书发送」登记一下就行。`,
      ])}</div>`;
  const items = [...detail.outreach].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const prepare =
    assignment && !lead.suppressed && !items.some((o) => ['READY_FOR_REVIEW', 'APPROVED', 'SENT', 'SENT_MANUALLY'].includes(o.status) && o.kind === 'first_touch')
      ? `<button class="btn btn-primary btn-sm" data-rovi="button" data-action="call" data-url="/api/leads/${esc(lead.id)}/outreach" data-success="已生成个性化私信草稿">生成私信草稿</button>`
      : '';
  let mainActionUsed = Boolean(prepare);
  const nextActionClass = () => { const name = mainActionUsed ? 'btn-ink' : 'btn-primary'; mainActionUsed = true; return name; };
  const rendered = items
    .map((o) => {
      const q = queue.get(o.id);
      const inProgress = o.blocked_reason === DM_SEND_IN_PROGRESS_MARK;
      const outcomeUnknown = messageQueueBucket(o.status, Boolean(o.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK))) === 'needs_human' && (o.blocked_reason ?? '').includes(DM_SEND_UNKNOWN_MARK);
      const editable = o.status === 'READY_FOR_REVIEW' && !outcomeUnknown;
      const sendable = ['READY_FOR_REVIEW', 'APPROVED', 'FAILED'].includes(o.status) && !inProgress;
      const fieldId = `msg-${o.id}`;
      const buttons: string[] = [];
      if (q?.copy_text && !outcomeUnknown) buttons.push(`<button class="btn btn-ghost btn-sm" data-action="copy" data-target="#${esc(fieldId)}">复制私信</button>`);
      if (q?.workbench_url && !outcomeUnknown)
        buttons.push(`<a class="btn btn-ghost btn-sm" href="${esc(q.workbench_url)}" target="_blank" rel="noreferrer noopener">打开客服工作台</a>`);
      if (editable) buttons.push(`<button class="btn ${nextActionClass()} btn-sm" data-action="call" data-url="/api/outreach/${esc(o.id)}/approve" data-form="#wrap-${esc(o.id)}" data-success="已审核通过，尚未发送">审核通过</button>`);
      // An unknown send outcome is never sent again by a click: the message may already be with the customer.
      if (o.status === 'APPROVED' && sendAvailable && !outcomeUnknown)
        buttons.push(`<button class="btn ${nextActionClass()} btn-sm" data-action="call" data-url="/api/outreach/${esc(o.id)}/send" data-confirm="确认将这条已审核私信发送给客户？再点一次发送" data-success="已提交发送，结果以平台确认为准">确认发送</button>`);
      if (sendable) {
        buttons.push(
          `<button class="btn ${nextActionClass()} btn-sm" data-action="call" data-url="/api/outreach/${esc(o.id)}/mark-sent" data-confirm="确认已由「${esc(q?.account.nickname ?? '负责账号')}」在小红书发出？再点一次" data-success="已登记为人工发送">我已在小红书发送</button>`,
        );
        buttons.push(`<button class="btn btn-danger btn-sm" data-action="call" data-url="/api/outreach/${esc(o.id)}/cancel" data-body="${dataBody({ reason: '运营取消' })}" data-confirm="确认取消这条私信？" data-success="已取消">取消</button>`);
      }
      // A blocked draft already says why in its banner; the send steps would only repeat it.
      const instructions = o.status !== 'BLOCKED' && !outcomeUnknown && q?.manual_send_instructions?.length
        ? `<ol class="small" style="margin:8px 0 0;padding-left:18px">${q.manual_send_instructions.map((s) => `<li>${esc(humanInstruction(s, tz))}</li>`).join('')}</ol>`
        : '';
      return `<div class="card stack" id="wrap-${esc(o.id)}" style="box-shadow:inset 0 0 0 1px var(--border)">
  <div class="row">${roviTag('Rovi 起草')} ${outcomeUnknown ? pill(inProgress ? '正在提交，等待结果' : '发送结果待核实，勿重发', 'amber') : outreachStatusPill(o.status, sendAvailable)} ${pill(o.kind === 'first_touch' ? '首次触达' : '跟进', 'neutral')} <span class="small muted">${esc([q?.account.nickname, fmtTime(o.created_at, tz), o.sent_by ? `发送人 ${humanActor(o.sent_by)}` : null].filter(Boolean).join(' · '))}</span></div>
  ${editable ? `<textarea id="${esc(fieldId)}" name="message" maxlength="1000">${esc(o.message)}</textarea>` : `<div class="quote" id="${esc(fieldId)}"><p>${esc(o.message)}</p></div>`}
  ${o.blocked_reason && !['CANCELLED','SENT','SENT_MANUALLY'].includes(o.status) ? `<div class="banner ${outcomeUnknown ? 'banner-amber' : 'banner-red'}" style="margin:0">${esc(scrubInternals(o.blocked_reason))}</div>` : ''}
  ${outcomeUnknown ? `<div class="small muted">这条私信不会自动重发。${hint(inProgress ? '发送尚未结束，请等待结果。若长时间没有变化，请联系管理员核实发送过程；不要另发一条。' : '去小红书里看看这位客户的会话：确认已经发出就点「我已在小红书发送」登记，确认未发出才取消并重新生成；无法确定时保留待核实。')}</div>` : ''}
  ${o.personalization?.length ? `<div class="chips">${o.personalization.map((e) => `<span class="ev" title="${esc(e.quote ?? '')}">${esc(sayHuman(e.label))}</span>`).join('')}</div>` : ''}
  ${outreachFacts(ctx, o, tz)}
  <details><summary class="small">发送前检查（${esc(o.guard_results?.length ?? 0)} 项）</summary>${guardList(o)}</details>
  ${instructions}
  <div class="row">${buttons.join('')}</div>
</div>`;
    })
    .join('');
  return `<div class="panel stack" id="outreach"><div class="row"><h2 class="panel-title" style="margin:0">私信</h2><span class="spacer"></span>${prepare}</div>${capNote}${
    rendered ||
    `<div class="muted small">还没有私信。${hint('等这条线索评上合格、并且分到一个负责的号之后，就能照着他自己说过的话和门店的真实信息写一条私信。')}</div>`
  }</div>`;
}

export function leadDetailPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const detail = getLeadDetail(ctx, rc.params.id);
  const lead = detail.lead;
  const { dealers } = resolveDealer(ctx, rc);
  const dealer = dealers.find((x) => x.id === lead.dealer_id) ?? null;
  const tz = dealerTz(dealer);
  const channel: DmChannel = dealer?.settings.dm_channel ?? 'app';
  const nowMs = ctx.clock.now().getTime();
  const pending = dealer ? listOutreachQueue(ctx, { dealer_id: dealer.id, statuses: ['READY_FOR_REVIEW', 'APPROVED', 'FAILED', 'BLOCKED', 'SENT', 'SENT_MANUALLY'], limit: 500 }) : [];
  const queue = new Map(pending.filter((x) => x.lead.id === lead.id).map((x) => [x.outreach.id, x]));
  const latestScore = detail.scores[detail.scores.length - 1];
  // Assignable accounts are the live fleet; the name map also covers removed accounts so past owners still read as names.
  const accounts = ctx.db.table('xhs_accounts').findMany({ dealer_id: lead.dealer_id, removed_at: null }, { orderBy: 'created_at ASC' });
  const accountName = new Map(ctx.db.table('xhs_accounts').findMany({ group_id: lead.group_id }).map((a) => [a.id, a.nickname]));

  const unresolvedSend = detail.outreach.find(o => messageQueueBucket(o.status, Boolean(o.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK))) === 'needs_human' && o.blocked_reason?.includes(DM_SEND_UNKNOWN_MARK));
  const sendNextAction = unresolvedSend ? unresolvedSend.blocked_reason === DM_SEND_IN_PROGRESS_MARK ? '私信正在提交，请等待结果；不要另发一条。' : '先到小红书核实这条私信是否已发出，勿重发；核实后人工登记或确认未发出后取消。' : null;
  // Historical reply leads defaulted to manual mode. Show verified inbox evidence without rewriting provenance.
  const providerReply = lead.data_mode === 'manual' && detail.card.source.type === 'reply'
    && detail.conversations.some(({ conversation, messages }) => messages.some(message =>
      message.direction === 'inbound' && message.status === 'received' && Boolean(message.provider_message_id)
      && message.provider_account_id === conversation.account_id));
  const sourceBadge = providerReply ? pill('客户私信', 'neutral') : lead.data_mode === 'live' ? '' : dataModePill(lead.data_mode);
  const automaticState = detail.outreach.find(o => !['CANCELLED','SENT','SENT_MANUALLY'].includes(o.status));
  const automaticView = automaticState ? automaticMessageView(ctx,{kind:'outreach',id:automaticState.id}) : null;
  const currentStatus = automaticView ? {text:automaticView.title,tone:automaticView.bucket === 'needs_human' ? 'stop' : 'wait'} : rowStatus(detail.card);
  const followUpAction = leadFollowUpAction({
    ...detail.card, has_phone: Boolean(lead.contact.phone?.trim()), has_wechat: Boolean(lead.contact.wechat?.trim()),
  }, lead.dealer_id, Boolean(detail.conversation || (!lead.suppressed && detail.outreach.some(o => o.status !== 'CANCELLED'))), true);
  const ownerName = detail.assignment ? accountName.get(detail.assignment.account_id) : undefined;
  const assignmentStale = !detail.assignment ? ' data-follow-up-unassigned' : '';
  const header = `<div class="panel stack" data-follow-up-context>
  <div class="lead-top"><strong class="lead-recommendation">${esc(unresolvedSend ? unresolvedSend.blocked_reason === DM_SEND_IN_PROGRESS_MARK ? '正在提交，等待结果' : '发送结果待核实，勿重发' : followUpLabel(detail.card))}</strong> <span data-follow-up-stale${assignmentStale}>${pill(unresolvedSend ? '请勿重发' : currentStatus.text, currentStatus.tone === 'stop' ? 'red' : currentStatus.tone === 'wait' ? 'amber' : 'neutral')}</span> ${sourceBadge} ${lead.suppressed ? pill('勿扰', 'red', lead.suppression_reason ?? '') : ''}
    <span class="lead-owner" data-follow-up-owner="负责账号：" data-follow-up-name="${esc(ownerName ?? '')}">${detail.assignment ? `负责账号：${esc(ownerName ?? '账号已归档')}` : '<span class="muted">未分配</span>'}</span></div>
  <div class="primary lead-client-name">${esc(lead.username)} ${sourceLink(lead.profile_url, '查看主页')}</div>
  ${followUpAction ? `<div class="row lead-primary-action">${followUpAction}</div>` : ''}
  <div class="small" data-follow-up-stale${assignmentStale}><b>下一步：</b>${esc(sendNextAction ?? (automaticView ? automaticView.description : ctx.automaticMessaging?.enabled && !lead.contact.phone && !lead.contact.wechat ? '查看客户对话与自动跟进状态。' : lead.stage === 'OUTREACH_READY' && !detail.outreach.some(o => ['READY_FOR_REVIEW', 'APPROVED', 'FAILED', 'BLOCKED'].includes(o.status)) ? '未找到当前有效私信草稿，请核对跟进记录，或重新起草。' : sayHuman(detail.card.next_action)))}</div>${detail.conversation?.needs_human ? `<div class="notice"><strong>需要人工跟进</strong><p>${esc(scrubInternals(detail.conversation.handoff_reason) || '请查看客户对话，确认需要人工处理的问题。')}</p></div>` : ''}
  <p class="small muted">${esc(detail.card.intent_chips.slice(0, 2).map(sayHuman).join('；') || '购车需求尚待确认，先查看客户原话。')}</p>
  <details><summary>客户需求与判断依据</summary>${intentKv(lead, detail)}${evidenceBlock(lead.evidence, 12)}</details>
</div>`;

  const signals = detail.signals
    .map((s) => {
      const url = s.public_post?.url ?? null;
      // One score per person is enough: the row and the header already carry 意向分, so the per-signal number is a tooltip.
      return `<li><div class="row" title="${esc(`这句话本身打了 ${Math.round(s.signal.signal_score)} 分`)}">${pill(SOURCE_LABEL[s.signal.source_type] ?? s.signal.source_type, 'neutral')} ${s.is_primary ? pill('主要依据', 'coral-soft') : ''} ${actorPill(s.signal.actor_type)} ${s.public_post?.data_mode && s.public_post.data_mode !== 'live' ? dataModePill(s.public_post.data_mode) : ''}<span class="spacer"></span><span class="tiny muted">${esc(fmtTime(s.signal.signal_at, tz))}</span></div>
  <div class="quote" style="margin-top:8px"><p>“${esc(s.signal.content)}”</p><small>${s.signal.post_title ? `《${esc(s.signal.post_title)}》 · ` : ''}${sourceLink(url)}</small></div>
  <div style="margin-top:6px">${evidenceBlock(s.signal.evidence, 8)}</div></li>`;
    })
    .join('');

  const assignmentRows = detail.candidates.map((c) => [
    `<div class="primary">${esc(c.nickname)}</div>${c.excluded_reason ? `<div class="secondary">${esc(scrubInternals(c.excluded_reason))}</div>` : ''}`,
    `<span class="id-pill${detail.assignment?.account_id === c.account_id ? ' hot' : ''}">${esc(Math.round(c.score))}</span>`,
    c.eligible ? pill('可分配', 'green') : pill('不可分配', 'red'),
    `<details><summary class="small">评分因素</summary>${scoreBars(humanFactors(c.factors))}</details>`,
  ]);
  // Unassigned: one button that picks the account. Assigned: one control that moves it. Never both at once.
  const reassign = detail.assignment
    ? `<div class="inline-form" id="reassign"><select name="reassign_to" aria-label="新的负责账号">${accounts
        .map((a) => `<option value="${esc(a.id)}"${detail.assignment?.account_id === a.id ? ' selected' : ''}>${esc(a.nickname)}</option>`)
        .join('')}</select><input type="text" name="reason" placeholder="更换账号原因（选填）" data-optional>
  <button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/assign" data-form="#reassign" data-success="已更新负责账号">更换负责账号</button></div>`
    : `<div class="inline-form" id="reassign"><button class="btn btn-ink btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/assign" data-success="已完成分配">自动分配</button></div>`;

  const convo = detail.conversation;
  const thread = detail.messages
    .map((m) => {
      const inbound = m.direction === 'inbound';
      const draftActions = m.status === 'draft'
        ? ctx.automaticMessaging?.enabled ? `<p>${esc(m.content)}</p><p class="small muted">${esc(automaticMessageView(ctx,{kind:'reply',id:m.id})?.title)} · ${esc(automaticMessageView(ctx,{kind:'reply',id:m.id})?.description)}</p><a href="${esc(href('/conversations',{dealer:lead.dealer_id,lead:lead.id,record:'1'}))}">查看跟进状态</a>` : `<p>${esc(m.content)}</p><a class="btn btn-ink btn-sm" href="${esc(href('/conversations', { dealer: lead.dealer_id, lead: lead.id, record: '1' }))}">查看并处理回复</a><p class="small muted">草稿尚未发送。在对话页核对发送状态、编辑或登记人工发送。</p>`
        : '';
      return `<div class="msg ${inbound ? 'msg-in' : 'msg-out'}">${m.status === 'draft' ? '' : esc(m.content)}${draftActions}<div class="msg-meta">${inbound ? '客户' : '我方'} · ${messageStatusPill(m.status)} · ${esc(fmtTime(m.created_at, tz))}${m.intents?.length ? ` · ${esc(m.intents.join('/'))}` : ''}${m.sent_by ? ` · ${esc(humanActor(m.sent_by))}` : ''}</div></div>`;
    })
    .join('');
  const inboundForm = lead.suppressed ? '<p class="small muted">该客户已加入勿扰名单，已停止联系。</p>' : !detail.assignment ? '<p class="small muted">尚未分配负责账号。请先在账号分配中确认接收客户消息的账号。</p>' : `<form class="stack" data-api="/api/leads/${esc(lead.id)}/inbound" data-success="客户消息已登记并处理"><label>录入客户在小红书中的回复<textarea name="content" required maxlength="5000" placeholder="粘贴客户在私信中的原话"></textarea></label><div class="row"><span class="small muted">${ctx.automaticMessaging?.enabled ? '登记后将按门店规则自动跟进；遇到缺资料或结果未知会暂停并提示。收件与发送能力以账号当前状态为准。' : `由负责账号在${esc(DM_CHANNEL_PLACE[channel])}查看私信后录入（系统无法读取私信收件箱）。登记后只生成待审回复，不会自动发送。`}</span><span class="spacer"></span><button class="btn btn-ink btn-sm" type="submit">登记客户消息</button></div></form>`;

  const appointments = detail.appointments.length
    ? detail.appointments
        .map(
          (a) => `<div class="row card" style="box-shadow:inset 0 0 0 1px var(--border)">${appointmentStatusPill(a.status)} <span>${esc(a.vehicle_interest)} · ${esc(a.store)}</span><span class="small muted">${esc(a.scheduled_for ? fmtTime(a.scheduled_for, tz) : a.time_text ?? '时间待定')}</span><span class="spacer"></span>
  ${a.status === 'proposed' ? `<button class="btn btn-ink btn-sm" data-action="call" data-url="/api/appointments/${esc(a.id)}/confirm" data-success="预约已确认">确认预约</button>` : ''}
  ${a.status === 'proposed' || a.status === 'confirmed' ? `<button class="btn btn-ink btn-sm" data-action="call" data-url="/api/appointments/${esc(a.id)}/visited" data-success="已登记到店">已到店</button><button class="btn btn-danger btn-sm" data-action="call" data-url="/api/appointments/${esc(a.id)}/no-show" data-confirm="确认未到店？" data-success="已登记未到店">未到店</button>` : ''}</div>`,
        )
        .join('')
    : `<div class="muted small">暂无预约。${hint('客户在对话里说要来店里看车时，系统会自动生成一条待确认的预约。')}</div>`;
  const appointmentsBlock = `<div id="appointments">${appointments}<div class="row" style="margin-top:8px">${unfinishedButton('appointment_cancel_list', '取消预约 · 预约列表')}</div></div>`;

  const contactHistory = (['phone', 'wechat'] as const).map(field => { const source = lead.contact.provenance?.[field]; if (!source) return lead.contact[field] ? `<p class="small">${field === 'phone' ? '手机' : '微信'}：历史记录，来源未独立核实${lead.contact.provided_at ? ` · ${esc(fmtTime(lead.contact.provided_at, tz))}` : ''}</p>` : ''; const message = source.source === 'conversation' && source.reference ? ctx.db.table('conversation_messages').get(source.reference) : null; const thread = message ? ctx.db.table('conversations').get(message.conversation_id) : null; return `<p class="small">${field === 'phone' ? '手机' : '微信'}：${esc(({conversation:'客户消息',juguang:'聚光留资',operator:'人工补录或更正',legacy:'历史记录，来源未独立核实'})[source.source])} · ${esc(fmtTime(source.provided_at ?? source.recorded_at, tz))}${source.actor ? ` · ${esc(humanActor(source.actor))}` : ''} · ${esc(scrubInternals(source.reason))}${thread?.lead_id === lead.id ? ` <a href="${esc(href(`/conversations/${thread.id}`, {dealer:lead.dealer_id}))}">查看来源对话</a><q>${esc(scrubInternals(message?.content ?? ''))}</q>` : ''}</p>`; }).join('');
  const contactForm = `<details id="contact"><summary>补录或更正联系方式</summary>${contactHistory}<form class="stack" data-contact-form data-url="${esc(href(`/api/leads/${lead.id}/contact`, {dealer:lead.dealer_id}))}" data-updated="${esc(lead.updated_at)}" data-version="${esc(contactVersion(lead))}">${(['phone','wechat'] as const).map(field => `<label>${field === 'phone' ? '手机' : '微信'}<select name="${field}_action"><option value="keep">保持不变</option><option value="set">补录或更正</option><option value="clear">清除错误信息</option></select><input name="${field}" value="${esc(lead.contact[field] ?? '')}" maxlength="40"></label>`).join('')}<label>原因<input name="reason" required maxlength="300"></label><button class="btn btn-ink btn-sm" type="submit">保存联系方式</button><p role="status" data-contact-result></p></form></details>`;
  const actions = `${contactForm}<div class="panel stack"><h2 class="panel-title">线索操作</h2>
  <div class="row"><button class="btn btn-ghost btn-sm" data-rovi="menu" data-rovi-detail="读这位客户的公开笔记，补全需求" data-action="call" data-url="/api/leads/${esc(lead.id)}/research" data-success="已完成公开主页研究">研究公开主页</button>
  <button class="btn btn-ghost btn-sm" data-rovi="menu" data-rovi-detail="按他说过的话判断预算、时间和车型" data-action="call" data-url="/api/leads/${esc(lead.id)}/qualify" data-success="已更新销售资格">判断销售资格</button>
  ${unfinishedButton('lead_stage_negotiating', '标记洽谈中')}</div>
  <div class="inline-form" id="won-form"><input type="number" name="amount" placeholder="成交金额（元）" min="0" data-optional><button class="btn btn-ink btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/won" data-form="#won-form" data-confirm="确认登记成交？" data-success="已登记成交">登记成交</button></div>
  <div class="inline-form" id="lost-form"><input type="text" name="reason" placeholder="流失原因"><button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/lost" data-form="#lost-form" data-confirm="确认标记流失？" data-success="已标记流失">标记流失</button></div>
  <div class="inline-form" id="dnc-form"><input type="text" name="reason" placeholder="勿扰原因，如：用户要求不再联系"><button class="btn btn-danger btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/suppress" data-form="#dnc-form" data-confirm="加入全局勿扰后所有账号都不会再联系此人，确认？" data-success="已加入全局勿扰">加入勿扰</button></div>
  ${lead.stage === 'LOST' && !lead.suppressed ? `<div class="inline-form" id="reopen-form"><input type="hidden" name="to" value="QUALIFIED"><input type="text" name="reason" placeholder="重新打开原因"><button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/leads/${esc(lead.id)}/reopen" data-form="#reopen-form" data-success="线索已重新打开">重新打开</button></div>` : ''}
</div>`;

  const transitions = detail.transitions
    .map(
      (t) =>
        `<li>${t.from_stage ? `${leadStagePill(t.from_stage)} → ` : ''}${leadStagePill(t.to_stage)} <span class="small">${esc(sayHuman(scrubInternals(t.reason)))}</span> <span class="tiny muted">${esc(humanActor(t.actor))} · ${esc(fmtTime(t.at, tz))}</span></li>`,
    )
    .join('');
  // What the AI decided about this customer, in the words of the console — the skill and agent names stay internal,
  // and a confidence is one of three words, because a percent suggests a precision this does not have.
  const decisions = detail.decisions
    .slice(-30)
    .reverse()
    .map(
      (x) =>
        `<li><b class="small">${esc(decisionTitle(x.decision_type))}</b> <span class="tiny muted">${esc(humanAgent(x.agent))} · ${esc(confidenceWord(x.confidence))} · ${esc(ago(x.created_at, nowMs))}</span>${
          decisionText(x) ? `<div class="tiny muted">${esc(sayHuman(scrubInternals(decisionText(x))))}</div>` : ''
        }</li>`,
    )
    .join('');

  const requestedReturn = queryString(rc.query, 'return') ?? '';
  const returnUrl = requestedReturn.startsWith('/leads?') && !requestedReturn.includes('\\') ? requestedReturn : href('/leads', { dealer: lead.dealer_id });
  const siblingQuery = new URLSearchParams(returnUrl.split('?')[1] ?? '');
  const siblings = leadInbox(ctx, inboxQueryFrom({ ...rc, query: siblingQuery }, lead.dealer_id));
  const position = siblings.findIndex((item) => item.lead_id === lead.id);
  const adjacent = (offset: number, label: string) => {
    const item = position >= 0 ? siblings[position + offset] : undefined;
    return item ? `<a class="btn btn-ghost btn-sm" href="${esc(href(`/leads/${item.lead_id}`, { dealer: lead.dealer_id, return: returnUrl }))}">${label}</a>` : '';
  };
  const lastCustomerMessage = [...detail.messages].reverse().find(m => m.direction === 'inbound');
  const nextAppointment = detail.appointments.find(a => ['proposed', 'confirmed'].includes(a.status));
  const mobileBrief = `<details class="lead-mobile-brief"><summary><strong>${esc(lead.username)}</strong><span>${esc(zhModelLabel(detail.card.model_label))}</span></summary><div><p>客户原话：${esc(previewText(lastCustomerMessage?.content || detail.card.original_signal || '尚未保存客户原话'))}</p><p>预约：${esc(nextAppointment ? nextAppointment.scheduled_for ? fmtTime(nextAppointment.scheduled_for, tz) : nextAppointment.time_text || '时间待确认' : '暂无有效预约')}</p><a href="${esc(href('/conversations', { dealer: lead.dealer_id, lead: lead.id, record: '1' }))}">打开对话</a></div></details>`;
  const body = `${mobileBrief}<nav class="toolbar" aria-label="线索导航"><a class="btn btn-ghost btn-sm" href="${esc(returnUrl)}">返回线索列表</a>${adjacent(-1, '上一条')}${adjacent(1, '下一条')}<a class="btn btn-ghost btn-sm" href="${esc(href('/conversations', { dealer: lead.dealer_id, lead: lead.id, record: '1' }))}">打开对话</a></nav><div class="detail-grid lead-profile">
  <div class="stack">
    ${header}
    ${outreachPanel(ctx, env, detail, queue, channel, tz)}
    <details class="panel"><summary class="panel-title">查看客户原话与出处（${esc(detail.signals.length)}）</summary><ul class="timeline">${signals || '<li class="muted">暂无已保存的公开内容</li>'}</ul></details>
    <div class="panel stack" id="conversation"><h2 class="panel-title">对话${convo?.needs_human ? ` ${pill('需要人工接管', 'amber', convo.handoff_reason ?? '')}` : ''}</h2>${thread ? `<div class="thread">${thread}</div>` : '<p class="muted small">还没有对话记录。</p>'}${inboundForm}</div>
    <div class="panel stack"><h2 class="panel-title">到店预约</h2>${appointmentsBlock}</div>
  </div>
  <div class="stack">
    <details class="panel"><summary class="panel-title rv-titled">${rovi('thinking', { tiny: true, cls: 'rv-title-pet' })}Rovi 的意向评分${hint('下面几项加起来就是他的购车意向分。分数越高越该先联系，过了合格线才会分一个号去写私信。')}</summary>${latestScore ? `<p class="small muted">意向 ${esc(Math.round(latestScore.score))} · ${esc(fmtTime(latestScore.computed_at, tz))}</p>${scoreBars(humanFactors(latestScore.components))}` : '<p class="muted small">暂无评分</p>'}</details>
    <div class="panel"><h2 class="panel-title">账号分配</h2>${reassign}<details><summary>查看账号匹配依据</summary>${table(['账号', '得分', '资格', '因素'], assignmentRows, { compact: true, empty: '尚未计算分配排名' })}</details></div>
    ${actions}
    <details class="panel"><summary class="panel-title">查看跟进记录</summary><ul class="timeline">${transitions || '<li class="muted">无</li>'}</ul></details>
    <div class="panel"><details><summary class="panel-title rv-titled" style="cursor:pointer">${rovi('idle', { tiny: true, cls: 'rv-title-pet' })}Rovi 的判断记录（${esc(detail.decisions.length)}）</summary><ul class="timeline">${decisions}</ul></details></div>
  </div>
</div><style>.lead-mobile-brief{display:none}.lead-profile>.stack>.panel{border:0;border-radius:0;box-shadow:none;background:transparent;padding:20px 0;border-bottom:1px solid var(--st-line)}.lead-profile .lead-client-name{font-size:var(--st-fs-page);font-weight:600;line-height:1.4}.lead-profile .card{box-shadow:none}.lead-profile .quote{border:0;border-left:1px solid var(--st-line-strong);border-radius:0;background:transparent;padding:8px 12px}.lead-profile .lead-facts{font-size:var(--st-fs-meta);line-height:1.7}.lead-facts ul{padding-left:18px}.lead-facts .offer-expired{display:block;color:var(--st-bad)}.lead-profile .lead-top{padding:0;background:none;border:0}.lead-profile .notice{border-radius:0;border:0;border-left:1px solid var(--st-warn);background:none;padding:8px 12px}.lead-profile>.stack{gap:16px}@media(max-width:700px){.lead-mobile-brief{display:block;position:sticky;top:0;z-index:5;background:var(--st-surface);border-bottom:1px solid var(--st-line);padding:10px 0}.lead-mobile-brief summary{display:flex;justify-content:space-between;gap:12px;list-style:none;cursor:pointer}.lead-mobile-brief summary strong{font-size:var(--st-fs-head)}.lead-mobile-brief summary span{color:var(--st-muted);font-size:var(--st-fs-meta)}.lead-mobile-brief>div{max-height:32dvh;overflow:auto;font-size:var(--st-fs-meta);line-height:1.7;padding-block:8px}.lead-mobile-brief p{margin:0 0 8px}.lead-mobile-brief a{text-decoration:underline;text-underline-offset:3px}.lead-profile .lead-top{padding-block:8px}.lead-profile>.stack>.panel:first-child{padding-top:8px}}</style>`;
  return renderPage(env, rc, {
    title: `线索 ${lead.username}`,
    active: 'leads',
    dealer,
    dealers,
    h1: esc(lead.username),
    subtitle: `${detail.dealer.name} · ${zhModelLabel(detail.card.model_label)} · ${detail.card.location_label} · 首次发现 ${fmtTime(lead.first_seen_at, tz)}`,
    body,
  });
}
