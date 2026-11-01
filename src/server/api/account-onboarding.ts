import { accountNotesStatus } from '../../operator/account-profile-sync.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { json, requireDealer } from './common.ts';
import { beginAccountOnboarding, getAccountOnboarding, cancelAccountOnboarding, confirmAccountOnboarding } from '../../operator/account-onboarding.ts';
import { setAccountDuties } from '../../operator/account-duties.ts';
import { xhsImageSrc } from './media.ts';
import { ValidationError } from '../../core/errors.ts';

export function registerAccountOnboardingRoutes(router: Router, { ctx }: ServerRuntime): void {
  const view = (result: Awaited<ReturnType<typeof getAccountOnboarding>>) => {
    if ('profile' in result && result.profile) result.profile.avatar_url = xhsImageSrc(result.profile.avatar_url);
    return json(result);
  };
  router.post('/api/dealers/:id/account-onboarding', async rc => {
    const body = await rc.json<{ source_account_id?: string; site?: 'mainland' | 'rednote'; request_id?: string }>();
    if (body.source_account_id !== undefined && typeof body.source_account_id !== 'string') throw new ValidationError('source_account_id', '无效的源账号');
    if (body.request_id !== undefined && typeof body.request_id !== 'string') throw new ValidationError('request_id', '无效的登录请求');
    return view(await beginAccountOnboarding(ctx, requireDealer(ctx, rc.params.id), rc.actor, body.source_account_id, body.site, body.request_id));
  });
  router.get('/api/accounts/:id/profile-sync', async rc => { const result=accountNotesStatus(ctx,rc.params.id);const account=ctx.db.table('xhs_accounts').require(rc.params.id);return json({...result,notes:result.state==='succeeded'?(account.platform_profile?.notes??[]).slice(0,6).map(n=>({title:n.title,url:n.url,cover_url:xhsImageSrc(n.cover_url)})):[]}); });
  router.get('/api/account-onboarding/:id', async rc => view(await getAccountOnboarding(ctx, rc.params.id, rc.actor, true)));
  router.delete('/api/account-onboarding/:id', async rc => json(await cancelAccountOnboarding(ctx, rc.params.id, rc.actor)));
  router.post('/api/account-onboarding/:id/confirm', async rc => {
    const account = await confirmAccountOnboarding(ctx, rc.params.id, await rc.json(), rc.actor);
    return json({ account_id: account.id, dealer_id: account.dealer_id });
  });
  router.put('/api/accounts/:id/duties', async rc => {
    const body = await rc.json<{ duties: unknown }>();
    const account = setAccountDuties(ctx, rc.params.id, body.duties, rc.actor);
    return json({ account_id: account.id, duties: account.duties });
  });
}
