import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { RequestContext } from '../../../src/server/http.ts';
import type { PageEnv } from '../../../src/server/pages/shell.ts';
import { leadsPage, leadDetailPage } from '../../../src/server/pages/leads.ts';
import { createTestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture, seedLead } from '../../helpers/fixtures.ts';

it('lead detail links retain list filters and never accept an external return destination', () => {
  const ctx = createTestContext();
  const dealer = dealerIdByKey(loadDealerFixture(ctx), 'hz-bmw');
  const lead = seedLead(ctx, { dealer_id: dealer, platform_user_id: 'navigation-user' });
  const env = { runtime: { ctx, config: { warnings: [] } }, options: { auth_enabled: true } } as unknown as PageEnv;
  const request = (query: Record<string, string>) => ({ query: new URLSearchParams(query), params: { id: lead.id }, req: { headers: {} }, operator: 'test' }) as unknown as RequestContext;
  const list = String(leadsPage(env, request({ dealer, stage: lead.stage })).html);
  assert.match(list, /return=%2Fleads/);
  assert.match(list, /aria-label="查看/);
  const detail = String(leadDetailPage(env, request({ dealer, return: 'https://untrusted.example/' })).html);
  assert.doesNotMatch(detail, /untrusted.example/);
  assert.match(detail, /返回线索列表/);
  assert.ok(detail.indexOf('id="outreach"') < detail.indexOf('查看客户原话与出处'));
  assert.doesNotMatch(detail, /这条私信可以直接从这里发出去/);
});
