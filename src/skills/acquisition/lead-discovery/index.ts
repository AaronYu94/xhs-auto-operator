/**
 * Lead discovery (spec §4, §6; ARCHITECTURE §3 lead loop, §5.3, §8 C1, §10.1–10.2).
 *
 * search query → provider search → public note detail + comments (sequential calls: a live xiaohongshu-mcp instance
 * runs one headless-browser call at a time) → public_posts / public_comments with provenance → cheap prefilter →
 * group-level intent detection + scoring → actor classification → only BUYER signals ≥ candidate become lead signals
 * (identity resolution / dedup by lead-deduplication).
 *
 * Real data first: capability states are checked before any call, provider failures become explicit run states
 * (UNAVAILABLE / FAILED with the provider's reason) and nothing is fabricated. Assignment and outreach are NOT done
 * here — the operator workflow chains them.
 */
import type { AppContext } from '../../../app/context.ts';
import { AppError, PolicyError, ValidationError } from '../../../core/errors.ts';
import { newId } from '../../../core/ids.ts';
import { DAY_MS } from '../../../core/time.ts';
import { truncate } from '../../../core/text.ts';
import {
  ACTOR_TYPES,
  SCORE_TIERS,
  type ActorType,
  type CapabilityStatus,
  type DataMode,
  type Dealer,
  type Evidence,
  type PrefilterResult,
  type PublicComment,
  type PublicPost,
  type ScoreTier,
  type SearchRun,
  type SearchQuery,
  type SignalContext,
} from '../../../core/types.ts';
import { type Validator, v } from '../../../core/validate.ts';
import { aggregateActorType, classifyActor } from '../../../domain/actor-classification.ts';
import { getBrandInfo, isDealerAccountName } from '../../../domain/automotive-lexicon.ts';
import { toCount, xhsNoteUrl, xhsProfileUrl } from '../../../providers/xhs/mcp-provider.ts';
import type { ProviderMode, ProviderResult, XhsAuthor, XhsComment, XhsNoteDetail, XhsNoteSummary } from '../../../providers/xhs/types.ts';
import { defineSkill } from '../../registry.ts';
import { getDealer } from '../../operations/dealer-brain/index.ts';
import { selectQueriesToRun } from '../automotive-query-generation/intelligence.ts';
import { buildQueryPlan, queryKey } from '../automotive-query-generation/plan.ts';
import { analyzedTextFor, prefilter } from '../intent-detection/nlu.ts';
import { upsertLeadFromSignal } from '../lead-deduplication/index.ts';
import { GroupEvaluator, groupDealerIds, type DealerSignalResult } from './evaluate.ts';
import { SCREEN_ROLE_ACTOR, areaLabel, inTargetArea, screenCandidates, threadContext, type ScreenItem, type TargetArea, type ThreadComment } from './buyer-screen.ts';

export { GroupEvaluator, groupDealerIds, type DealerSignalResult } from './evaluate.ts';

// ─────────────────────────────────────────────────────────────────────────────
// Constants & types
// ─────────────────────────────────────────────────────────────────────────────

export const DISCOVERY_AGENT = 'lead-hunting-agent';
const SKILL = 'lead-discovery';
const ACTOR = `agent:${DISCOVERY_AGENT}`;
const PLATFORM = 'xiaohongshu';

export const DEFAULT_MAX_POSTS = 10;
export const DEFAULT_MAX_COMMENTS_PER_POST = 50;
export const DEFAULT_MAX_QUERIES = 8;
export const MAX_POSTS_CAP = 50;
export const MAX_COMMENTS_CAP = 500;
/**
 * Only fresh content is worth a lead: notes published within this many days are searched (xiaohongshu-mcp maps it to
 * its 一周内 filter; the exact window is applied when a timestamp is known) and older comments are neither screened nor
 * turned into leads. A buyer's week-old question is usually settled.
 */
export const LEAD_FRESH_DAYS = 7;
/** @deprecated kept for callers: the search window is LEAD_FRESH_DAYS */
export const SEARCH_WINDOW_DAYS = LEAD_FRESH_DAYS;
/**
 * A note fetched this recently (by any query, including an earlier one in the same batch) is not re-read: its
 * comments were ingested then, and every re-read costs a live browser page load. The next day's run reads it again.
 */
export const REFETCH_AFTER_MS = 12 * 60 * 60 * 1000;
/**
 * Search ordering and how many results are considered before choosing which notes to read. '综合' (general) surfaces
 * the discussions buyers write and comment on; '最新' (latest) is dominated by dealer stores' daily promotion posts
 * (2026-09 live capture: 13 of 17 notes). One results page (~20) is considered; the notes read are chosen from it.
 */
export const SEARCH_SORT = 'general' as const;
export const SEARCH_RESULTS_CONSIDERED = 20;

/**
 * Which search results to read (pure): notes by dealer store / sales accounts (account name, see
 * DEALER_ACCOUNT_NAME_RE) are skipped, the rest are read most-commented first — buyers ask in the comments of popular
 * discussions — keeping the platform's order among equal / unknown counts.
 */
export function selectNotesToRead<T extends XhsNoteSummary>(results: T[], maxPosts: number): { notes: T[]; skipped_seller: number } {
  const open = results.filter((n) => !isDealerAccountName(n.author?.nickname));
  const ranked = open
    .map((n, i) => ({ n, i }))
    .sort((a, b) => (b.n.comment_count ?? -1) - (a.n.comment_count ?? -1) || a.i - b.i)
    .map((x) => x.n);
  return { notes: ranked.slice(0, maxPosts), skipped_seller: results.length - open.length };
}
export const NO_QUERIES_REASON = '没有可运行的搜索词，请先下达经营目标生成搜索词';
/**
 * A retryable search failure on a reachable, logged-in instance (e.g. a xiaohongshu-mcp tool timeout) fails only that
 * query; this many in a row stop the batch, because then the instance is likely unhealthy and should not be hammered.
 */
export const MAX_CONSECUTIVE_TRANSIENT_FAILURES = 2;

/** Policy refusals from lead-deduplication that are expected outcomes of discovery, not failures. */
const EXPECTED_POLICY_CODES = new Set(['not_a_purchase_signal', 'managed_account_identity', 'signal_identity_conflict']);

export interface DiscoveryLimits {
  max_posts?: number;
  max_comments_per_post?: number;
}

export type IngestDataMode = Exclude<DataMode, 'unknown'>;
export type IngestNote = XhsNoteDetail & { comments: XhsComment[] };

export interface IngestInput {
  dealer_id: string;
  notes: IngestNote[];
  search_run_id?: string | null;
  query_id?: string | null;
  data_mode?: IngestDataMode;
  /** where the goal wants buyers; null / absent = anywhere */
  area?: TargetArea | null;
  /** ISO time: texts published before it are stored but never screened or turned into leads */
  fresh_since?: string | null;
}

export interface IngestSummary {
  data_mode: IngestDataMode;
  posts: number;
  posts_new: number;
  comments: number;
  /** distinct non-managed authors (post authors and commenters) whose text was evaluated */
  users_evaluated: number;
  prefilter_rejected: number;
  by_actor_type: Record<ActorType, number>;
  /** BUYER signals below the candidate threshold (kept as public rows, not lead signals) */
  below_candidate: number;
  signals_created: number;
  /** distinct leads created by this ingest */
  leads_created: number;
  /** distinct pre-existing leads that received at least one new signal */
  leads_merged: number;
  /** every lead touched (created, merged or re-observed) */
  lead_ids: string[];
  public_post_ids: string[];
  skipped_managed: number;
  /** texts without an author id (cannot be attributed to a person) */
  skipped_anonymous: number;
  rejected_by_policy: number;
  /** who made the final buyer call: the decision model (when available) or the rules alone */
  screened_by: 'model' | 'rules';
  /** candidates the decision model judged */
  screen_checked: number;
  /** candidates the model judged not to be shopping (owner / dealer / advice / chatter) */
  screen_rejected: number;
  /** candidates left without a verdict (call failed or answer malformed): never leads */
  screen_unscreened: number;
  /** buyers outside the goal's area */
  out_of_area: number;
  /** texts published before `fresh_since` (stored, not evaluated) */
  stale_skipped: number;
  screen_model: string | null;
}

export interface DiscoveryBlock {
  status: Exclude<CapabilityStatus, 'AVAILABLE'>;
  reason: string;
  query_id: string | null;
}

export interface DiscoveryResult {
  runs: SearchRun[];
  leads_touched: string[];
  blocked: DiscoveryBlock | null;
  cancelled?: true;
  batch: {
    status: 'exhausted' | 'partial' | 'blocked' | 'cancelled';
    selected_queries: number;
    attempted_queries: number;
    completed_queries: number;
    retryable: boolean;
  };
}

