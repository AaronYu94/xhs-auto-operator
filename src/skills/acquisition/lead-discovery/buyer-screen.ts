/**
 * Buyer screening of discovery candidates (who is actually shopping for a car), by a decision model.
 *
 * The rules (prefilter + intent detection + scoring) only nominate candidates; on real Xiaohongshu comment threads they
 * cannot tell a shopper from an owner who already ordered ("我也定了…"), a salesperson touting prices in the comments,
 * or someone advising another user ("两个车都试驾一下吧"). When a decision model is available, a candidate becomes a
 * lead only if the model puts the probability that its author is personally shopping at or above BUYER_THRESHOLD.
 *
 * One request per candidate: the thread written out as a transcript (note, the comment answered and who wrote it, the
 * comment to judge, the same person's other comments) and one six-way question about who the author is. P(buyer)
 * decides; the rest of the distribution only names why a non-buyer is not one. The model writes no text, so nothing
 * here can be invented: the quote is a verbatim excerpt, the stated place comes from the lexicon. A failed call leaves
 * the candidate unscreened (never a lead, never a rules fallback).
 *
 * Measured against a person: 388 real comments (the 208 in test/live/fixtures, whose labels were written by an AI and
 * never checked, plus 180 more) were labelled by one human (2026-10, multi-select; "买家 only" counts as a buyer,
 * "买家 + something else" is the person being unsure and is left out of precision). This request, typesafe-ai/jev:
 * precision 0.88 / recall 0.84 at 0.6, 0.90 / 0.82 at 0.65, 0.92 / 0.80 at 0.7 (AUC 0.958); choosing the threshold on
 * one half of the notes and testing on the other gave about 0.87 / 0.86 (on the experiment version of this request), so expect a point or three either way. The
 * earlier designs on the same labels: a yes/no question on key-value JSON 0.90 / 0.74, the previous Claude screen
 * 0.88 / 0.76. What mattered, in order: the thread (who a short "落地多少" answers), a question that calls the judged
 * text what the transcript calls it (a mismatch cost ten points of AUC), the human guide's own six categories with a
 * "看不出" option. What did not: vetoing on a dealer answer, averaging paraphrases or several models' answers, atomic
 * sub-questions combined by a fitted model, spelling out "short price follow-ups count". Do not trust the earlier
 * AI-vs-AI figures. Re-score with data/labeling/ (pack.ts, score-pack.mjs, analyze.mjs) before changing the question,
 * the transcript or the threshold.
 */
import type { AppContext } from '../../../app/context.ts';
import type { ActorType } from '../../../core/types.ts';
import { findLocation, provinceOfIp } from '../../../domain/automotive-lexicon.ts';
import type { DecisionAnswer, DecisionRequest } from '../../../providers/decision/types.ts';

export const SCREEN_ROLES = ['buyer', 'owner', 'dealer', 'advice', 'chatter'] as const;
export type ScreenRole = (typeof SCREEN_ROLES)[number];

export const SCREEN_ROLE_ACTOR: Readonly<Record<ScreenRole, ActorType>> = {
  buyer: 'BUYER',
  owner: 'OWNER',
  dealer: 'DEALER_OR_SALES',
  advice: 'ENTHUSIAST',
  chatter: 'UNKNOWN',
};

export const SCREEN_ROLE_LABEL: Readonly<Record<ScreenRole, string>> = {
  buyer: '在市买家',
  owner: '已购车/已下订',
  dealer: '车商/销售',
  advice: '给别人出主意',
  chatter: '闲聊/无购车意向',
};

/** P(author is personally shopping) at or above which a candidate is a buyer (chosen on the labelled set, see above). */
export const BUYER_THRESHOLD = 0.6;
/** candidates evaluated at once (each request is one comment; the gateway queues the rest) */
export const SCREEN_CONCURRENCY = 4;
/** what the model is shown is clipped to this many characters: the note's title, its opening, the comment answered */
const TITLE_CHARS = 120;
const CONTEXT_CHARS = 200;
const REPLY_CHARS = 300;
const TEXT_CHARS = 600;
/** longest verbatim excerpt kept as the verdict's quote */
const QUOTE_CHARS = 40;

