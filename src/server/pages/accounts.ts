import { hasSalesAuthorization } from '../../operator/account-duties.ts';
import { avatarFallbackSvg } from './components.ts';
import { accountNotesStatus } from '../../operator/account-profile-sync.ts';
import { isRecentCheck } from './connection-state.ts';
import { inboxReadStatus } from './inbox-read-status.ts';
import { maintenanceJob } from '../../operator/system-maintenance.ts';
/** 账号: the dealer's own Xiaohongshu accounts — add, QR login, persona, focus, health, workload and performance. */
import type { AppContext } from '../../app/context.ts';
import { ACCOUNT_TYPES, type AuthState, type XhsCapability } from '../../core/types.ts';
import { inboxPollHealth, inboxPollHoldReason, inboxSessionIssuePredates } from '../../skills/sales/conversation/inbox-health.ts';
import { getAccountVoice } from '../../skills/content/account-voice/index.ts';
import { listFleet } from '../../skills/operations/account-brain/index.ts';
import { getAccountSessions } from '../../skills/operations/account-sessions/index.ts';
import { getAccountsOverview } from '../../skills/operations/analytics/index.ts';
import type { Reply, RequestContext } from '../http.ts';
import { ACCOUNT_TYPE, ago, capabilityPill, dataBody, esc, fmtTime, healthPill, hint, href, pct, pill, sectionHead, unfinishedButton, unfinishedTag } from '../render.ts';
import { CAPABILITY_NAME, humanCapability, humanProblem, scrubInternals } from '../humanize.ts';
import { xhsImageSrc } from '../api/media.ts';
import { dealerTz, noDealerBody, renderPage, resolveDealer, type PageEnv } from './shell.ts';

const AUTH: Record<AuthState, [string, 'green' | 'amber' | 'neutral']> = {
  authenticated: ['已登录', 'green'],
  requires_auth: ['需要扫码登录', 'amber'],
  unknown: ['登录状态未知', 'neutral'],
};
/** A session on this very machine: its address is plumbing, and there is nothing for a store to set. */
const LOCAL_ENDPOINT_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:\/|$)/i;

const KEY_CAPS: XhsCapability[] = ['search_public_content', 'read_public_comments', 'publish_content', 'reply_comments', 'send_messages', 'receive_messages'];
const RECOMMENDED_FLEET = 5;

/**
 * 账号语言风格: what this account's own notes taught the system about how it writes. Shown as the rules a person can
 * check, never as a label like「专业」—— and with the sample it was learned from, so it can be argued with.
 */
function voiceBlock(ctx: AppContext, accountId: string, nickname: string, nowMs: number): string {
  const profile = getAccountVoice(ctx, accountId);
  const learn = (label: string, cls: string) =>
    `<button class="btn ${cls} btn-sm" data-rovi="button" data-rovi-label="学习「${esc(nickname)}」的语言风格" data-action="call" data-url="/api/accounts/${esc(accountId)}/voice" data-pending="正在读取历史笔记…" data-success-detail="1" data-success="已学习">${label}</button>`;
  if (!profile) {
    return `<details class="acct-voice"><summary class="tiny muted">语言风格 <span class="veh-flag is-todo">未学习</span></summary>
      <p class="tiny muted">学它自己笔记的写法${hint('读这个账号已经发过的笔记，记下它的标题写法、句式长短、emoji 和结尾引导语的习惯。学完以后，写笔记、发私信、回客户都照它自己的写法来，每个账号各学各的，不会串。')}</p>
      <div class="row">${learn('学习语言风格', 'btn-ink')}</div></details>`;
  }
  const rules = profile.rules.slice(0, 6).map((r) => `<li>${esc(r.rule)}<span class="tiny muted"> · ${esc(r.basis)}</span></li>`).join('');
  const example = profile.examples[0];
  return `<details class="acct-voice"><summary class="tiny muted">语言风格 <span class="veh-flag is-ai">学自 ${esc(profile.sample_count)} 篇</span> <span class="tiny muted">${esc(ago(profile.analyzed_at, nowMs))}</span></summary>
    <ul class="veh-list">${rules}</ul>
    ${profile.avoid.length > 0 ? `<p class="tiny muted">不这样写：${esc(profile.avoid.join('；'))}</p>` : ''}
    ${example ? `<p class="tiny muted">它平时的样子：《${esc(example.title)}》${esc(example.excerpt.slice(0, 60))}…</p>` : ''}
    <div class="row">${learn('重新学习', 'btn-ghost')}</div>
  </details>`;
}