/** Provenance of rows produced through a provider (ARCHITECTURE §10.1). */
export function dataModeForProvider(mode: ProviderMode): DataMode {
  switch (mode) {
    case 'live':
      return 'live';
    case 'simulation':
      return 'simulation';
    case 'manual':
      return 'manual';
    default:
      return 'unknown';
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Validation
// ─────────────────────────────────────────────────────────────────────────────

const arrayOrEmpty =
  <T>(item: Validator<T>): Validator<T[]> =>
  (value, path = '') =>
    value === undefined || value === null ? [] : v.array(item)(value, path);

const countV: Validator<number> = (value, path = '') => {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' && typeof value !== 'string') throw new ValidationError(path, 'expected a count (number or "1.2万")');
  return toCount(value);
};

const timestampV: Validator<string | null> = (value, path = '') => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' && typeof value !== 'number') throw new ValidationError(path, 'expected an ISO timestamp, epoch ms or null');
  const t = typeof value === 'number' ? value : /^\d{10,13}$/.test(value.trim()) ? Number(value.trim()) : Date.parse(value);
  const ms = typeof value === 'number' || /^\d{10}$/.test(String(value).trim()) ? (t < 1e11 ? t * 1000 : t) : t;
  if (!Number.isFinite(ms)) throw new ValidationError(path, `invalid timestamp ${JSON.stringify(value)}`);
  return new Date(ms).toISOString();
};

const nullableString = v.withDefault(v.nullable(v.string()), null);

const authorV: Validator<XhsAuthor> = v.object({
  platform_user_id: nullableString,
  nickname: nullableString,
  avatar_url: v.optional(v.nullable(v.string({ max: 2000 }))),
  profile_url: v.optional(v.nullable(v.string())),
});

const commentV: Validator<XhsComment> = (value, path = '') =>
  v.object({
    platform_comment_id: v.string({ min: 1 }),
    parent_comment_id: nullableString,
    author: authorV,
    content: v.string(),
    ip_location: nullableString,
    like_count: countV,
    published_at: timestampV,
    sub_comments: v.optional(arrayOrEmpty(commentV)),
    raw: v.optional(v.record(v.unknown())),
  })(value, path) as XhsComment;

const noteV: Validator<IngestNote> = v.object({
  platform_post_id: v.string({ min: 1 }),
  xsec_token: v.optional(v.nullable(v.string())),
  title: v.withDefault(v.string(), ''),
  content: v.withDefault(v.string(), ''),
  tags: arrayOrEmpty(v.string()),
  author: authorV,
  like_count: countV,
  comment_count: countV,
  collect_count: countV,
  ip_location: nullableString,
  url: v.optional(v.nullable(v.string())),
  published_at: timestampV,
  raw: v.optional(v.record(v.unknown())),
  comments: arrayOrEmpty(commentV),
}) as Validator<IngestNote>;

const dataModeV = v.literal(['live', 'simulation', 'import', 'manual'] as const);

export const ingestInputValidator: Validator<IngestInput> = v.object({
  dealer_id: v.string({ min: 1 }),
  notes: v.array(noteV),
  search_run_id: v.optional(v.nullable(v.string({ min: 1 }))),
  query_id: v.optional(v.nullable(v.string({ min: 1 }))),
  data_mode: v.optional(dataModeV),
  area: v.optional(v.nullable(v.object({ city: nullableString, province: nullableString }))),
  fresh_since: v.optional(v.nullable(v.string({ min: 1 }))),
});

const limitsV: Validator<DiscoveryLimits> = v.object({
  max_posts: v.optional(v.number({ int: true, min: 1, max: MAX_POSTS_CAP })),
  max_comments_per_post: v.optional(v.number({ int: true, min: 0, max: MAX_COMMENTS_CAP })),
});

const runSearchQueryInputV = v.object({
  dealer_id: v.string({ min: 1 }),
  query_id: v.string({ min: 1 }),
  limits: v.optional(limitsV),
});

export const discoveryInputValidator = v.object({
  dealer_id: v.string({ min: 1 }),
  goal_id: v.optional(v.nullable(v.string({ min: 1 }))),
  max_queries: v.optional(v.number({ int: true, min: 1, max: 50 })),
  query_ids: v.optional(v.array(v.string({ min: 1 }))),
  search_area: v.optional(v.nullable(v.object({ city: v.nullable(v.string()), province: v.nullable(v.string()) }))),
  limits: v.optional(limitsV),
});

export type DiscoveryInput = { dealer_id: string; goal_id?: string | null; query_ids?: string[]; search_area?: TargetArea | null; max_queries?: number; limits?: DiscoveryLimits };

// ─────────────────────────────────────────────────────────────────────────────
// Public rows
// ─────────────────────────────────────────────────────────────────────────────

const emptyActorCounts = (): Record<ActorType, number> =>
  Object.fromEntries(ACTOR_TYPES.map((t) => [t, 0])) as Record<ActorType, number>;

/** 'live' provenance is never downgraded by a later non-live fetch of the same row. */
const mergeMode = (existing: DataMode | undefined, next: IngestDataMode): IngestDataMode => (existing === 'live' ? 'live' : next);

function managedIdentities(ctx: AppContext, groupId: string): Set<string> {
  const ids = new Set<string>();
  for (const a of ctx.db.table('xhs_accounts').findMany({ group_id: groupId })) {
    if (a.platform_account_id) ids.add(a.platform_account_id);
    if (a.platform_user_id) ids.add(a.platform_user_id);
  }
  return ids;
}

function upsertPublicPost(
  ctx: AppContext,
  note: IngestNote,
  mode: IngestDataMode,
  runId: string | null,
): { post: PublicPost; created: boolean } {
  const table = ctx.db.table('public_posts');
  const existing = table.findOne({ platform: PLATFORM, platform_post_id: note.platform_post_id });
  const own = ctx.db.table('posts').findOne({ platform_note_id: note.platform_post_id });
  const token = note.xsec_token ?? existing?.xsec_token ?? null;
  const realIds = mode !== 'simulation';
  const authorId = note.author.platform_user_id ?? existing?.author_platform_user_id ?? null;
  const row = {
    xsec_token: token,
    url: note.url ?? (realIds ? xhsNoteUrl(note.platform_post_id, token) : (existing?.url ?? null)),
    title: note.title || existing?.title || '',
    content: note.content || existing?.content || '',
    author_platform_user_id: authorId,
    author_nickname: note.author.nickname ?? existing?.author_nickname ?? null,
    author_profile_url: note.author.profile_url ?? (authorId && realIds ? xhsProfileUrl(authorId) : (existing?.author_profile_url ?? null)),
    ip_location: note.ip_location ?? existing?.ip_location ?? null,
    tags: note.tags.length > 0 ? note.tags : (existing?.tags ?? []),
    like_count: toCount(note.like_count),
    comment_count: toCount(note.comment_count),
    collect_count: toCount(note.collect_count),
    published_at: note.published_at ?? existing?.published_at ?? null,
    own_post_id: own?.id ?? existing?.own_post_id ?? null,
    fetched_at: ctx.clock.iso(),
    raw: note.raw ?? existing?.raw ?? {},
    data_mode: mergeMode(existing?.data_mode, mode),
  };
  if (existing) return { post: table.update(existing.id, row), created: false };
  return {
    post: table.insert({ id: newId('ppost'), platform: PLATFORM, platform_post_id: note.platform_post_id, first_search_run_id: runId, ...row }),
    created: true,
  };
}

function upsertPublicComment(
  ctx: AppContext,
  post: PublicPost,
  c: XhsComment,
  pf: PrefilterResult,
  mode: IngestDataMode,
  runId: string | null,
): PublicComment {
  const table = ctx.db.table('public_comments');
  const existing = table.findOne({ platform: PLATFORM, platform_comment_id: c.platform_comment_id });
  const row = {
    parent_comment_id: c.parent_comment_id ?? existing?.parent_comment_id ?? null,
    author_platform_user_id: c.author.platform_user_id ?? existing?.author_platform_user_id ?? null,
    author_nickname: c.author.nickname ?? existing?.author_nickname ?? null,
    content: c.content || existing?.content || '',
    ip_location: c.ip_location ?? existing?.ip_location ?? null,
    like_count: toCount(c.like_count),
    published_at: c.published_at ?? existing?.published_at ?? null,
    prefilter_passed: pf.passed,
    prefilter_reason: pf.reason,
    fetched_at: ctx.clock.iso(),
    raw: c.raw ?? existing?.raw ?? {},
    data_mode: mergeMode(existing?.data_mode, mode),
  };
  if (existing) return table.update(existing.id, row);
  return table.insert({
    id: newId('pcmt'),
    platform: PLATFORM,
    platform_comment_id: c.platform_comment_id,
    public_post_id: post.id,
    first_search_run_id: runId,
    ...row,
  });
}

/** Flatten nested sub_comments (xiaohongshu-mcp without include_replies flattening) and drop repeated ids. */
function flattenComments(list: readonly XhsComment[]): XhsComment[] {
  const out: XhsComment[] = [];
  const seen = new Set<string>();
  const walk = (c: XhsComment, parentId: string | null) => {
    if (!seen.has(c.platform_comment_id)) {
      seen.add(c.platform_comment_id);
      const { sub_comments: _subs, ...flat } = c;
      out.push({ ...flat, parent_comment_id: c.parent_comment_id ?? parentId });
    }
    for (const s of c.sub_comments ?? []) walk(s, c.platform_comment_id);
  };
  for (const c of list) walk(c, null);
  return out;
}

/** After lead-deduplication stored a signal: actor type on signal + lead, and lead provenance (§10.1–10.2). */
function applyProvenance(ctx: AppContext, leadId: string, signalId: string, actor: ActorType, mode: IngestDataMode): void {
  ctx.db.tx(() => {
    const signals = ctx.db.table('lead_signals');
    const leads = ctx.db.table('leads');
    signals.update(signalId, { actor_type: actor });
    const lead = leads.require(leadId);
    const rows = signals.findMany({ lead_id: leadId }, { orderBy: 'signal_at ASC, created_at ASC' });
    const industry = lead.evidence.some((e) => e.code === 'industry_account');
    const actorType = aggregateActorType(
      rows.map((r) => r.actor_type ?? null),
      { industry_account: industry },
    );
    const current = lead.data_mode ?? 'unknown';
    const dataMode: DataMode = current === 'live' || mode === 'live' ? 'live' : current === 'unknown' ? mode : current;
    if (actorType !== lead.actor_type || dataMode !== current) leads.update(leadId, { actor_type: actorType, data_mode: dataMode });
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Ingestion
// ─────────────────────────────────────────────────────────────────────────────

interface TextItem {
  source_type: 'post' | 'comment';
  author: XhsAuthor;
  /** exact text stored as the signal content (posts: title + '\n' + content) */
  content: string;
  /** text handed to the NLU (posts: content; the NLU prepends the title from context) */
  nlu_text: string;
  context: SignalContext;
  signal_at: string;
  comment: PublicComment | null;
  prefilter: PrefilterResult;
  /** text of the comment this one replies to (context for the LLM screen) */
  reply_to: string | null;
}

/**
 * Persist public notes/comments with provenance and turn BUYER signals into lead signals.
 * Also the manual JSON import path (data_mode defaults to 'import' when no search run is given).
 */
export async function ingestPublicContent(ctx: AppContext, input: IngestInput, isCancelled: () => boolean = () => false): Promise<IngestSummary> {
  const req = ingestInputValidator(input, 'input');
  const dealer = getDealer(ctx, req.dealer_id);
  const run = req.search_run_id ? ctx.db.table('search_runs').get(req.search_run_id) : undefined;
  if (req.search_run_id && !run) throw new ValidationError('input.search_run_id', `search run not found: ${req.search_run_id}`);
  if (run && run.dealer_id !== dealer.id) throw new ValidationError('input.search_run_id', 'search run belongs to another dealer');
  const runMode = run?.data_mode && run.data_mode !== 'unknown' ? run.data_mode : null;
  const mode: IngestDataMode = req.data_mode ?? runMode ?? 'import';
  const runId = run?.id ?? null;
  const queryId = req.query_id ?? run?.query_id ?? null;
  const checkpointRunId = ctx.runId && ctx.runId === run?.workflow_run_id && req.query_id === run.query_id ? ctx.runId : null;

  const managed = managedIdentities(ctx, dealer.group_id);
  const evaluator = new GroupEvaluator(ctx, groupDealerIds(ctx, dealer.id));
  const summary: IngestSummary = {
    data_mode: mode,
    posts: 0,
    posts_new: 0,
    comments: 0,
    users_evaluated: 0,
    prefilter_rejected: 0,
    by_actor_type: emptyActorCounts(),
    below_candidate: 0,
    signals_created: 0,
    leads_created: 0,
    leads_merged: 0,
    lead_ids: [],
    public_post_ids: [],
    skipped_managed: 0,
    skipped_anonymous: 0,
    rejected_by_policy: 0,
    screened_by: ctx.decision.status().status === 'AVAILABLE' ? 'model' : 'rules',
    screen_checked: 0,
    screen_rejected: 0,
    screen_unscreened: 0,
    out_of_area: 0,
    stale_skipped: 0,
    screen_model: null,
  };
  const screenOn = summary.screened_by === 'model';
  const area = req.area ?? null;
  const freshSince = req.fresh_since ?? null;
  const brands = dealer.brands.map((b) => getBrandInfo(b)?.brand_zh ?? b);
  const users = new Set<string>();
  const touched = new Set<string>();
  const created = new Set<string>();
  const merged = new Set<string>();

  for (const note of req.notes) {
    if (isCancelled()) break;
    // Record the exact fetched input before publishing a fresh timestamp. A stopped note
    // must remain eligible for the same workflow/query even if its search ranking changes.
    if (runId && queryId && checkpointRunId) {
      ctx.db.run(
        'INSERT OR IGNORE INTO discovery_pending_notes VALUES (?, ?, ?, ?, ?)',
        checkpointRunId, queryId, note.platform_post_id, runId, JSON.stringify(note),
      );
    }
    const { post, created: postCreated } = ctx.db.tx(() => upsertPublicPost(ctx, note, mode, runId));
    summary.posts++;
    if (postCreated) summary.posts_new++;
    summary.public_post_ids.push(post.id);

    const postContext = { post_title: post.title, post_content: post.content };
    const items: TextItem[] = [];
    if (note.title.trim() || note.content.trim()) {
      const context: SignalContext = {
        source_type: 'post',
        ...postContext,
        ip_location: note.ip_location,
        author_nickname: note.author.nickname,
      };
      items.push({
        source_type: 'post',
        author: note.author,
        content: analyzedTextFor(note.content, context),
        nlu_text: note.content,
        context,
        signal_at: note.published_at ?? ctx.clock.iso(),
        comment: null,
        prefilter: prefilter(note.content, context),
        reply_to: null,
      });
    }
    const comments = flattenComments(note.comments);
    const commentText = new Map(comments.map((c) => [c.platform_comment_id, c.content]));
    // the thread as a reader sees it: who each comment answers and what the same person said elsewhere under the note
    const thread: ThreadComment[] = comments.map((c) => ({
      id: c.platform_comment_id,
      parent_id: c.parent_comment_id ?? null,
      author_id: c.author.platform_user_id ?? null,
      content: c.content,
      at: c.published_at ?? null,
    }));
    const threadOf = (item: TextItem): Pick<ScreenItem, 'reply_speaker' | 'is_note_author' | 'other_by_author'> | Record<string, never> => {
      if (item.source_type === 'post') return { is_note_author: true };
      const mine = item.comment ? thread.find((t) => t.id === item.comment!.platform_comment_id) : undefined;
      return mine ? threadContext(post.author_platform_user_id, thread, mine) : {};
    };
    ctx.db.tx(() => {
      for (const c of comments) {
        const context: SignalContext = { source_type: 'comment', ...postContext, ip_location: c.ip_location, author_nickname: c.author.nickname };
        const pf = prefilter(c.content, context);
        const row = upsertPublicComment(ctx, post, c, pf, mode, runId);
        summary.comments++;
        items.push({
          source_type: 'comment',
          author: c.author,
          content: c.content,
          nlu_text: c.content,
          context,
          signal_at: c.published_at ?? ctx.clock.iso(),
          comment: row,
          prefilter: pf,
          reply_to: c.parent_comment_id ? (commentText.get(c.parent_comment_id) ?? null) : null,
        });
      }
    });

    const rejectedByReason: Record<string, number> = {};
    const noteActors = emptyActorCounts();
    const rejectedSamples: Evidence[] = [];
    const noteLeads = new Set<string>();
    const noteUsers = new Set<string>();
    let noteSignals = 0;
    let noteBelow = 0;
    const noteScreen = { stale: 0, candidates: 0, buyers: 0, rejected: {} as Record<string, number>, unscreened: 0, out_of_area: 0, failures: [] as string[] };
    const candidates: { item: TextItem; best: DealerSignalResult; actor: ActorType }[] = [];

    for (const item of items) {
      const uid = item.author.platform_user_id;
      if (!uid) {
        summary.skipped_anonymous++;
        continue;
      }
      if (managed.has(uid)) {
        summary.skipped_managed++;
        continue;
      }
      if (freshSince && Date.parse(item.signal_at) < Date.parse(freshSince)) {
        summary.stale_skipped++;
        noteScreen.stale++;
        continue;
      }
      users.add(uid);
      if (ctx.workerScope) noteUsers.add(uid);

      if (!item.prefilter.passed) {
        summary.prefilter_rejected++;
        rejectedByReason[item.prefilter.reason] = (rejectedByReason[item.prefilter.reason] ?? 0) + 1;
        const actor: ActorType = item.prefilter.is_marketing ? 'DEALER_OR_SALES' : 'UNKNOWN';
        summary.by_actor_type[actor]++;
        noteActors[actor]++;
        const quote = truncate(item.content.trim(), 40);
        if (rejectedSamples.length < 5 && quote && item.content.includes(quote)) {
          rejectedSamples.push({
            code: item.prefilter.reason,
            label: `预过滤未通过（${item.prefilter.reason}）`,
            quote,
            source_ref: item.comment?.id ?? post.id,
          });
        }
        continue;
      }

      const evaluation = evaluator.evaluate(item.nlu_text, item.context, item.signal_at, item.prefilter, dealer.id);
      if (!evaluation) continue;
      const { best } = evaluation;
      const actor = classifyActor(best.detection, item.prefilter);
      if (actor.actor_type !== 'BUYER' || best.score < evaluator.config(best.dealer_id).thresholds.candidate) {
        summary.by_actor_type[actor.actor_type]++;
        noteActors[actor.actor_type]++;
        if (actor.actor_type === 'BUYER') {
          summary.below_candidate++;
          noteBelow++;
        }
        continue;
      }
      candidates.push({ item, best, actor: actor.actor_type });
    }

    // The rules only nominate: with a decision model, a candidate is a buyer only if the screen says so (buyer-screen.ts).
    noteScreen.candidates = candidates.length;
    const screen =
      screenOn && candidates.length > 0
        ? await screenCandidates(
            ctx,
            { title: post.title, content: post.content },
            candidates.map((c, i) => ({
              id: `i${i}`,
              source_type: c.item.source_type,
              text: c.item.content,
              author_nickname: c.item.author.nickname ?? null,
              ip_location: c.item.context.ip_location ?? null,
              reply_to: c.item.reply_to,
              ...threadOf(c.item),
            })),
            brands,
            isCancelled,
          )
        : null;
    if (screen) {
      summary.screen_model = screen.model ?? summary.screen_model;
      noteScreen.failures = screen.failures.slice(0, 3);
    }

    for (const [idx, cand] of candidates.entries()) {
      const { item, best } = cand;
      const uid = item.author.platform_user_id as string;
      // Worker grants cover one dealer; group-level dedup must not mutate another dealer's lead.
      if (ctx.workerScope && ctx.db.table('leads').findMany({ platform_user_id: uid }).some(l => l.group_id === dealer.group_id && l.dealer_id !== dealer.id)) {
        summary.rejected_by_policy++;
        continue;
      }
      let actorType: ActorType = cand.actor;
      let detection = best.detection;
      let stated: string | null = null;
      if (screenOn) {
        const verdict = screen?.verdicts.get(`i${idx}`);
        if (!verdict) {
          summary.screen_unscreened++;
          noteScreen.unscreened++;
          summary.by_actor_type.UNKNOWN++;
          noteActors.UNKNOWN++;
          continue;
        }
        summary.screen_checked++;
        actorType = SCREEN_ROLE_ACTOR[verdict.role];
        if (verdict.role !== 'buyer') {
          summary.screen_rejected++;
          noteScreen.rejected[verdict.role] = (noteScreen.rejected[verdict.role] ?? 0) + 1;
          summary.by_actor_type[actorType]++;
          noteActors[actorType]++;
          continue;
        }
        detection = { ...detection, evidence: [...detection.evidence, { code: 'llm_screen', label: `AI 复核：${verdict.reason}`, quote: verdict.quote }] };
        stated = verdict.location;
      }
      summary.by_actor_type[actorType]++;
      noteActors[actorType]++;
      const where = inTargetArea(area, item.context.ip_location ?? null, stated);
      if (!where.inside) {
        summary.out_of_area++;
        noteScreen.out_of_area++;
        continue;
      }
      noteScreen.buyers++;

      let result;
      try {
        result = upsertLeadFromSignal(ctx, {
          dealer_id: best.dealer_id,
          identity: {
            platform_user_id: uid,
            username: item.author.nickname?.trim() || uid,
            profile_url: item.author.profile_url ?? (mode === 'simulation' ? null : xhsProfileUrl(uid)),
            avatar_url: item.author.avatar_url ?? null,
          },
          signal: {
            source_type: item.source_type,
            public_post_id: item.comment ? item.comment.public_post_id : post.id,
            public_comment_id: item.comment?.id ?? null,
            post_title: post.title || null,
            content: item.content,
            signal_at: item.signal_at,
            search_run_id: runId,
            query_id: queryId,
            detection: { ...detection, actor_type: actorType },
          },
          attributed_post_id: post.own_post_id,
        });
      } catch (err) {
        if (err instanceof PolicyError && EXPECTED_POLICY_CODES.has(err.code)) {
          summary.rejected_by_policy++;
          continue;
        }
        throw err;
      }

      touched.add(result.lead.id);
      noteLeads.add(result.lead.id);
      if (result.duplicate || !result.signal) continue;
      summary.signals_created++;
      noteSignals++;
      if (result.created) created.add(result.lead.id);
      else if (!created.has(result.lead.id)) merged.add(result.lead.id);
      applyProvenance(ctx, result.lead.id, result.signal.id, actorType, mode);
    }

    ctx.audit.decision({
      agent: DISCOVERY_AGENT,
      skill: SKILL,
      decision_type: 'lead_prefilter',
      subject_type: 'public_post',
      subject_id: post.id,
      inputs: {
        platform_post_id: post.platform_post_id,
        title: post.title,
        url: post.url,
        data_mode: mode,
        search_run_id: runId,
        query_id: queryId,
        texts: items.length,
        comments: comments.length,
      },
      evidence: rejectedSamples,
      output: {
        prefilter_rejected: rejectedByReason,
        by_actor_type: noteActors,
        below_candidate: noteBelow,
        signals_created: noteSignals,
        lead_ids: [...noteLeads],
        ...(ctx.workerScope ? { evaluated_user_ids: [...noteUsers] } : {}),
        screen: { by: summary.screened_by, target_area: areaLabel(area), ...noteScreen, unstarted: screen?.unstarted ?? 0 },
      },
      confidence: 1,
      engine: 'rules',
    });
    if (!screen?.unstarted && queryId && checkpointRunId) {
      ctx.db.run(
        `DELETE FROM discovery_pending_notes WHERE workflow_run_id = ? AND query_id = ? AND platform_post_id = ?
         AND search_run_id IN (SELECT id FROM search_runs WHERE dealer_id = ? AND data_mode = ?)`,
        checkpointRunId, queryId, note.platform_post_id, dealer.id, run?.data_mode ?? null,
      );
    }
  }

  summary.users_evaluated = users.size;
  summary.lead_ids = [...touched];
  summary.leads_created = created.size;
  summary.leads_merged = merged.size;
  if (!runId) {
    ctx.audit.event({
      actor: ACTOR,
      action: 'public_content.ingested',
      entity_type: 'dealer',
      entity_id: dealer.id,
      details: { ...summary, lead_ids: summary.lead_ids.slice(0, 50), public_post_ids: summary.public_post_ids.slice(0, 50) },
    });
  }
  return summary;
}

// ─────────────────────────────────────────────────────────────────────────────
// Search runs
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Where the query's goal wants buyers: the goal's place, else the store's city / province; `null` when the goal said
 * 全国 (GoalSpec.nationwide). Queries without a goal serve the store's own area.
 */
export function targetAreaFor(ctx: AppContext, dealer: Dealer, goalId: string | null): TargetArea | null {
  const spec = goalId ? ctx.db.table('operator_goals').get(goalId)?.spec : undefined;
  if (spec?.nationwide) return null;
  const city = spec?.location ?? (spec?.province ? null : dealer.city) ?? null;
  const province = spec?.province ?? (spec?.location ? null : dealer.province) ?? null;
  return city || province ? { city, province } : null;
}

const failureStatus = (status: string): Exclude<CapabilityStatus, 'AVAILABLE'> =>
  status === 'REQUIRES_AUTH' || status === 'REQUIRES_REVIEW' ? status : 'UNAVAILABLE';

function tierAtLeast(tier: ScoreTier, min: ScoreTier): boolean {
  return SCORE_TIERS.indexOf(tier) >= SCORE_TIERS.indexOf(min);
}

interface ExecutedRun {
  run: SearchRun;
  lead_ids: string[];
  block: Omit<DiscoveryBlock, 'query_id'> | null;
  /** the search itself failed transiently (retryable UNAVAILABLE): only this query failed */
  transient: boolean;
}

/** Live progress of one search query (see DiscoveryProgress). */
export interface QueryProgress {
  phase: 'search' | 'read' | 'screen';
  notes_total: number;
  notes_done: number;
}

/** Live progress of a discovery batch, reported while it runs (workflow step `progress`). */
export interface DiscoveryProgress extends QueryProgress {
  queries_total: number;
  /** 1-based index of the query being run */
  query_index: number;
  query_text: string;
  /** totals of the queries already finished in this batch */
  done: { posts: number; comments: number; qualified: number };
}

interface NoteRecovery {
  failed: Set<string>;
  failureRunId: string;
  legacyFailureRunId: string | null;
  missingFailureIds: number;
  interruptedLegacyRead: boolean;
}

async function executeSearchQuery(
  ctx: AppContext,
  rawInput: { dealer_id: string; query_id: string; limits?: DiscoveryLimits },
  onProgress: (p: QueryProgress) => void = () => {},
  searchArea?: TargetArea | null,
  querySnapshot?: SearchQuery,
  isCancelled: () => boolean = () => false,
  recovery?: NoteRecovery,
): Promise<ExecutedRun> {
  const req = runSearchQueryInputV(rawInput, 'input');
  const dealer = getDealer(ctx, req.dealer_id);
  const query = querySnapshot ?? ctx.db.table('search_queries').get(req.query_id);
  if (!query) throw new ValidationError('input.query_id', `search query not found: ${req.query_id}`);
  if (query.dealer_id !== dealer.id) throw new ValidationError('input.query_id', 'search query belongs to another dealer');
  const maxPosts = req.limits?.max_posts ?? DEFAULT_MAX_POSTS;
  const maxComments = req.limits?.max_comments_per_post ?? DEFAULT_MAX_COMMENTS_PER_POST;
  const provider = ctx.xhs;
  const fleet = ctx.db.table('xhs_accounts').findMany({ dealer_id: dealer.id, status: 'active', removed_at: null });
  ctx.workerScope?.assert('discovery');
  // Legacy duties are routing preferences only. Prefer a configured local account over the
  // research fallback, including accounts provisioned in the database by scan-first onboarding.
  const routedFleet = ctx.workerScope ? [] : fleet.filter(a => provider.endpointInfo ? provider.endpointInfo(a.id).source !== 'none' : Boolean(a.mcp_endpoint_url));
  const candidates = ctx.workerScope
    ? fleet.filter(a => a.id === ctx.workerScope!.accountId && ctx.workerScope!.dealerId === dealer.id)
    : [...routedFleet.filter(a => a.duties?.includes('discovery')), ...routedFleet.filter(a => !a.duties?.includes('discovery'))];
  let discoveryAccount: string | null = null;
  const mode = dataModeForProvider(provider.mode);
  const runs = ctx.db.table('search_runs');

  const run = runs.insert({
    id: newId('run'),
    query_id: query.id,
    dealer_id: dealer.id,
    workflow_run_id: ctx.runId,
    provider: provider.name,
    status: 'RUNNING',
    posts_discovered: 0,
    posts_new: 0,
    comments_scanned: 0,
    users_evaluated: 0,
    candidates: 0,
    qualified: 0,
    high_intent: 0,
    error: null,
    started_at: ctx.clock.iso(),
    finished_at: null,
    data_mode: mode,
  });

  const finish = (patch: Partial<SearchRun>, details: Record<string, unknown>): SearchRun => {
    return ctx.db.tx(() => {
      const done = runs.update(run.id, { ...patch, finished_at: ctx.clock.iso() });
      ctx.audit.event({
        actor: ACTOR,
        action: done.status === 'UNAVAILABLE' ? 'search_run.unavailable' : 'search_run.completed',
        entity_type: 'search_run',
        entity_id: run.id,
        details: {
          query_id: query.id,
          query_text: query.text,
          provider: provider.name,
          data_mode: mode,
          status: done.status,
          error: done.error,
          posts_discovered: done.posts_discovered,
          posts_new: done.posts_new,
          comments_scanned: done.comments_scanned,
          users_evaluated: done.users_evaluated,
          candidates: done.candidates,
          qualified: done.qualified,
          high_intent: done.high_intent,
          ...details,
        },
      });
      return done;
    });
  };

  const stop = (counters: Partial<SearchRun> = {}, lead_ids: string[] = [], details: Record<string, unknown> = {}): ExecutedRun => ({
    run: finish({ ...counters, status: 'FAILED', error: 'cancelled before search completed' }, { ...details, stage: 'cancelled' }),
    lead_ids, block: null, transient: false,
  });

  // Probe each candidate sequentially on its own instance. A cached database login does
  // not establish readiness; auth.status refreshes the live provider's capability state.
  type Readiness = { status: CapabilityStatus; reason: string; retryable?: boolean };
  const check = async (accountId: string | null): Promise<Readiness> => {
    try {
      if (provider.mode === 'live' && provider.auth) {
        const auth = await provider.auth.status(accountId, { freshIdentity: true });
        if (isCancelled()) return { status: 'UNAVAILABLE', reason: 'cancelled' };
        if (!auth.ok) return { status: auth.status, reason: auth.reason, retryable: auth.retryable };
        if (!auth.data.logged_in) return { status: 'REQUIRES_AUTH', reason: auth.data.detail || '账号登录已失效，请重新登录' };
      }
      return (await provider.capabilities(accountId)).capabilities.search_public_content;
    } catch (err) {
      return { status: 'UNAVAILABLE', reason: `账号连接检查失败：${(err as Error)?.message ?? String(err)}` };
    }
  };
  let capability: Readiness = { status: 'UNAVAILABLE', reason: '寻找客户账号不可用，请检查账号连接和登录状态' };
  const failuresByAccount: string[] = [];
  for (const candidate of candidates) {
    if (isCancelled()) return stop();
    const configured = provider.endpointInfo ? provider.endpointInfo(candidate.id).source !== 'none' : Boolean(candidate.mcp_endpoint_url);
    const result = provider.mode === 'live' && !configured
      ? { status: 'UNAVAILABLE' as const, reason: '账号尚未连接，请先准备登录环境' }
      : await check(candidate.id);
    capability = result;
    if (result.status === 'AVAILABLE') {
      discoveryAccount = candidate.id;
      break;
    }
    failuresByAccount.push(`${candidate.id}: ${result.status}: ${result.reason}`);
  }
  // Only the legacy unscoped/no-configured-account path may use the research provider.
  // Worker scope and an exhausted dealer fleet must never widen to another identity.
  if (isCancelled()) return stop();
  if (candidates.length === 0 && !ctx.workerScope) capability = await check(null);
  if (isCancelled()) return stop();
  if (failuresByAccount.length && discoveryAccount === null) {
    capability = { ...capability, reason: `没有可用的寻找客户账号，请检查账号连接和登录状态。${failuresByAccount.join('；')}` };
  }
  if (capability.status !== 'AVAILABLE') {
    const status = failureStatus(capability.status);
    const reason = `${capability.status}: ${capability.reason}`;
    return { run: finish({ status: 'UNAVAILABLE', error: reason }, { stage: 'capability', retryable: capability.retryable === true }), lead_ids: [], block: { status, reason }, transient: false };
  }

  const searchOpts = { sort: SEARCH_SORT, limit: Math.max(maxPosts, SEARCH_RESULTS_CONSIDERED), published_within_days: LEAD_FRESH_DAYS } as const;
  // Provider promises remain owned until settlement, including providers that reject.
  const read = async <T>(operation: () => Promise<T>): Promise<T | null> => {
    try {
      return await operation();
    } catch (err) {
      if (isCancelled()) return null;
      throw err;
    }
  };
  const pending = ctx.runId ? ctx.db.all<{ note: string }>(
    `SELECT p.note FROM discovery_pending_notes p JOIN search_runs r ON r.id = p.search_run_id
     WHERE p.workflow_run_id = ? AND p.query_id = ? AND r.dealer_id = ? AND r.data_mode = ? ORDER BY p.rowid`,
    ctx.runId, query.id, dealer.id, mode,
  ) : [];
  const collected = pending.map(({ note }) => JSON.parse(note) as IngestNote);
  const pendingIds = new Set(collected.map(note => note.platform_post_id));
  type SelectedNote = Pick<XhsNoteSummary, 'platform_post_id' | 'xsec_token' | 'url'>;
  type SavedSelection = { notes: SelectedNote[]; read_ids: string[]; search_results: number; skipped_seller: number };
  const workerRunId = ctx.workerScope ? ctx.runId : null;
  const saved = workerRunId ? ctx.db.get<{ selection: string }>(
    'SELECT selection FROM discovery_query_checkpoints WHERE workflow_run_id = ? AND query_id = ? AND data_mode = ?',
    workerRunId, query.id, mode,
  ) : undefined;
  const evidenceForQuery = () => workerRunId ? ctx.db.all<{ inputs: string; output: string; after_failure: number | null; after_legacy_failure: number | null }>(
    `SELECT d.inputs, d.output, (r.rowid > (SELECT rowid FROM search_runs WHERE id = ?)) AS after_failure,
            (r.rowid > (SELECT rowid FROM search_runs WHERE id = ?)) AS after_legacy_failure
     FROM search_runs r JOIN agent_decisions d
       ON json_extract(d.inputs, '$.search_run_id') = r.id AND d.decision_type = 'lead_prefilter'
     WHERE r.workflow_run_id = ? AND r.query_id = ? AND r.dealer_id = ? AND r.data_mode = ?
     ORDER BY d.rowid`, recovery?.failureRunId ?? null, recovery?.legacyFailureRunId ?? null, workerRunId, query.id, dealer.id, mode,
  ) : [];
  const completedNotes = new Set<string>();
  const retryNotes = new Set(recovery?.failed);
  const completedSinceLegacyFailure = new Set<string>();
  for (const { inputs, output, after_failure, after_legacy_failure } of evidenceForQuery()) {
    const details = JSON.parse(output) as { screen?: { unstarted?: number } };
    if (details.screen?.unstarted) continue;
    const id = String(JSON.parse(inputs).platform_post_id);
    completedNotes.add(id);
    // Newer durable work can finish an obligation even if its run stopped before writing its audit.
    if (after_failure) retryNotes.delete(id);
    if (after_legacy_failure) completedSinceLegacyFailure.add(id);
  }
  // An older run may have saved only five examples and no original note selection.
  const missingFailureIds = saved ? 0 : recovery?.missingFailureIds ?? 0;
  const unknownOriginalSelection = !saved && recovery?.interruptedLegacyRead;
  const legacyLimitation = missingFailureIds || unknownOriginalSelection
    ? '旧批次未保留完整的失败笔记或原始范围。已尝试恢复可识别的笔记，如需重新搜索请新建任务。'
    : null;
  const legacyRefs = new Map<string, SelectedNote>();
  if (!saved && recovery?.legacyFailureRunId) {
    for (const id of retryNotes) {
      if (pendingIds.has(id)) continue;
      const post = ctx.db.get<SelectedNote>(
        `SELECT p.platform_post_id, p.xsec_token, p.url FROM public_posts p
         JOIN search_runs r ON r.id = p.first_search_run_id
         WHERE p.platform = ? AND p.platform_post_id = ? AND r.workflow_run_id = ?
           AND r.query_id = ? AND r.dealer_id = ? AND r.data_mode = ?`,
        PLATFORM, id, workerRunId, query.id, dealer.id, mode,
      );
      if (post && (post.xsec_token || mode !== 'live')) legacyRefs.set(id, post);
    }
  }
  let selection: SavedSelection;
  let searchFailure: { reason: string; block: Omit<DiscoveryBlock, 'query_id'> | null; transient: boolean } | null = null;
  if (saved) {
    selection = JSON.parse(saved.selection) as SavedSelection;
  } else if (recovery?.legacyFailureRunId && [...retryNotes].every(id => pendingIds.has(id) || legacyRefs.has(id))) {
    selection = { notes: [...legacyRefs.values()], read_ids: [...legacyRefs.keys()], search_results: 0, skipped_seller: 0 };
  } else {
    let search = await read(() => provider.searchNotes(query.text, searchOpts, discoveryAccount));
    if (!search || isCancelled()) return stop();
    if (!search.ok && search.status === 'UNAVAILABLE' && search.retryable === true) {
      search = await read(() => provider.searchNotes(query.text, searchOpts, discoveryAccount));
      if (!search || isCancelled()) return stop();
    }
    if (!search.ok) {
      const reason = `${search.status}: ${search.reason}`;
      const transient = search.status === 'UNAVAILABLE' && search.retryable === true;
      const blocking = !transient && (search.status === 'UNAVAILABLE' || search.status === 'REQUIRES_AUTH');
      searchFailure = { reason, block: blocking ? { status: failureStatus(search.status), reason } : null, transient };
      selection = { notes: [...legacyRefs.values()], read_ids: [...legacyRefs.keys()], search_results: 0, skipped_seller: 0 };
    } else {
      const found = recovery?.legacyFailureRunId
        ? { notes: search.data.filter(note => retryNotes.has(note.platform_post_id)), skipped_seller: 0 }
        : selectNotesToRead(search.data, maxPosts);
      const refs = new Map(legacyRefs);
      for (const n of found.notes) {
        refs.set(n.platform_post_id, { platform_post_id: n.platform_post_id, xsec_token: n.xsec_token, url: n.url });
      }
      const notes = [...refs.values()];
      const refetchCutoff = new Date(ctx.clock.now().getTime() - REFETCH_AFTER_MS).toISOString();
      const readIds = notes.filter(n => pendingIds.has(n.platform_post_id) || retryNotes.has(n.platform_post_id)
        || !ctx.db.get('SELECT 1 FROM public_posts WHERE platform = ? AND platform_post_id = ? AND fetched_at >= ?', PLATFORM, n.platform_post_id, refetchCutoff));
      selection = { notes, read_ids: readIds.map(n => n.platform_post_id), search_results: search.data.length, skipped_seller: found.skipped_seller };
      if (workerRunId && !legacyLimitation && [...retryNotes].every(id => pendingIds.has(id) || notes.some(n => n.platform_post_id === id))) {
        ctx.db.run('INSERT INTO discovery_query_checkpoints VALUES (?, ?, ?, ?)', workerRunId, query.id, mode, JSON.stringify(selection));
      }
    }
  }
  const found = selection.notes;
  const failures: { platform_post_id: string; stage: 'detail' | 'comments'; status: string; reason: string; retryable: boolean }[] = [];
  const selectedIds = new Set(found.map(note => note.platform_post_id));
  for (const id of retryNotes) {
    if (!selectedIds.has(id) && !pendingIds.has(id)) {
      failures.push({ platform_post_id: id, stage: 'detail', status: 'UNAVAILABLE', reason: '先前未完整读取的笔记未出现在本次搜索结果中', retryable: false });
    }
  }
  let authStop: { status: Exclude<CapabilityStatus, 'AVAILABLE'>; reason: string } | null = null;

  const readIds = new Set(selection.read_ids);
  const replayLegacySelection = saved && Boolean(recovery?.missingFailureIds);
  const toRead = found.filter(({ platform_post_id: id }) => !pendingIds.has(id)
    && (retryNotes.has(id) || (readIds.has(id)
      && !(replayLegacySelection ? completedSinceLegacyFailure : completedNotes).has(id))));

  const commentOpts = { include_replies: true, limit: maxComments };
  // Keep explicit retry obligations across a cancellation, a shorter search or an ingest failure.
  const failedIds = (ingested: boolean) => [...new Set([
    ...failures.map(failure => failure.platform_post_id),
    ...[...retryNotes].filter(id => !ingested || !collected.some(note => note.platform_post_id === id)),
  ])];
  // One page load per note when the provider supports it (detail + comments together).
  const combined = maxComments > 0 && typeof provider.getNoteWithComments === 'function';

  onProgress({ phase: 'read', notes_total: toRead.length, notes_done: 0 });
  for (const [noteIdx, summary] of toRead.entries()) {
    if (noteIdx > 0) onProgress({ phase: 'read', notes_total: toRead.length, notes_done: noteIdx });
    const ref = { platform_post_id: summary.platform_post_id, xsec_token: summary.xsec_token ?? null };
    if (isCancelled()) break;
    const both = combined ? await read(() => provider.getNoteWithComments!(ref, commentOpts, discoveryAccount)) : null;
    if (isCancelled()) break;
    const detail: ProviderResult<XhsNoteDetail> | null = both ? (both.ok ? { ok: true, data: both.data.note } : both) : await read(() => provider.getNote(ref, discoveryAccount));
    if (!detail || isCancelled()) break;
    if (!detail.ok) {
      failures.push({ platform_post_id: ref.platform_post_id, stage: 'detail', status: detail.status, reason: truncate(detail.reason, 300), retryable: detail.retryable === true });
      if (detail.status === 'REQUIRES_AUTH') {
        authStop = { status: 'REQUIRES_AUTH', reason: `REQUIRES_AUTH: ${detail.reason}` };
        break;
      }
      continue;
    }
    let comments: XhsComment[] = both?.ok ? both.data.comments : [];
    if (!combined && maxComments > 0) {
      const res = await read(() => provider.getComments(
        { platform_post_id: detail.data.platform_post_id, xsec_token: detail.data.xsec_token ?? ref.xsec_token },
        commentOpts,
        discoveryAccount,
      ));
      if (!res || isCancelled()) break;
      if (res.ok) comments = res.data;
      else {
        failures.push({ platform_post_id: ref.platform_post_id, stage: 'comments', status: res.status, reason: truncate(res.reason, 300), retryable: res.retryable === true });
        if (res.status === 'REQUIRES_AUTH') authStop = { status: 'REQUIRES_AUTH', reason: `REQUIRES_AUTH: ${res.reason}` };
        if (ctx.workerScope) {
          if (authStop) break;
          continue;
        }
      }
    }
    collected.push({ ...detail.data, url: detail.data.url ?? summary.url ?? null, comments });
    if (authStop) break;
  }

  onProgress({ phase: 'screen', notes_total: toRead.length, notes_done: collected.length });
  const ingestMode: IngestDataMode = mode === 'unknown' ? 'import' : mode;
  let ingest: IngestSummary | null = null;
  try {
    if (collected.length > 0 && !isCancelled()) {
      ingest = await ingestPublicContent(ctx, {
        dealer_id: dealer.id,
        notes: collected,
        search_run_id: run.id,
        query_id: query.id,
        data_mode: ingestMode,
        area: searchArea === undefined ? targetAreaFor(ctx, dealer, query.goal_id) : searchArea,
        fresh_since: new Date(ctx.clock.now().getTime() - LEAD_FRESH_DAYS * DAY_MS).toISOString(),
      }, isCancelled);
    }
  } catch (err) {
    const message = err instanceof AppError ? `${err.code}: ${err.message}` : ((err as Error)?.message ?? String(err));
    const done = finish(
      { status: 'FAILED', error: truncate(`ingest failed: ${message}`, 1000), posts_discovered: found.length },
      { stage: 'ingest', notes_failed: failures.length, failures: failures.slice(0, 5), failed_note_ids: failedIds(false) },
    );
    return { run: done, lead_ids: [], block: null, transient: false };
  }

  const evidence = new Map(evidenceForQuery().map(({ inputs, output }) => {
    const note = JSON.parse(inputs) as { platform_post_id: string; comments: number };
    return [note.platform_post_id, { comments: note.comments, ...JSON.parse(output) } as { comments: number; lead_ids?: string[]; evaluated_user_ids?: string[] }];
  }));
  const observedLeads = workerRunId ? ctx.db.all<{ lead_id: string }>(
    `SELECT DISTINCT s.lead_id FROM workflow_signal_searches q JOIN lead_signals s ON s.id = q.signal_id
     JOIN search_runs r ON r.id = s.search_run_id AND r.workflow_run_id = q.workflow_run_id
     JOIN leads l ON l.id = s.lead_id WHERE q.workflow_run_id = ? AND q.query_id = ?
       AND l.dealer_id = ? AND r.dealer_id = l.dealer_id AND r.data_mode = ?`, workerRunId, query.id, dealer.id, mode,
  ) : [];
  const leadIds = [...new Set([...(ingest?.lead_ids ?? []), ...observedLeads.map(hit => hit.lead_id), ...[...evidence.values()].flatMap(note => note.lead_ids ?? [])])];
  const newPosts = workerRunId ? ctx.db.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM public_posts p JOIN search_runs r ON r.id = p.first_search_run_id
     WHERE r.workflow_run_id = ? AND r.query_id = ? AND r.dealer_id = ? AND r.data_mode = ?`, workerRunId, query.id, dealer.id, mode,
  )?.count : undefined;
  const leadRows = leadIds.map((id) => ctx.db.table('leads').get(id)).filter((l) => l !== undefined);
  const counters = {
    posts_discovered: new Set([...found.map(note => note.platform_post_id), ...pendingIds, ...evidence.keys()]).size,
    posts_new: newPosts ?? ingest?.posts_new ?? 0,
    comments_scanned: workerRunId ? [...evidence.values()].reduce((sum, note) => sum + note.comments, 0) : ingest?.comments ?? 0,
    users_evaluated: workerRunId ? new Set([...evidence.values()].flatMap(note => note.evaluated_user_ids ?? [])).size : ingest?.users_evaluated ?? 0,
    candidates: leadRows.filter((l) => tierAtLeast(l.tier, 'candidate')).length,
    qualified: leadRows.filter((l) => tierAtLeast(l.tier, 'qualified')).length,
    high_intent: leadRows.filter((l) => tierAtLeast(l.tier, 'high_intent')).length,
  };
  const details = {
    notes_fetched: collected.length,
    notes_skipped_recent: found.length - readIds.size,
    search_results: selection.search_results,
    notes_skipped_seller: selection.skipped_seller,
    notes_failed: failedIds(!isCancelled()).length + missingFailureIds,
    failures: failures.slice(0, 5),
    failed_note_ids: failedIds(!isCancelled()),
    lead_ids: leadIds,
    retryable: failures.some(failure => failure.retryable),
    prefilter_rejected: ingest?.prefilter_rejected ?? 0,
    by_actor_type: ingest?.by_actor_type ?? emptyActorCounts(),
    signals_created: ingest?.signals_created ?? 0,
    leads_created: ingest?.leads_created ?? 0,
    leads_merged: ingest?.leads_merged ?? 0,
  };

  if (isCancelled()) return stop(counters, leadIds, details);
  if (searchFailure) {
    const { reason, block, transient } = searchFailure;
    const done = finish({ ...counters, status: block ? 'UNAVAILABLE' : 'FAILED', error: reason }, { ...details, stage: 'search', retryable: transient });
    return { run: done, lead_ids: leadIds, block, transient };
  }
  if (authStop) {
    return { run: finish({ ...counters, status: 'UNAVAILABLE', error: authStop.reason }, { stage: 'read', ...details }), lead_ids: leadIds, block: authStop, transient: false };
  }
  if (legacyLimitation || (failures.length && (ctx.workerScope || collected.length === 0))) {
    const first = failures[0];
    const readError = first ? `${failures.length} 篇笔记未能完整读取：${first.status}: ${first.reason}` : null;
    const error = truncate([legacyLimitation, readError].filter(Boolean).join('；'), 1000);
    return {
      run: finish({ ...counters, status: 'FAILED', error }, { stage: 'read', ...details }),
      lead_ids: leadIds, block: null, transient: false,
    };
  }
  return { run: finish({ ...counters, status: 'SUCCEEDED', error: null }, { stage: 'done', ...details }), lead_ids: leadIds, block: null, transient: false };
}

/** Run one stored search query through the provider and ingest what it returns (never throws for provider failures). */
export async function runSearchQuery(
  ctx: AppContext,
  input: { dealer_id: string; query_id: string; limits?: DiscoveryLimits },
): Promise<SearchRun> {
  return (await executeSearchQuery(ctx, input)).run;
}

/**
 * Run the dealer's next queries sequentially. Stops at the first UNAVAILABLE / REQUIRES_AUTH run and reports it as
 * `blocked` (a logged-out or unreachable instance must not be hammered with the remaining queries). A transient search
 * failure (retryable, e.g. a tool timeout) only fails its own query; MAX_CONSECUTIVE_TRANSIENT_FAILURES in a row block.
 */
export async function runDiscovery(ctx: AppContext, input: DiscoveryInput, onProgress: (p: DiscoveryProgress) => void = () => {}, isCancelled: () => boolean = () => false): Promise<DiscoveryResult> {
  const req = discoveryInputValidator(input, 'input');
  const dealer = getDealer(ctx, req.dealer_id);
  const goal = req.goal_id ? ctx.db.table('operator_goals').get(req.goal_id) : undefined;
  if (req.goal_id && (!goal || goal.dealer_id !== dealer.id)) throw new ValidationError('goal_id', 'goal does not belong to dealer');
  let queryIds = req.query_ids;
  if (queryIds === undefined && goal) {
    const keys = new Set((goal.spec.confirmed_search?.queries ?? buildQueryPlan(ctx, dealer, goal.spec).queries).map((q) => queryKey(q.text)));
    queryIds = ctx.db.table('search_queries').findMany({ dealer_id: dealer.id }).filter((q) => keys.has(queryKey(q.text))).map((q) => q.id);
  }
  for (const id of queryIds ?? []) {
    if (ctx.db.table('search_queries').get(id)?.dealer_id !== dealer.id) throw new ValidationError('query_ids', 'query does not belong to dealer');
  }
  // Worker retries use the same workflow ID. An empty scope can be selected again after setup.
  const checkpointRunId = ctx.workerScope ? ctx.runId : null;
  const snapshot = checkpointRunId ? ctx.db.get<{ details: string }>(
    `SELECT details FROM audit_events WHERE action = 'discovery.scope_selected' AND entity_type = 'dealer'
     AND entity_id = ? AND json_extract(details, '$.workflow_run_id') = ?
     AND json_array_length(details, '$.queries') > 0 ORDER BY rowid DESC LIMIT 1`,
    dealer.id, checkpointRunId,
  ) : undefined;
  const scope = snapshot ? JSON.parse(snapshot.details) as { search_area: TargetArea | null; queries: { query_id: string; text: string }[] } : null;
  const searchArea = scope ? scope.search_area : req.search_area === undefined ? targetAreaFor(ctx, dealer, req.goal_id ?? null) : req.search_area;
  const queries = scope ? scope.queries.map(saved => {
    const query = ctx.db.table('search_queries').get(saved.query_id);
    if (query?.dealer_id !== dealer.id) throw new ValidationError('query_ids', 'saved query does not belong to dealer');
    return { ...query, text: saved.text };
  }) : selectQueriesToRun(ctx, dealer.id, req.max_queries ?? DEFAULT_MAX_QUERIES, req.goal_id ?? null, queryIds);
  // Persist before the first provider call: later edits to goals, catalog or query rows cannot rewrite this run's scope.
  if (!scope) ctx.audit.event({ actor: ACTOR, action: 'discovery.scope_selected', entity_type: 'dealer', entity_id: dealer.id,
    details: { workflow_run_id: ctx.runId, goal_id: req.goal_id ?? null, search_area: searchArea,
      query_ids: queries.map((q) => q.id), queries: queries.map((q) => ({ query_id: q.id, text: q.text })) } });
  if (queries.length === 0) {
    const blocked: DiscoveryBlock = { status: 'UNAVAILABLE', reason: NO_QUERIES_REASON, query_id: null };
    ctx.audit.event({ actor: ACTOR, action: 'discovery.blocked', entity_type: 'dealer', entity_id: dealer.id, details: { ...blocked, goal_id: req.goal_id ?? null } });
    return { runs: [], leads_touched: [], blocked, batch: { status: 'blocked', selected_queries: 0, attempted_queries: 0, completed_queries: 0, retryable: false } };
  }

  const byQuery = new Map<string, SearchRun>();
  const touched = new Set<string>();
  const priorRuns = checkpointRunId ? ctx.db.all<SearchRun>(
    'SELECT * FROM search_runs WHERE workflow_run_id = ? AND dealer_id = ? AND data_mode = ? ORDER BY rowid',
    checkpointRunId, dealer.id, dataModeForProvider(ctx.xhs.mode),
  ) : [];
  const selected = new Set(queries.map(query => query.id));
  const runDetails = (runId: string) => ctx.db.table('audit_events').findOne({
    entity_type: 'search_run', entity_id: runId, action: ['search_run.completed', 'search_run.unavailable'],
  })?.details;
  const isComplete = (run: SearchRun | undefined) => run?.status === 'SUCCEEDED' && !runDetails(run.id)?.notes_failed;
  const noteRecovery = new Map<string, NoteRecovery>();
  for (const run of priorRuns) {
    if (!selected.has(run.query_id)) continue;
    byQuery.set(run.query_id, run);
    const details = runDetails(run.id);
    if (Array.isArray(details?.lead_ids)) for (const id of details.lead_ids) if (typeof id === 'string') touched.add(id);
    const previous = noteRecovery.get(run.query_id);
    if (Array.isArray(details?.failed_note_ids)) {
      noteRecovery.set(run.query_id, {
        failureRunId: run.id,
        legacyFailureRunId: previous?.legacyFailureRunId ?? null,
        missingFailureIds: previous?.missingFailureIds ?? 0,
        interruptedLegacyRead: previous?.interruptedLegacyRead ?? false,
        failed: new Set(details.failed_note_ids.filter((id): id is string => typeof id === 'string')),
      });
    } else if (typeof details?.notes_failed === 'number' && details.notes_failed > 0) {
      const failed = new Set<string>();
      if (Array.isArray(details.failures)) {
        for (const failure of details.failures) {
          if (typeof failure?.platform_post_id === 'string') failed.add(failure.platform_post_id);
        }
      }
      noteRecovery.set(run.query_id, {
        failed,
        failureRunId: run.id,
        legacyFailureRunId: run.id,
        missingFailureIds: Math.max(0, details.notes_failed - failed.size),
        interruptedLegacyRead: run.status === 'UNAVAILABLE' || details.stage === 'ingest' || details.stage === 'cancelled',
      });
    }
  }
  const orderedRuns = () => queries.flatMap(q => byQuery.get(q.id) ?? []);
  let blocked: DiscoveryBlock | null = null;
  let transientInARow = 0;
  for (const [index, q] of queries.entries()) {
    if (isCancelled()) break;
    if (isComplete(byQuery.get(q.id))) continue;
    const done = orderedRuns().filter(isComplete).reduce((t, r) => ({ posts: t.posts + r.posts_discovered, comments: t.comments + r.comments_scanned, qualified: t.qualified + r.qualified }), {
      posts: 0,
      comments: 0,
      qualified: 0,
    });
    const report = (p: QueryProgress) => onProgress({ ...p, queries_total: queries.length, query_index: index + 1, query_text: q.text, done });
    report({ phase: 'search', notes_total: 0, notes_done: 0 });
    if (isCancelled()) break;
    const executed = await executeSearchQuery(ctx, { dealer_id: dealer.id, query_id: q.id, limits: req.limits }, report, searchArea, q, isCancelled, noteRecovery.get(q.id));
    byQuery.set(q.id, executed.run);
    for (const id of executed.lead_ids) touched.add(id);
    if (isCancelled()) break;
    transientInARow = executed.transient ? transientInARow + 1 : 0;
    const block =
      executed.block ??
      (transientInARow >= MAX_CONSECUTIVE_TRANSIENT_FAILURES
        ? { status: 'UNAVAILABLE' as const, reason: `连续 ${transientInARow} 个搜索词都失败了，其余搜索词本次暂停：${executed.run.error ?? ''}` }
        : null);
    if (block) {
      blocked = { ...block, query_id: q.id };
      ctx.audit.event({
        actor: ACTOR,
        action: 'discovery.blocked',
        entity_type: 'dealer',
        entity_id: dealer.id,
        details: { ...blocked, runs_completed: byQuery.size, queries_skipped: queries.length - byQuery.size, goal_id: req.goal_id ?? null },
      });
      break;
    }
  }
  const runs = orderedRuns();
  const cancelled = isCancelled();
  const completed = runs.filter(isComplete).length;
  const hasResults = touched.size > 0 || runs.some(run => run.status === 'SUCCEEDED' || run.posts_new > 0 || run.comments_scanned > 0);
  const status = cancelled ? 'cancelled' : completed === queries.length ? 'exhausted' : hasResults ? 'partial' : 'blocked';
  const retryable = !cancelled && blocked?.status !== 'REQUIRES_AUTH' && blocked?.status !== 'REQUIRES_REVIEW'
    && runs.some(run => runDetails(run.id)?.retryable === true);
  return {
    runs, leads_touched: [...touched], blocked, ...(cancelled ? { cancelled: true as const } : {}),
    batch: { status, selected_queries: queries.length, attempted_queries: runs.length, completed_queries: completed, retryable },
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Skill
// ─────────────────────────────────────────────────────────────────────────────

export const skill = defineSkill<DiscoveryInput, DiscoveryResult>({
  name: 'lead-discovery',
  category: 'acquisition',
  agent: 'lead-hunting-agent',
  description:
    '按搜索词调用小红书服务搜索公开笔记与评论，保存来源（真实/模拟/导入），先廉价预过滤，再按集团门店识别意向、评分并判定发帖人身份；只有潜在买家信号进入线索去重。',
  input: discoveryInputValidator as Validator<DiscoveryInput>,
  run: (ctx, input) => runDiscovery(ctx, input),
});