export interface ScreenItem {
  /** stable id within one request, e.g. 'c3' */
  id: string;
  source_type: 'post' | 'comment';
  /** the text being judged; the verdict's quote is an excerpt of it */
  text: string;
  author_nickname: string | null;
  ip_location: string | null;
  /** text of the comment this one replies to, if any */
  reply_to: string | null;
  /** who wrote the comment this one replies to (a short "你扫码" means something else coming from a salesperson) */
  reply_speaker?: ReplySpeaker | null;
  /** the author of the judged text is the note's own author (楼主) */
  is_note_author?: boolean;
  /** the same person's other comments under the same note, oldest first */
  other_by_author?: string[];
}

export type ReplySpeaker = 'note_author' | 'same_person' | 'other_user';
const REPLY_SPEAKER_LABEL: Record<ReplySpeaker, string> = {
  note_author: '楼主（笔记作者）',
  same_person: '就是发这条评论的人',
  other_user: '另一位用户',
};
/** how many other comments of the same person are shown, and how long each one may be */
const OTHER_COMMENTS = 4;
const OTHER_CHARS = 200;

export interface ScreenNote {
  title: string;
  content: string;
}

export interface ScreenVerdict {
  role: ScreenRole;
  /** place the author states in the text (verbatim), e.g. '浙江', '杭州' */
  location: string | null;
  /** verbatim excerpt of the text */
  quote: string;
  reason: string;
  /** the model's probability that the author is personally shopping */
  probability: number;
}

export interface ScreenOutcome {
  verdicts: Map<string, ScreenVerdict>;
  /** items whose call failed or came back malformed */
  unscreened: number;
  unstarted: number;
  model: string | null;
  failures: string[];
}

/**
 * What the request calls the text being judged. The question and the transcript must use this exact name: a question
 * about "「原文」" put to a state that has no such label loses ten points of AUC (measured, data/labeling/pack.ts).
 */
const JUDGED = '「要判断的这条」';

/**
 * One six-way question instead of a yes/no plus a side question. The options are the human labelling guide's own
 * categories, and 看不出 gives the model somewhere to go when the text says too little. P(buyer) decides; the
 * rest of the distribution only names why a non-buyer is not one.
 */
const WHO_QUESTION = {
  type: 'choice',
  instructions: `${JUDGED}的发言人本人是哪一种人？`,
  criteria: {
    buyer: '买家：本人还没买、也没下订，正在考虑买车（问价、问落地价、问优惠、问现车或提车时间、比较车型、求推荐、试驾后犹豫、想买在观望）',
    owner: '车主：本人已经买了或已经下订（提车了、交了定金、我的车、开了多久）',
    dealer: '销售或车商：销售、门店、车商、中介（报价、招揽、私我、我这边能便宜、蹲某地买车的）',
    advice: '给别人建议：在回答或建议别人，本人没有表达买车需求',
    chatter: '闲聊：评价车、吐槽、玩笑、感叹，或和买车无关',
    unclear: '看不出：信息太少',
  },
} as const satisfies { type: 'choice'; instructions: string; criteria: Record<ScreenRole | 'unclear', string> };

/** One comment of a note, as far as the screen needs to know about the thread. */
export interface ThreadComment {
  id: string;
  parent_id: string | null;
  author_id: string | null;
  content: string;
  at: string | null;
}

/**
 * What a person reading the thread sees besides the comment itself (pure): who wrote the comment it replies to, whether
 * the author is the note's own author, and the same person's other comments under the note. A bare "落地多少" is a
 * buyer's question when it answers a salesperson's offer and small talk when it answers another shopper.
 */
