import type { AppContext } from '../app/context.ts';

interface SyncRow { account_id: string; platform_user_id: string; endpoint: string; state: 'queued'|'running'|'succeeded'|'failed'; attempts: number; detail: string; updated_at: string }
export function queueAccountNotes(ctx: AppContext, accountId: string): void {
  const account=ctx.db.table('xhs_accounts').require(accountId);
  if(!account.platform_user_id||!account.mcp_endpoint_url)return;
  ctx.db.run("INSERT OR IGNORE INTO account_profile_sync(account_id,platform_user_id,endpoint,state,updated_at) VALUES(?,?,?,'queued',?)",accountId,account.platform_user_id,account.mcp_endpoint_url,ctx.clock.iso());
}
export function accountNotesStatus(ctx: AppContext, accountId: string) {
  const account=ctx.db.table('xhs_accounts').require(accountId);
  const row=ctx.db.get<SyncRow>('SELECT * FROM account_profile_sync WHERE account_id=?',accountId);
  const state=row?.state??'succeeded';
  return {state,count:account.platform_profile?.notes.length??0,message:state==='queued'?(row?.attempts?`账号已绑定，笔记同步将自动重试（${row.attempts+1}/3）`:'账号已绑定，笔记等待后台同步'):state==='running'?'账号已绑定，正在后台读取笔记':state==='failed'?'笔记暂未同步，账号绑定不受影响':`笔记已同步 · ${account.platform_profile?.notes.length??0} 篇`};
}
const running=new WeakMap<AppContext,Promise<void>>();
/** One readonly job at a time; background failures never undo the binding. */
export function syncNextAccountNotes(ctx: AppContext): Promise<void> {
  const prior=running.get(ctx);if(prior)return prior;
  const run=(async()=>{
    const row=ctx.db.get<SyncRow>("SELECT * FROM account_profile_sync WHERE state='queued' AND (attempts=0 OR updated_at<=?) ORDER BY updated_at LIMIT 1",new Date(ctx.clock.now().getTime()-10000).toISOString());
    if(!row)return;
    const claimed=ctx.db.run("UPDATE account_profile_sync SET state='running',attempts=attempts+1,updated_at=? WHERE account_id=? AND state='queued'",ctx.clock.iso(),row.account_id);if(!claimed.changes)return;
    try {
      const before=ctx.db.table('xhs_accounts').require(row.account_id);
      if(before.removed_at||before.platform_user_id!==row.platform_user_id||before.mcp_endpoint_url!==row.endpoint)throw new Error('account changed');
      const auth=ctx.xhs.auth;
      if(!auth)throw new Error('provider unavailable');
      const result=await (auth.profile?auth.profile(row.account_id):auth.status(row.account_id,{freshIdentity:true}));
      if(!result.ok||!result.data.logged_in||result.data.platform_user_id!==row.platform_user_id||!result.data.profile)throw new Error('profile identity not verified');
      ctx.db.tx(()=>{
        const current=ctx.db.table('xhs_accounts').require(row.account_id);
        if(current.removed_at||current.platform_user_id!==row.platform_user_id||current.mcp_endpoint_url!==row.endpoint)throw new Error('account changed during read');
        ctx.db.table('xhs_accounts').update(row.account_id,{platform_profile:result.data.profile,platform_profile_at:ctx.clock.iso()});
        ctx.db.run("UPDATE account_profile_sync SET state='succeeded',detail='',updated_at=? WHERE account_id=?",ctx.clock.iso(),row.account_id);
      });
    } catch {
      ctx.db.run("UPDATE account_profile_sync SET state=?,detail='笔记暂未同步，账号绑定不受影响',updated_at=? WHERE account_id=?",row.attempts+1<3?'queued':'failed',ctx.clock.iso(),row.account_id);
    }
  })().finally(()=>running.delete(ctx));running.set(ctx,run);return run;
}
/** Recover interrupted readonly jobs on server start; await reads before database shutdown. */
export function startAccountNotesSync(ctx: AppContext): ()=>Promise<void> {
  ctx.db.run("UPDATE account_profile_sync SET state=CASE WHEN attempts>=3 THEN 'failed' ELSE 'queued' END WHERE state='running'");
  const tick=()=>{void syncNextAccountNotes(ctx).catch(e=>ctx.log.warn('account_notes.sync_failed',{message:String(e)}));};
  const timer=setInterval(tick,2000);timer.unref();tick();
  return async()=>{clearInterval(timer);await running.get(ctx);};
}
