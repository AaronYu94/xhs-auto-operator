/** Read-only preparation shared by preview and confirmed creation. */
import { createHash } from 'node:crypto';
import type { AppContext } from '../app/context.ts';
import { ValidationError } from '../core/errors.ts';
import type { Dealer, GoalSpec } from '../core/types.ts';
import { v } from '../core/validate.ts';
import { getBrandInfo, getModelInfo } from '../domain/automotive-lexicon.ts';
import { getDealer } from '../skills/operations/dealer-brain/index.ts';
import { buildQueryPlan, queryKey, type PlannedQuery } from '../skills/acquisition/automotive-query-generation/plan.ts';
import { parseGoal, type GoalCatalog } from './goal-parser.ts';

export function catalogFor(ctx: AppContext, dealerId: string): GoalCatalog {
  const dealer = getDealer(ctx, dealerId);
  const brands = new Set(dealer.brands.map((b) => b.toLowerCase()));
  const byModel = new Map<string, { brand: string; model: string; aliases: string[] }>();
  for (const veh of ctx.db.table('vehicles').findMany({ group_id: dealer.group_id })) {
    if (brands.size > 0 && !brands.has(veh.brand.toLowerCase()) && !brands.has(veh.brand_zh.toLowerCase())) continue;
    const entry = byModel.get(veh.model) ?? { brand: veh.brand, model: veh.model, aliases: [] };
    for (const a of [veh.model_zh, ...veh.aliases]) if (a && !entry.aliases.includes(a)) entry.aliases.push(a);
    byModel.set(veh.model, entry);
  }
  return { models: [...byModel.values()] };
}

export function goalScopeSummary(spec: GoalSpec, dealer: Dealer): string {
  const own = spec.models.map((m) => getModelInfo(m)?.model_zh ?? m);
  if (!own.length && spec.brand) own.push(getBrandInfo(spec.brand)?.brand_zh ?? spec.brand);
  const rivals = (spec.competitors ?? []).map((c) => (getBrandInfo(c.brand)?.brand_zh ?? c.brand) + (c.models.length ? ' ' + c.models.map((m) => getModelInfo(m)?.model_zh ?? m).join('、') : ''));
  return [...own, ...rivals, ...(spec.category ? [spec.category === 'electric' ? '纯电车型' : '新能源车型'] : []), ...(!own.length && !rivals.length && !spec.category ? ['本店在售车型'] : []), spec.nationwide ? '全国' : [spec.province, spec.location].filter((x, i, a) => x && a.indexOf(x) === i).join(' · ') || dealer.city].join(' · ');
}

const confirmationShape = v.object({
  fingerprint: v.string({ min: 64, max: 64 }),
  selected_keys: v.array(v.string({ min: 1, max: 300 }), { max: 300 }),
  additions: v.array(v.object({ base_key: v.string({ min: 1, max: 300 }), suffix: v.string({ min: 1, max: 20 }) }), { max: 20 }),
});
export function confirmationValidator(raw: unknown, path = 'confirmation') {
  const parsed = confirmationShape(raw, path);
  if (Object.keys(raw as object).some((k) => !['fingerprint', 'selected_keys', 'additions'].includes(k)) || (raw as { additions: object[] }).additions.some((a) => Object.keys(a).some((k) => !['base_key', 'suffix'].includes(k)))) throw new ValidationError(path, '搜索范围包含未知字段，请重新预览');
  return parsed;
}
export type GoalConfirmation = ReturnType<typeof confirmationValidator>;
export const QUERY_SUFFIXES = ['价格', '落地多少', '优惠多少', '有现车吗', '值得买吗', '求推荐', '试驾体验'] as const;

export function prepareGoal(ctx: AppContext, dealerId: string, text: string) {
  const dealer = getDealer(ctx, dealerId);
  const spec = parseGoal(text, dealer, ctx.clock.now(), catalogFor(ctx, dealerId));
  const plan = buildQueryPlan(ctx, dealer, spec);
  const warnings: { code: string; field: string; message: string; blocking: boolean }[] = [];
  if (!spec.nationwide && !spec.location && !spec.province) warnings.push({ code: 'default_area', field: 'text', message: '未指定地区，使用门店所在城市：' + dealer.city, blocking: false });
  if (spec.nationwide || (spec.province && spec.province !== dealer.province)) warnings.push({ code: 'out_of_area', field: 'text', message: '搜索范围不等于服务范围；明确异地买家的评分会受限制，可能无法成为合格线索。', blocking: false });
  const queries = plan.queries.map((q) => ({ ...q, key: queryKey(q.text) }));
  const fingerprint = createHash('sha256').update(JSON.stringify({ dealer_id: dealerId, text: text.normalize('NFKC').trim(), spec: { ...spec, timeframe: spec.timeframe ? { label: spec.timeframe.label, end: spec.timeframe.end.slice(0, 10) } : undefined }, queries, area: plan.targets.area })).digest('hex');
  return { spec, queries, warnings, fingerprint, summary: goalScopeSummary(spec, dealer), addition_suffixes: QUERY_SUFFIXES, can_confirm: queries.length > 0 };
}

export function confirmGoal(ctx: AppContext, dealerId: string, text: string, raw: unknown): GoalSpec {
  const confirmation = confirmationValidator(raw, 'confirmation');
  const preview = prepareGoal(ctx, dealerId, text);
  if (confirmation.fingerprint !== preview.fingerprint) throw new ValidationError('confirmation', '范围已变化，请重新预览');
  const byKey = new Map(preview.queries.map((q) => [q.key, q]));
  const queries: PlannedQuery[] = [];
  const append = (q: PlannedQuery) => { if (!queries.some((old) => queryKey(old.text) === queryKey(q.text))) queries.push(q); };
  for (const key of confirmation.selected_keys) {
    const q = byKey.get(key);
    if (!q) throw new ValidationError('confirmation', '搜索词不属于当前计划，请重新预览');
    const { key: _, ...planned } = q;
    append(planned);
  }
  for (const addition of confirmation.additions) {
    const q = byKey.get(addition.base_key);
    if (!q || !QUERY_SUFFIXES.includes(addition.suffix as typeof QUERY_SUFFIXES[number])) throw new ValidationError('confirmation', '请从建议用词中选择基础词，并选择有效的购车问题');
    const { key: _, ...planned } = q;
    append({ ...planned, text: q.text + ' ' + addition.suffix, generation_reason: q.generation_reason + '；操作人明确添加购车问题：' + addition.suffix });
  }
  if (!queries.length) throw new ValidationError('confirmation', '至少保留一个搜索词');
  return { ...preview.spec, confirmed_search: { fingerprint: preview.fingerprint, queries } };
}