export function threadContext(
  noteAuthorId: string | null,
  comments: readonly ThreadComment[],
  current: ThreadComment,
): Pick<ScreenItem, 'reply_speaker' | 'is_note_author' | 'other_by_author'> {
  const parent = current.parent_id ? comments.find((c) => c.id === current.parent_id) : undefined;
  const same = (a: string | null, b: string | null) => a !== null && b !== null && a === b;
  const reply_speaker: ReplySpeaker | null = !parent
    ? null
    : same(parent.author_id, current.author_id)
      ? 'same_person'
      : same(parent.author_id, noteAuthorId)
        ? 'note_author'
        : 'other_user';
  const other_by_author = current.author_id
    ? comments
        .filter((c) => c.id !== current.id && c.author_id === current.author_id && c.content !== parent?.content)
        .sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
        .slice(0, OTHER_COMMENTS)
        .map((c) => c.content)
    : [];
  return { reply_speaker, is_note_author: same(current.author_id, noteAuthorId), other_by_author };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * The thread as one reader would see it: the note, the comment being answered (and who wrote it), the comment to
 * judge, and what the same person said elsewhere under the note. Only what is known is written.
 */
export function transcript(note: ScreenNote, item: ScreenItem, brands: string[]): string {
  const lines = [`门店经营品牌：${brands.join('、') || '（未填）'}`, `【笔记】标题：${clip(note.title.trim(), TITLE_CHARS) || '（无）'}`];
  if (note.content.trim()) lines.push(`笔记开头：${clip(note.content.trim(), CONTEXT_CHARS)}`);
  if (item.source_type === 'post') {
    lines.push('', `${JUDGED}就是这篇笔记本身，发言人是笔记作者（楼主）：${clip(item.text, TEXT_CHARS)}`);
    return lines.join('\n');
  }
  if (item.reply_to) {
    lines.push('', `【被回复的评论】${item.reply_speaker ? `发言人：${REPLY_SPEAKER_LABEL[item.reply_speaker]}` : '发言人不详'}`, clip(item.reply_to, REPLY_CHARS));
  }
  const how = item.reply_to ? '回复上面那条' : '直接评论笔记';
  const who = item.is_note_author === undefined ? '' : `，发言人：${item.is_note_author ? '笔记作者（楼主）' : '评论者'}`;
  const where = item.ip_location ? `，IP属地：${item.ip_location}` : '';
  lines.push('', `${JUDGED}${how}${who}${where}`, clip(item.text, TEXT_CHARS));
  if (item.other_by_author?.length) {
    lines.push('', '【同一个人在这篇笔记下的其他评论】', ...item.other_by_author.slice(0, OTHER_COMMENTS).map((t) => `- ${clip(t, OTHER_CHARS)}`));
  }
  return lines.join('\n');
}

export function buildScreenRequest(note: ScreenNote, item: ScreenItem, brands: string[]): DecisionRequest {
  return {
    purpose: 'lead_screening',
    state: transcript(note, item, brands),
    // a copy: a caller adjusting the question for itself must not change it for every later request
    questions: structuredClone({ who: WHO_QUESTION }),
  };
}

/** The first sentence of `text`, at most QUOTE_CHARS long — always a verbatim substring (pure). */
export function excerpt(text: string): string {
  const t = text.trim();
  const end = t.search(/[。！？!?\n]/);
  const sentence = end > 0 ? t.slice(0, end) : t;
  return sentence.slice(0, QUOTE_CHARS);
}

/** Turn the model's answer into a verdict (pure). Null when the answer is missing. */
export function verdictFromAnswers(item: ScreenItem, answers: Record<string, DecisionAnswer>): ScreenVerdict | null {
  const who = answers.who;
  if (who?.type !== 'choice') return null;
  const p = who.probabilities.buyer ?? 0;
  const pct = `购车意向 ${Math.round(p * 100)}%`;
  // a non-buyer is named after the likeliest of the other identities; 看不出 counts as no signal
  const others = (['owner', 'dealer', 'advice', 'chatter'] as const).map((r) => ({ r, q: who.probabilities[r] ?? 0 }));
  const top = others.reduce((best, x) => (x.q > best.q ? x : best), { r: 'chatter' as const, q: -1 });
  const otherwise: Exclude<ScreenRole, 'buyer'> = (who.probabilities.unclear ?? 0) >= top.q ? 'chatter' : top.r;
  const verdictRole: ScreenRole = p >= BUYER_THRESHOLD ? 'buyer' : otherwise;
  return {
    role: verdictRole,
    location: findLocation(item.text)?.quote ?? null,
    quote: excerpt(item.text),
    reason: verdictRole === 'buyer' ? pct : `${SCREEN_ROLE_LABEL[verdictRole]}（${pct}）`,
    probability: p,
  };
}

/** Screen one note's candidates. Never throws: failures leave items unscreened. */
export async function screenCandidates(ctx: AppContext, note: ScreenNote, items: ScreenItem[], brands: string[], isCancelled: () => boolean = () => false): Promise<ScreenOutcome> {
  const outcome: ScreenOutcome = { verdicts: new Map(), unscreened: 0, unstarted: 0, model: null, failures: [] };
  let next = 0;
  const worker = async () => {
    while (next < items.length && !isCancelled()) {
      const item = items[next++]!;
      let verdict: ScreenVerdict | null = null;
      try {
        const res = await ctx.decision.evaluate(buildScreenRequest(note, item, brands));
        if (res.ok) {
          outcome.model = res.model;
          verdict = verdictFromAnswers(item, res.answers);
        } else {
          outcome.failures.push(res.reason);
        }
      } catch (err) {
        outcome.failures.push(err instanceof Error ? err.message : String(err));
      }
      if (verdict) outcome.verdicts.set(item.id, verdict);
      else outcome.unscreened++;
    }
  };
  await Promise.all(Array.from({ length: Math.min(SCREEN_CONCURRENCY, items.length) }, worker));
  outcome.unstarted = items.length - next;
  return outcome;
}

// ─────────────────────────────────────────────────────────────────────────────
// Target area (from the goal the query serves)
// ─────────────────────────────────────────────────────────────────────────────

/** Where the goal wants buyers; `null` = anywhere (the goal said 全国). */
export interface TargetArea {
  city: string | null;
  province: string | null;
}

export interface AreaCheck {
  inside: boolean;
  /** what decided it: a place the author wrote, the IP 属地, or nothing known (kept) */
  basis: 'anywhere' | 'stated' | 'ip' | 'unknown';
  detail: string;
}

export function areaLabel(area: TargetArea | null): string {
  return area ? (area.city ?? area.province ?? '门店所在地') : '全国';
}

/**
 * Is a buyer inside the goal's area (pure)? A place the author states wins (verbatim, from the screening verdict);
 * otherwise the IP 属地 province (Xiaohongshu shows provinces only, so a city goal accepts its whole province);
 * with neither, the buyer is kept — absence of a location is not evidence of being elsewhere.
 */
export function inTargetArea(area: TargetArea | null, ipLocation: string | null, stated: string | null): AreaCheck {
  if (!area) return { inside: true, basis: 'anywhere', detail: '目标不限地区' };
  const province = area.province ? (provinceOfIp(area.province) ?? area.province) : area.city ? provinceOfIp(area.city) : null;
  const where = areaLabel(area);
  const loc = stated ? findLocation(stated) : null;
  if (loc && (loc.city || loc.province)) {
    const inside = (!!area.city && loc.city === area.city) || (!!province && loc.province === province);
    return { inside, basis: 'stated', detail: `本人写明「${loc.quote}」${inside ? '，在' : '，不在'}目标地区（${where}）` };
  }
  const ipProvince = provinceOfIp(ipLocation);
  if (ipProvince && province) {
    const inside = ipProvince === province;
    return { inside, basis: 'ip', detail: `IP属地 ${ipProvince}${inside ? '，在' : '，不在'}目标地区（${where}）` };
  }
  return { inside: true, basis: 'unknown', detail: '未写明地点且无 IP 属地，暂按目标地区内处理' };
}
