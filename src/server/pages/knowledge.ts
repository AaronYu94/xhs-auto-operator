/** Reviewed brand/store reference documents, with immutable revision history. */
import type { Dealer } from '../../core/types.ts';
import { listKnowledgeDocuments, type KnowledgeDocument } from '../../skills/operations/dealer-brain/index.ts';
import { isValidAt, validityStartMs, validityEndMs } from '../../skills/operations/dealer-brain/shared.ts';
import { knowledgeTopicKey } from '../../skills/operations/dealer-brain/library.ts';
import type { Reply, RequestContext } from '../http.ts';
import { humanActor } from '../humanize.ts';
import { esc, href } from '../render.ts';
import { dealerTz, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

export const KNOWLEDGE_TOPICS = [['warranty', '官方质保'], ['configuration', '官方配置'], ['store_policy', '门店政策'], ['business_hours', '营业时间'], ['service', '门店服务'], ['delivery', '交付流程'], ['appointment_process', '预约流程'], ['charging', '充电说明'], ['other', '其他资料']] as const;
export const knowledgeTopicLabel = (topic: string): string => KNOWLEDGE_TOPICS.find(t => t[0] === knowledgeTopicKey(topic))?.[1] ?? topic;
export const knowledgeLink = (dealerId: string, id: string): string => href('/knowledge', { dealer: dealerId, document: id });
export function sourceLocator(value: string): string {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol)) return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer">${esc(value)}</a>`;
  } catch { /* Document/page locators remain plain text. */ }
  return esc(value);
}
export function knowledgeState(d: KnowledgeDocument, now: Date, tz: string): string {
  if (d.status === 'draft') return '草稿 · 未参与回复';
  if (d.status === 'archived') return '已归档 · 未参与回复';
  if (d.valid_until && validityEndMs(d.valid_until, tz) < now.getTime()) return '已过期';
  if (d.valid_from && validityStartMs(d.valid_from, tz) > now.getTime()) return '未生效';
  if (!isValidAt(d.valid_from, d.valid_until, now, tz)) return '已过期';
  return d.reviewed_by ? '已发布' : '未审核';
}
function input(label: string, name: string, value: string | number | null | undefined, extra = ''): string {
  return `<label>${label}<input name="${name}" value="${esc(String(value ?? ''))}" ${extra}></label>`;
}
function editor(dealer: Dealer, scope: string, d?: KnowledgeDocument): string {
  return `<form class="kb-editor stack" data-knowledge-save data-url="/api/dealers/${esc(dealer.id)}/knowledge-library" data-dealer="${esc(dealer.id)}">
    ${d ? `<input type="hidden" name="document_id" value="${esc(d.document_id)}"><input type="hidden" name="expected_version" value="${d.version}">` : ''}
    <div class="kb-fields"><label>资料范围<select name="scope" ${d ? 'disabled' : ''}><option value="brand" ${scope === 'brand' ? 'selected' : ''}>品牌资料 · 同集团经营该品牌的门店共享</option><option value="store" ${scope === 'store' ? 'selected' : ''}>门店资料 · 仅当前门店</option></select></label>
    <label>品牌<select name="brand" ${d ? 'disabled' : ''}>${dealer.brands.map(b => `<option ${d?.brand === b ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>
    <label>主题<select name="topic">${[...KNOWLEDGE_TOPICS, ...(d && !KNOWLEDGE_TOPICS.some(t => t[0] === d.topic) ? [[d.topic, d.topic]] : [])].map(([value, label]) => `<option value="${esc(value)}" ${(d?.topic ?? (scope === 'store' ? 'store_policy' : 'warranty')) === value ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>
    ${input('资料标题', 'title', d?.title, 'required maxlength="200"')}
    ${input('来源名称', 'source', d?.source, 'required maxlength="300" placeholder="例如：品牌保修手册"')}
    ${input('来源位置 / 链接', 'source_locator', d?.source_locator, 'required maxlength="1000" placeholder="文档名与页码，或原始网址"')}
    ${input('适用车型（选填）', 'model', d?.model, 'maxlength="100"')}
    ${input('年款（选填）', 'model_year', d?.model_year, 'type="number" min="1900" max="2200"')}
    ${input('配置版本（选填）', 'trim', d?.trim, 'maxlength="100"')}
    ${input('地区（选填）', 'region', d?.region, 'maxlength="100"')}
    ${input('生效日期（选填）', 'valid_from', d?.valid_from, d?.valid_from?.includes('T') ? 'type="text"' : 'type="date"')}
    ${input('有效截止日期（选填）', 'valid_until', d?.valid_until, d?.valid_until?.includes('T') ? 'type="text"' : 'type="date"')}
    </div><label>导入 UTF-8 文本 / Markdown（选填）<input type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" data-knowledge-file></label><p class="small muted" data-import-feedback>支持 .txt、.md、.markdown，最大 300 KB。导入后请核对正文与来源。</p>
    <label>资料正文<textarea name="content" rows="12" required maxlength="100000" placeholder="粘贴原始资料，保留可核对的原文段落。">${esc(d?.content ?? '')}</textarea></label>
    <p class="small muted">保存为新草稿后，须单独审核并发布才会用于回复。质保与配置使用品牌资料；门店流程使用门店资料。</p>
    <div class="row"><button type="submit" class="btn btn-primary">${d ? '保存新版本草稿' : '保存草稿'}</button><span role="alert" data-knowledge-feedback></span></div>
  </form>`;
}
function detail(dealer: Dealer, d: KnowledgeDocument, history: KnowledgeDocument[], now: Date, tz: string): string {
  const latest = history[0];
  const published = history.find(v => v.status === 'published' && v.id !== d.id);
  return `<section class="kb-detail" aria-label="资料详情"><header><h2>${esc(d.title)}</h2><p>${esc(knowledgeState(d, now, tz))} · v${d.version} · ${esc(knowledgeTopicLabel(d.topic))}</p></header>
    <dl class="kb-meta"><div><dt>来源</dt><dd>${esc(d.source)} · ${sourceLocator(d.source_locator)}</dd></div><div><dt>适用范围</dt><dd>${esc([d.brand, d.model, d.model_year, d.trim, d.region].filter(x => x != null).join(' · '))} · ${d.scope === 'brand' ? '同集团品牌共享' : '仅当前门店'}</dd></div><div><dt>有效期</dt><dd>${esc(d.valid_from ?? '不限开始')} 至 ${esc(d.valid_until ?? '不限截止')}（${esc(tz)}）</dd></div><div><dt>审核</dt><dd>${d.reviewed_by ? `${esc(humanActor(d.reviewed_by))} · ${esc(d.reviewed_at ?? '')}` : '尚未审核发布'}</dd></div></dl>
    ${d.status === 'draft' && published ? `<p class="small">当前草稿尚未参与回复。<a href="${esc(knowledgeLink(dealer.id, published.id))}">查看已发布版本 v${published.version}</a></p>` : ''}<pre class="kb-prose">${esc(d.content)}</pre>
    <div class="row kb-actions">${d.status === 'draft' && d.id === latest.id ? `<button type="button" class="btn btn-primary" aria-controls="knowledge-confirm-panel" aria-expanded="false" data-knowledge-transition="publish" data-url="/api/dealers/${esc(dealer.id)}/knowledge-library/${esc(d.id)}/publish">审核并发布此版本</button>` : ''}${d.status !== 'archived' ? `<button type="button" class="btn btn-ghost" aria-controls="knowledge-confirm-panel" aria-expanded="false" data-knowledge-transition="archive" data-url="/api/dealers/${esc(dealer.id)}/knowledge-library/${esc(d.id)}/archive">归档此版本</button>` : ''}<span role="alert" data-knowledge-feedback></span></div>
    <section id="knowledge-confirm-panel" class="kb-section" data-knowledge-confirm hidden aria-labelledby="knowledge-confirm-title" aria-describedby="knowledge-confirm-description">
      <h3 id="knowledge-confirm-title" data-confirm-title>确认资料操作</h3><p id="knowledge-confirm-description" data-confirm-description></p>
      <label data-confirm-ack-label><input type="checkbox" data-confirm-ack> 我已核对来源、正文与适用范围</label>
      <div class="row kb-actions"><button type="button" class="btn btn-primary" data-confirm-submit>确认</button><button type="button" class="btn btn-ghost" data-confirm-cancel>取消</button><span role="alert" data-knowledge-feedback></span></div>
    </section>
    ${d.id === latest.id ? `<details class="kb-section"><summary>编辑为新版本</summary>${editor(dealer, d.scope, d)}</details>` : `<p class="small">这是历史版本。<a href="${esc(knowledgeLink(dealer.id, latest.id))}">打开最新版本 v${latest.version}</a></p>`}
    <details class="kb-section"><summary>版本历史 · ${history.length} 个版本</summary><ol class="kb-history">${history.map(v => `<li><a href="${esc(knowledgeLink(dealer.id, v.id))}">v${v.version} · ${esc(v.title)}</a> <span>${esc(knowledgeState(v, now, tz))} · ${esc(v.reviewed_by ? humanActor(v.reviewed_by) : '未审核')}</span></li>`).join('')}</ol></details>
  </section>`;
}
export function knowledgePage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  if (!dealer) return renderPage(env, rc, { title: '知识资料', active: 'setup', dealer, dealers, h1: '知识资料', subtitle: '尚未配置门店', body: noDealerBody() });
  const requested = rc.query.get('dealer') ?? rc.query.get('dealer_id');
  const docs = requested && requested !== dealer.id ? [] : listKnowledgeDocuments(ctx, dealer.id);
  const selected = docs.find(d => d.id === rc.query.get('document'));
  const scope = selected?.scope ?? (rc.query.get('scope') === 'store' ? 'store' : 'brand');
  const now = ctx.clock.now(), tz = dealerTz(dealer);
  const latest = docs.filter((d, i) => docs.findIndex(x => x.document_id === d.document_id) === i);
  const q = rc.query.get('q')?.trim() ?? '', status = rc.query.get('status') ?? '';
  const visible = latest.filter(d => d.scope === scope && (!q || [d.title, d.source, d.brand, d.model].join(' ').toLowerCase().includes(q.toLowerCase())) && (!status || (status === 'expired' ? knowledgeState(d, now, tz) === '已过期' : d.status === status)));
  const nav = `<nav class="sub-links" aria-label="设置分区"><a href="${esc(href('/setup', { dealer: dealer.id }))}">门店信息</a><a href="${esc(href('/workers', { dealer: dealer.id }))}">执行分工</a><a class="is-on" aria-current="page" href="${esc(href('/knowledge', { dealer: dealer.id }))}">知识资料</a></nav>`;
  const body = `${nav}<div class="kb"><div class="kb-heading"><div><h2>知识资料</h2><p class="muted">维护回复可引用的品牌资料与门店规则。</p></div><a class="btn btn-primary" href="${esc(href('/knowledge', { dealer: dealer.id, scope, new: '1' }))}">新建资料</a></div>
    <nav class="sub-links" aria-label="资料范围">${(['brand', 'store'] as const).map(s => `<a ${scope === s ? 'class="is-on" aria-current="page"' : ''} href="${esc(href('/knowledge', { dealer: dealer.id, scope: s }))}">${s === 'brand' ? '品牌资料' : '门店资料'} · ${latest.filter(d => d.scope === s).length}</a>`).join('')}</nav>
    <div class="kb-layout"><section class="kb-register" aria-label="资料列表"><form method="get" action="/knowledge" class="kb-filters"><input type="hidden" name="dealer" value="${esc(dealer.id)}"><input type="hidden" name="scope" value="${scope}"><label>搜索资料<input name="q" value="${esc(q)}" placeholder="标题、来源或车型"></label><label>状态<select name="status">${[['', '全部状态'], ['draft', '草稿'], ['published', '已发布（含过期）'], ['expired', '已过期'], ['archived', '已归档']].map(([v, label]) => `<option value="${v}" ${status === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label><button class="btn btn-ghost" type="submit">筛选</button></form>
    <p class="small muted">${visible.length} 份资料 · 每份显示最新版本</p><div class="kb-list">${visible.length ? visible.map(d => `<a class="kb-row" ${selected?.document_id === d.document_id ? 'aria-current="page"' : ''} href="${esc(knowledgeLink(dealer.id, d.id))}"><strong>${esc(d.title)}</strong><span>${esc(knowledgeState(d, now, tz))} · v${d.version}</span><small>${esc([d.brand, d.model, d.source].filter(Boolean).join(' · '))}</small></a>`).join('') : `<p>${q || status ? '没有符合筛选的资料。' : '尚无资料。新建一份，填写来源、适用范围与正文，再审核发布。'}</p>${q || status ? `<a href="${esc(href('/knowledge', { dealer: dealer.id, scope }))}">清除筛选</a>` : ''}`}</div></section>
    ${rc.query.get('new') === '1' ? `<section class="kb-detail"><h2>新建${scope === 'brand' ? '品牌' : '门店'}资料</h2>${editor(dealer, scope)}</section>` : selected ? detail(dealer, selected, docs.filter(d => d.document_id === selected.document_id), now, tz) : `<section class="kb-detail"><h2>${rc.query.has('document') ? '无法打开这份资料' : '选择资料查看来源与版本'}</h2><p class="muted">${rc.query.has('document') ? '当前门店没有这份资料的访问权限，或资料不存在。' : '品牌资料在同集团经营该品牌的门店间共享；门店资料只供当前门店使用。草稿、归档与过期资料不会用于回复。'}</p></section>`}</div>
    <section class="kb-preview" id="query-preview"><h2>试查回复依据</h2><p class="muted">使用已发布且在有效期内的资料试查。车型、年款、配置或地区不明确时，会提示补充。</p><form class="stack" data-knowledge-search data-url="/api/dealers/${esc(dealer.id)}/knowledge-library/search" data-dealer="${esc(dealer.id)}"><label>客户问题<textarea name="text" required maxlength="2000" rows="2" placeholder="例如：G9 质保怎么规定？"></textarea></label><div class="kb-fields"><label>品牌<select name="brand"><option value="">尚未确认</option>${dealer.brands.map(b => `<option>${esc(b)}</option>`).join('')}</select></label>${input('车型（选填）', 'model', '')}${input('年款（选填）', 'model_year', '', 'type="number" min="1900" max="2200"')}${input('配置（选填）', 'trim', '')}${input('地区（选填）', 'region', '')}<label>主题<select name="topic"><option value="">按问题查找</option>${KNOWLEDGE_TOPICS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label></div><div class="row"><button type="submit" class="btn btn-primary">试查资料</button><span role="alert" data-knowledge-feedback></span></div></form><div class="kb-search-result" aria-live="polite" data-knowledge-results></div></section></div>`;
  return renderPage(env, rc, { title: '知识资料', active: 'setup', dealer, dealers, h1: '知识资料', subtitle: dealer.name, body });
}