export function accountsPage(env: PageEnv, rc: RequestContext): Reply {
  const { ctx } = env.runtime;
  const { dealer, dealers } = resolveDealer(ctx, rc);
  if (!dealer) return renderPage(env, rc, { title: '账号', active: 'accounts', dealer: null, dealers, h1: '账号', subtitle: '尚未配置门店', body: noDealerBody() });
  const sessions = getAccountSessions(ctx, dealer.id);
  const tz = dealerTz(dealer);
  const xhsConfig = env.runtime.config.xhs;
  const dmReader = xhsConfig?.kind === 'mcp' && Boolean(xhsConfig.mcp.dm_reader);
  const overview = new Map(getAccountsOverview(ctx, dealer.id).map((r) => [r.account_id, r]));
  const fleet = new Map(listFleet(ctx, { dealer_id: dealer.id }).map((b) => [b.account.id, b]));
  const nowMs = ctx.clock.now().getTime();
  const loginApi = sessions[0]?.provider.login_api ?? Boolean(ctx.xhs.auth);
  // Xiaohongshu rejects QR logins scanned from the instance's headless browser: prefer the visible login window when this
  // host can open one, keep the in-console QR code as the fallback.
  const loginWindow = sessions[0]?.provider.login_window ?? Boolean(ctx.xhs.auth?.visibleLogin);
  // On a server nobody sees the window: the console shows the QR code it displays, and the headless fallback (which
  // Xiaohongshu rejects anyway) is not offered.
  const windowHere = sessions[0]?.provider.login_window_here ?? (ctx.xhs.auth?.visibleLogin?.windowHere ?? false);
  // This host runs the instances itself: the console can start an account's own instance instead of the fleet script.
  const localInstances = sessions[0]?.provider.local_instances ?? Boolean(ctx.xhs.auth?.localInstance);
  // Or instances were provisioned ahead of time: the console binds an account to a free one.
  const instancePool = sessions[0]?.provider.instance_pool ?? Boolean(ctx.xhs.auth?.instancePool);
  const canConnect = localInstances || instancePool;

  const rows: string[] = [];
  const cards = sessions
    .map((s) => {
      const o = overview.get(s.account_id);
      const brain = fleet.get(s.account_id);
      const persona = brain?.persona;
      const account = brain?.account;
      // Never present an imported / assumed login as fact: until a live probe has run, the state is "not checked".
      const recent = isRecentCheck(s.auth_checked_at, nowMs);
      const sales = s.status === 'active' && hasSalesAuthorization(ctx, s.account_id);
      const inbox = sales ? inboxPollHealth(ctx, s.account_id) : undefined;
      const readStatus = sales ? inboxReadStatus(ctx, s.account_id, tz, undefined, dmReader) : '';
      const authJob = s.status === 'active' && s.auth_state === 'unknown' ? maintenanceJob(ctx, 'auth:' + s.account_id) : undefined;
      const retryAt = authJob?.state === 'retrying' && s.auth_checked_at && authJob.updated_at >= s.auth_checked_at ? Date.parse(authJob.next_at) : NaN;
      const inboxHold = inboxPollHoldReason(inbox);
      // A recent unsuccessful connection recheck cannot confirm an older
      // inbox login problem. Keep the inbox hold visible in its own record.
      const staleInboxIssue = recent && s.auth_state === 'unknown' && inboxSessionIssuePredates(inbox, s.auth_checked_at);
      const needsLogin = !staleInboxIssue && (inbox?.reason === 'requires_auth' || inbox?.reason === 'challenge');
      const [authLabel, authTone] = needsLogin
        ? [inbox.reason === 'challenge' ? '需要安全验证' : AUTH.requires_auth[0], 'amber'] as const
        : recent ? AUTH[s.auth_state] : ([s.auth_checked_at ? '登录待复检' : '登录未检测', 'neutral'] as const);
      const caps = KEY_CAPS.map((cap) => {
        const view = s.capabilities[cap];
        return `<span class="tiny">${esc(CAPABILITY_NAME[cap])} ${view && isRecentCheck(view.checked_at, nowMs) ? capabilityPill(view.status, '上次检测：' + humanCapability(cap, view.status, view.reason)) : pill('待复检', 'neutral')}</span>`;
      }).join(' ');
      const needsEndpoint = loginApi && s.endpoint.source === 'none';
      // Where this account's session actually runs is infrastructure: the card says whether it is connected, and the
      // address lives in 高级设置 for the rare case of a session on another machine.
      const advanced = `<details class="acct-adv"><summary class="tiny muted">高级设置</summary><div class="inline-form" id="ep-${esc(s.account_id)}"><input type="url" name="url" value="${esc(s.configured_endpoint_url ?? '')}" placeholder="留空＝这台电脑" aria-label="这个账号登录在哪台电脑"><button class="btn btn-ghost btn-sm" data-action="call" data-method="PUT" data-url="/api/accounts/${esc(s.account_id)}/endpoint" data-form="#ep-${esc(s.account_id)}" data-success="已保存">保存</button></div><p class="tiny muted">这个账号的登录默认放在这台电脑上，只有放在另一台电脑时才要填。</p></details>`;
      const endpoint = !loginApi
        ? ''
        : needsEndpoint
          ? canConnect
            ? '' // one click below connects it
            : advanced // the only way to connect it here: say where its session runs
          : s.endpoint.source === 'env' || !s.configured_endpoint_url || LOCAL_ENDPOINT_RE.test(s.configured_endpoint_url)
            ? '' // runs on this machine: no address to show and nothing to set
            : advanced;
      // Env-pinned instances are not ours to start or move; everything else on this host can be started from here.
      // A provisioned instance has nothing to restart from here: the button only appears while the account has none.
      const startInstance =
        canConnect && s.endpoint.source !== 'env' && (localInstances || needsEndpoint)
          ? `<button class="btn ${needsEndpoint ? 'btn-primary' : 'btn-ghost'} btn-sm" data-action="call" data-url="/api/accounts/${esc(s.account_id)}/instance" data-pending="正在准备…" data-success="准备好了，接下来扫码登录" title="给这个账号单独准备一个登录环境，和别的账号互不影响">${needsEndpoint ? '准备登录环境' : '重新准备'}</button>`
          : '';
      // No instance yet: logging in cannot work, the hint below says what to do first.
      const disabled = needsEndpoint && !canConnect ? ' disabled title="登录服务暂不可用，系统维护中"' : '';
      const qrButton = (label: string, cls: string) =>
        `<button class="btn ${cls} btn-sm"${disabled} data-action="qr-login" data-url="/api/accounts/${esc(s.account_id)}/login" data-sync-url="/api/accounts/${esc(s.account_id)}/sync" data-account="${esc(s.nickname)}"${loginWindow ? ' data-window="1"' : ''}>${label}</button>`;
      const loginButtons = !loginApi
        ? '<span class="tiny muted">扫码连接暂不可用，请稍后重试；已有账号仍会保留</span>'
        : loginWindow
          ? `<button class="btn btn-ghost btn-sm"${disabled} data-action="window-login" data-url="/api/accounts/${esc(s.account_id)}/login-window" data-status-url="/api/accounts/${esc(s.account_id)}/login-window/status" data-sync-url="/api/accounts/${esc(s.account_id)}/sync" data-account="${esc(s.nickname)}"${windowHere ? ' data-here="1"' : ''}>${windowHere ? '扫码登录（登录窗口）' : '扫码登录'}</button>${windowHere ? qrButton('二维码（备用）', 'btn-ghost') : ''}`
          : qrButton('扫码登录', 'btn-ghost');
      // Real Xiaohongshu profile from the account's last confirmed login check; nothing is shown before one ran.
      const profile = s.platform_profile;
      const notesSync=ctx.db.get<{state:string}>('SELECT state FROM account_profile_sync WHERE account_id=?',s.account_id);
      const notesPending=notesSync && notesSync.state!=='succeeded';
      const siteLabel = profile?.site === 'rednote' ? 'Rednote · 资料读取测试' : '小红书';
      const avatarSrc = xhsImageSrc(profile?.avatar_url);
      // Status dot = real login state only; an unchecked session is a hollow dot, never drawn as logged in.
      const dot = needsLogin ? 'st-dot-warn' : !recent ? 'st-dot-idle' : s.auth_state === 'authenticated' ? 'st-dot-ok' : s.auth_state === 'requires_auth' ? 'st-dot-warn' : 'st-dot-idle';
      const avatar = `<span class="acct-avatar">${avatarFallbackSvg}${avatarSrc ? `<img src="${esc(avatarSrc)}" alt="" loading="lazy">` : ''}<span class="st-dot ${dot}" title="${esc(authLabel)}"></span></span>`;
      const count = (n: number | null) => (n === null ? '未知' : esc(n));
      const xhsBlock = profile
        ? `<div class="acct-xhs">
    ${profile.bio ? `<p class="acct-bio">${esc(profile.bio)}</p>` : ''}
    <div class="acct-stats"><span><b>${count(profile.fans)}</b> 粉丝</span><span><b>${count(profile.follows)}</b> 关注</span><span><b>${count(profile.liked_and_collected)}</b> 获赞与收藏</span></div>
    <div class="tiny muted">${profile.red_id ? `小红书号 ${esc(profile.red_id)} · ` : ''}${profile.ip_location ? `IP属地 ${esc(profile.ip_location)} · ` : ''}${siteLabel}资料 ${esc(ago(s.platform_profile_at, nowMs))}同步</div>
    ${notesSync ? `<div class="tiny muted" role="status" data-profile-sync="${esc(s.account_id)}">${esc(accountNotesStatus(ctx,s.account_id).message)}</div>${notesPending ? '<div data-synced-notes class="acct-notes"></div>' : ''}` : ''}
    ${
      profile.notes.length
        ? `<div class="acct-notes">${profile.notes
            .slice(0, 6)
            .map((n) => {
              const cover = xhsImageSrc(n.cover_url);
              return `<a class="acct-note" data-image-preview href="${esc(n.url)}" target="_blank" rel="noopener noreferrer" title="${esc(n.title)}">${cover ? `<span class="acct-note-empty" data-image-fallback hidden>封面暂不可用</span><img src="${esc(cover)}" alt="" loading="lazy">` : '<span class="acct-note-empty">封面暂不可用</span>'}<span class="acct-note-title">${esc(n.title || '（无标题）')}</span><span class="tiny muted">${n.liked_count === null ? '赞 未知' : `赞 ${esc(n.liked_count)}`}</span></a>`;
            })
            .join('')}</div>`
        : notesPending ? '' : '<div class="tiny muted">尚未读取到公开笔记</div>'
    }
    ${unfinishedTag('account_history_ingest')}
  </div>`
        : `<div class="tiny muted">${s.auth_checked_at ? '登录之后这里会显示它在小红书上的真实资料' : '系统会自动读取账号头像、粉丝和笔记'}</div>`;
      const paused = s.status !== 'active';
      rows.push(`<tr class="account-row" data-account-row="${esc(s.account_id)}" data-account-name="${esc((profile?.nickname ?? s.nickname) + ' ' + (account?.salesperson_name ?? ''))}" data-account-type="${esc(s.account_type)}" data-account-paused="${paused}" data-account-attention="${Boolean(inboxHold) || !recent || s.auth_state !== 'authenticated'}"><td><button type="button" class="account-row-link" data-account-open="${esc(s.account_id)}" aria-controls="account-${esc(s.account_id)}" aria-expanded="false">${avatar}<span><span class="primary">${esc(profile?.nickname ?? s.nickname)}</span><span class="secondary">${siteLabel} · ${esc(ACCOUNT_TYPE[s.account_type])} · ${esc(account?.city ?? '')}</span></span></button></td><td>${pill(authLabel, authTone)}${paused ? pill('已暂停', 'neutral') : inboxHold && !needsLogin ? pill('私信待恢复', 'amber') : ''}</td><td class="account-owner">${esc(account?.salesperson_name || '未设置负责人')}</td><td>${esc(o?.active_leads ?? 0)}</td></tr>`);
      return `<article class="acct" id="account-${esc(s.account_id)}" data-account-panel="${esc(s.account_id)}">
  <div class="acct-top">${avatar}<div><div class="primary">${esc(profile?.nickname ?? s.nickname)}</div><div class="secondary">${esc(ACCOUNT_TYPE[s.account_type])}${account?.salesperson_name ? ` · ${esc(account.salesperson_name)}` : ''} · ${esc(account?.city ?? '')}</div>${profile?.nickname && profile.nickname !== s.nickname ? `<div class="tiny muted">已保存昵称：${esc(s.nickname)}</div>` : ''}</div></div>
  <div class="row">${pill(authLabel, authTone)}<span class="small muted">${s.auth_checked_at ? `上次检测：${esc(ago(s.auth_checked_at, nowMs))}` : '尚未检测'} · 操作前会再次校验</span></div>
  <div class="row">${pill(sales ? '销售跟进已授权' : paused ? '账号暂停跟进' : '销售跟进未授权', sales ? 'green' : 'neutral')}<a class="link small" href="${esc(href('/workers', { dealer: dealer.id }))}#sales-authorization">管理销售授权</a></div>
  ${inboxHold ? `<p class="small">${esc(inboxHold)}。</p>` : ''}
  <div class="acct-foot">
    ${needsLogin || needsEndpoint || recent && s.auth_state === 'requires_auth' ? loginButtons.replace('btn-ghost', 'btn-primary') : `<span class="small muted">${recent && s.auth_state === 'authenticated' ? '账号已连接，系统会自动维护连接状态' : '操作前会自动校验连接状态'}</span>`}
    <details class="account-maintenance"><summary>重新登录</summary><div class="row">${loginButtons}</div><p class="tiny muted">系统自动准备登录环境；只需扫码并在手机上确认。</p></details>
    <details class="account-maintenance"><summary>账号管理</summary><div class="row">${loginApi && !needsEndpoint ? `<button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/accounts/${esc(s.account_id)}/logout" data-confirm="退出后这个账号要重新扫码登录，确认？" data-success-detail="1" data-success="已退出登录" title="清掉这个账号保存下来的登录状态。换人接手、或者登错号了才用">退出登录</button>` : ''}
    <button class="btn btn-ghost btn-sm" data-action="call" data-method="PATCH" data-url="/api/accounts/${esc(s.account_id)}" data-body="${dataBody({ status: paused ? 'active' : 'paused' })}" data-confirm="${paused ? '恢复运营？' : '暂停后该账号不会被分配线索或发布，确认？'}" data-success="已更新">${paused ? '恢复' : '暂停'}</button>
    <button class="btn btn-ghost btn-sm" data-action="call" data-method="DELETE" data-url="/api/accounts/${esc(s.account_id)}" data-confirm="确认移除该账号？它负责的线索会回到线索池，再点一次" data-success-detail="1" data-success="账号已移除，线索保留在门店线索池" title="线索属于门店，不会随账号删除；已联系过客户的账号会保留历史记录">移除账号</button>
    </div></details>
    ${unfinishedButton('account_persona_edit', '编辑人设')}
    ${unfinishedButton('account_policy_edit', '审批策略与限额')}
  </div>
  <p class="small muted">发布节奏：${persona?.goals.monthly_posts ? `每月目标 ${esc(persona.goals.monthly_posts)} 篇` : '尚未设置月度目标'} · ${o?.posts_published_30d ?? 0} 篇近30天已发布</p>
  <p class="acct-pos">${persona?.content_positioning || persona?.bio ? `运营定位：${esc(persona?.content_positioning || persona?.bio || '')}` : ''}</p>
  <div class="acct-meta">
    <span>手上客户<b>${esc(o?.active_leads ?? 0)}</b></span><span>30天私信<b>${esc(o?.outreach_sent_30d ?? 0)}</b></span>
    <span>30天回复率<b>${o?.outreach_sent_30d ? esc(pct(o.reply_rate_30d)) : '暂无私信记录'}</b></span><span>90天预约<b>${esc(o?.appointments_90d ?? 0)}</b></span>
    <span>90天成交<b>${esc(o?.won_90d ?? 0)}</b></span><span>30天发笔记<b>${esc(o?.posts_published_30d ?? 0)}</b></span>
  </div>
  <div class="row"><span class="muted small">历史运营评分（非登录状态）</span> ${o && (o.outreach_sent_30d > 0 || o.posts_published_30d > 0 || o.appointments_90d > 0) ? healthPill(o.health_state, o.health_score) : '<span class="small muted">暂无近期运营数据</span>'} ${pill(authLabel, authTone)} ${paused ? pill(s.status === 'paused' ? '已暂停' : s.status, 'red') : ''}</div>
  <details class="acct-details"><summary>账号资料与能力</summary><div class="acct-detail-body">
  ${xhsBlock}
  <div class="chips">${(persona?.focus_models ?? []).map((m) => `<span class="chip-neutral">${esc(m)}</span>`).join('')}${persona?.tone ? `<span class="ev">${esc(persona.tone)}</span>` : ''}</div>
  ${o?.health_issues?.length ? `<div class="tiny muted">${esc(o.health_issues.join('；'))}</div>` : ''}
  ${needsLogin ? '' : `<div class="tiny muted">${s.auth_checked_at ? `${esc(ago(s.auth_checked_at, nowMs))}查过${!recent ? '：系统将自动更新连接状态' : s.auth_state === 'authenticated' ? '：已登录' : s.auth_state === 'requires_auth' ? '：需要本人扫码授权' : '：连接暂未确认，系统将自动重试'}` : '尚未检测登录状态'}</div>`}
  ${Number.isFinite(retryAt) ? `<p class="tiny muted">${retryAt > nowMs ? '最早复检连接：' + esc(fmtTime(authJob?.next_at, tz)) : '连接可复检，等待下一轮'}</p>` : ''}
  <div class="acct-capabilities">${caps}</div>
  ${readStatus ? `<details class="acct-voice"><summary class="tiny muted">私信读取记录</summary>${readStatus}</details>` : ''}
  ${voiceBlock(ctx, s.account_id, profile?.nickname ?? s.nickname, nowMs)}
  ${endpoint}
  </div></details>
  ${
        needsEndpoint
          ? canConnect
            ? '<div class="tiny" style="color:var(--amber)">账号尚未连接：点「准备登录环境」，系统会为它准备一个独立的登录环境，然后再扫码登录。</div>'
            : '<div class="tiny" style="color:var(--amber)">账号尚未连接：请在「高级设置」里填写它的账号服务地址，再扫码登录。</div>'
          : ''
      }

</article>`;
    })
    .join('');

  const rednoteAdd = ctx.xhs.auth?.instancePool?.list().some(p => p.site === 'rednote')
    ? `<button class="btn btn-ghost btn-sm" type="button" data-account-onboard="${esc(dealer.id)}" data-dealer-name="${esc(dealer.name)}" data-account-site="rednote">添加 Rednote 测试账号</button>` : '';
  const addForm = `<section class="stack" id="add-account"><h3>连接你的小红书账号</h3><p class="small muted">扫码读取真实资料，再确认负责人。账号作为共享资源，可在执行分工中授权使用。</p><button class="btn btn-primary" type="button" data-account-onboard="${esc(dealer.id)}" data-dealer-name="${esc(dealer.name)}">添加小红书账号</button>${rednoteAdd}</section>`;

  const extra =
    sessions.length > 0 && sessions.length < RECOMMENDED_FLEET && sessions.every(s => isRecentCheck(s.auth_checked_at, nowMs) && s.auth_state === 'authenticated')
      ? [{ tone: 'amber' as const, html: `现在只有 ${sessions.length} 个号，建议加到 ${RECOMMENDED_FLEET} 个以上${hint('门店官方号、几个销售的个人号，再加一个专门讲车或讲本地用车的号：覆盖的人不一样，找到的客户也不一样。同一个号发太多同类内容，曝光还会变差。')}` }]
      : [];
  const research = loginApi
    ? `<div class="card row"><div><div class="primary">研究账号${hint(['系统要在小红书上搜帖子、看评论，才能找到正在看车的人。这件事不用你们的运营号去做，而是用这里单独登录的一个号，免得打扰到正在经营的账号。', '这个号只负责看，不发笔记也不发私信。它一旦掉登录，就搜不到新客户了。'])}</div><div class="tiny muted">用于公开内容研究</div></div><span class="spacer"></span>
  <button class="btn btn-ghost btn-sm" data-action="call" data-url="/api/research-session/status" data-redirect="none" data-success="已检测，结果见上方提示">检测登录状态</button>
  ${
    loginWindow
      ? `<button class="btn btn-ghost btn-sm" data-action="window-login" data-url="/api/research-session/login-window" data-status-url="/api/research-session/login-window/status" data-sync-url="/api/research-session/status" data-account="研究账号"${windowHere ? ' data-here="1"' : ''}>${windowHere ? '扫码登录（登录窗口）' : '扫码登录'}</button>${
          windowHere
            ? `
  <button class="btn btn-ghost btn-sm" data-action="qr-login" data-url="/api/research-session/login" data-sync-url="/api/research-session/status" data-account="研究账号" data-window="1">二维码（备用）</button>`
            : ''
        }`
      : '<button class="btn btn-primary btn-sm" data-action="qr-login" data-url="/api/research-session/login" data-sync-url="/api/research-session/status" data-account="研究账号">扫码登录</button>'
  }</div>`
    : '';
  // Accounts removed from the fleet are not hidden away: the count says their history is still here.
  const removedCount = Number(
    ctx.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM xhs_accounts WHERE dealer_id = ? AND removed_at IS NOT NULL', dealer.id)?.n ?? 0,
  );
  const removedNote = removedCount > 0
    ? `<p class="small muted">另有 ${esc(removedCount)} 个已经不用的号${hint('它们不再接客户、也不发内容，只保留以前发过的私信、对话和笔记，方便回头查。客户是门店的，移走账号时已经回到公共客户池，会重新分给别人。')}</p>`
    : '';
  const body = `${sectionHead('当前账号', {
    note: sessions.length ? `${sessions.length} 个号` : '还没有账号',
    right: sessions.length ? `<div class="section-actions" id="add-account"><button class="btn btn-ghost btn-sm" type="button" data-account-onboard="${esc(dealer.id)}" data-dealer-name="${esc(dealer.name)}">添加小红书账号</button>${rednoteAdd}</div>` : '',
  })}
${sessions.length ? '' : `<div style="margin-bottom:20px">${addForm}</div>`}
${research ? `<details class="account-research"><summary class="btn btn-ghost btn-sm">研究账号</summary>${research}</details>` : ''}
${sessions.length ? `<div class="account-workspace" data-dealer="${esc(dealer.id)}" data-auth-rendered-at="${nowMs}" data-auth-snapshot="${esc(JSON.stringify(sessions.map(s=>[s.account_id,s.auth_state,s.auth_checked_at])))}"><div class="account-register"><div class="account-tools"><label class="sr-only" for="account-search">搜索账号或负责人</label><input id="account-search" type="search" placeholder="搜索账号或负责人"><select id="account-state" aria-label="筛选账号状态"><option value="all">全部账号</option><option value="attention">需要关注</option><option value="paused">已暂停</option></select><select id="account-type" aria-label="筛选账号类型"><option value="">全部类型</option>${ACCOUNT_TYPES.map((type) => `<option value="${type}">${esc(ACCOUNT_TYPE[type])}</option>`).join('')}</select></div><div class="table-wrap"><table class="data"><thead><tr><th scope="col">账号名称</th><th scope="col">登录状态</th><th scope="col" class="account-owner">负责人</th><th scope="col">当前客户</th></tr></thead><tbody>${rows.join('')}</tbody></table></div><div class="empty" id="account-empty" hidden>没有符合条件的账号。<button class="btn btn-ghost" data-action="account-reset">清除筛选</button></div><p class="account-register-footer" id="account-results" role="status">共 ${sessions.length} 个账号</p></div><aside class="account-inspector" aria-label="账号详情"><div class="inspector-toolbar"><span>账号详情</span><button class="btn btn-ghost btn-sm" type="button" data-action="account-close">关闭详情</button></div>${cards}</aside></div>` : ''}
${removedNote}`;
  return renderPage(env, rc, { title: '账号', active: 'accounts', dealer, dealers, h1: '账号',
    help: [
      '门店自己的小红书号都放在这里：登录、看状态、定人设，以及让系统学它自己的写法。',
      '每个号的登录各自独立，系统不会把内容发到别的号上。二维码只在弹窗里显示，用这个号本人的手机扫。',
      '客户属于门店，不属于某个号：移走一个号，它手上的客户会回到公共客户池重新分配。',
    ],
    subtitle: `${dealer.name} · 共 ${sessions.length} 个号`,
    body,
    extraBanners: extra });
}
