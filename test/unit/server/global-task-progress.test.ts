import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture } from '../../helpers/fixtures.ts';
import { createWorker } from '../../../src/operator/workers.ts';
import { globalTaskProgress } from '../../../src/server/global-task-progress.ts';

it('projects only the selected dealer, retains active work and recent terminal results, and exposes task-specific links', () => {
  const ctx = createTestContext();
  try {
    loadDealerFixture(ctx);
    const accounts = ctx.db.table('xhs_accounts').findMany();
    const account = accounts[0]!;
    const worker = createWorker(ctx, account.dealer_id, { name: '研究助手', duties: ['discovery'], account_ids: [account.id], status: 'paused' }, 'test');
    const add = (id: string, status: string, updated = ctx.clock.iso(), error: string | null = null) => ctx.db.run('INSERT INTO worker_tasks(id,worker_id,action,account_id,request_key,status,output,error,actor,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,worker.id,'research',account.id,id,status,JSON.stringify({result:{source_counts:{posts:12,comments:36,provider_searches:3}}}),error,'test',updated,updated);
    add('running','RUNNING','2026-09-10T02:00:00.000Z');
    add('queued','QUEUED');
    add('success','SUCCEEDED');
    add('old','SUCCEEDED','2026-09-10T02:00:00.000Z');
    add('failed','FAILED',ctx.clock.iso(),'ECONNREFUSED http://127.0.0.1:18060/mcp');
    add('login','FAILED',ctx.clock.iso(),'账号登录已过期，请重新扫码登录。');
    add('recovering','FAILED',ctx.clock.iso(),'服务恢复中，系统将自动续跑');
    const tasks = globalTaskProgress(ctx, account.dealer_id);
    assert.equal(tasks.length,6);
    assert.equal(tasks[0]!.id,'running');
    assert.ok(!tasks.some(t=>t.id==='old'));
    assert.equal(tasks.find(t=>t.id==='success')!.result_lines[0],'依据 12 篇笔记、36 条评论；执行 3 次搜索。');
    assert.ok(tasks.every(t=>t.detail_href.endsWith('#task-'+t.id)));
    assert.ok(tasks.every(t=>t.detail_href.includes('view=history')));
    assert.equal(tasks.find(t=>t.id==='recovering')!.recovering,true);
    assert.equal(tasks.find(t=>t.id==='login')!.result_label,'重新连接账号');
    assert.ok(tasks.find(t=>t.id==='login')!.result_href.endsWith('#account-'+account.id));
    assert.doesNotMatch(JSON.stringify(tasks), /127\.0\.0\.1|18060|ECONNREFUSED|request_key|instructions|"output"/);
    assert.deepEqual(globalTaskProgress(ctx,'another-dealer'),[]);
    ctx.clock.advance({days:2});
    assert.deepEqual(globalTaskProgress(ctx,account.dealer_id).map(t=>t.id),['running','queued']);
  } finally { ctx.db.close(); }
});
