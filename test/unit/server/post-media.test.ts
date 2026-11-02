import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { Router, type RequestContext } from '../../../src/server/http.ts';
import { registerPostMedia, rasterType } from '../../../src/server/post-media.ts';
import type { ServerRuntime } from '../../../src/server/runtime.ts';
import { createTestContext } from '../../helpers/context.ts';
import { loadDealerFixture, dealerIdByKey, accountIdByPlatformId } from '../../helpers/fixtures.ts';
import { CONTENT_MEDIA_JS } from '../../../src/server/content-media-js.ts';

it('accepts raster signatures and rejects executable/SVG uploads', () => {
  assert.equal(rasterType(Buffer.from('<svg onload="alert(1)"></svg>')), null);
  assert.equal(rasterType(Buffer.from('not an image')), null);
  new Function(CONTENT_MEDIA_JS);
});
it('uploads only bounded raster images, uses private routes, and serves only attached files', async () => {
  const ctx = createTestContext(); const fixture = loadDealerFixture(ctx);
  const dir = await mkdtemp(join(tmpdir(), 'steer-media-'));
  try {
    const dealer = dealerIdByKey(fixture, 'hz-bmw'); const account = accountIdByPlatformId(fixture, 'xhs-hz-official');
    const now = ctx.clock.iso();
    ctx.db.table('posts').insert({id:'post_media',dealer_id:dealer,account_id:account,plan_id:null,slot_date:now.slice(0,10),pillar:'buying_guide',topic:'test',angle:'',model:null,title:'test',body:'body',tags:[],cover_text:'',fact_refs:[],status:'IN_REVIEW',review:null,approval_policy:'REVIEW_REQUIRED',platform_note_id:null,scheduled_for:null,published_at:null,metrics:{views:0,likes:0,collects:0,comments:0,shares:0},metrics_updated_at:null,engine:'rules',created_at:now,updated_at:now});
    const router = new Router(); registerPostMedia(router, {ctx,config:{data_dir:dir}} as unknown as ServerRuntime);
    const upload = router.match('POST','/api/posts/post_media/upload-image');
    assert.equal(upload.kind,'found'); if(upload.kind!=='found') return;
    assert.notEqual(upload.route.opts.public,true);
    const call = (bytes:Buffer) => upload.route.handler({params:upload.params,actor:'test',rawBody:async()=>bytes} as RequestContext);
    await assert.rejects(async()=>call(Buffer.from('<svg/>')));
    await assert.rejects(async()=>call(Buffer.alloc(2*1024*1024+1)));
    const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(24)]);
    await call(png);
    const saved = ctx.db.table('posts').require('post_media').images!;
    assert.equal(saved.length,1); assert.ok(saved[0]!.startsWith(dir));
    const preview = router.match('GET','/api/posts/post_media/image/'+basename(saved[0]!));
    assert.equal(preview.kind,'found'); if(preview.kind!=='found') return;
    assert.notEqual(preview.route.opts.public,true);
    assert.deepEqual((await preview.route.handler({params:preview.params} as RequestContext)).body,png);
    const cover = router.match('GET','/api/posts/post_media/cover');
    assert.equal(cover.kind,'found');
    if (cover.kind !== 'found') return;
    assert.notEqual(cover.route.opts.public,true);
    assert.deepEqual((await cover.route.handler({params:cover.params} as RequestContext)).body,png);
    assert.equal((await cover.route.handler({params:cover.params, query:new URLSearchParams({index:'999'})} as RequestContext)).status,404);
    assert.equal((await cover.route.handler({params:cover.params, query:new URLSearchParams({index:'../0'})} as RequestContext)).status,404);
    ctx.db.table('posts').update('post_media',{images:[]});
    assert.equal((await cover.route.handler({params:cover.params} as RequestContext)).status,404);
    assert.equal((await preview.route.handler({params:preview.params} as RequestContext)).status,404);
    ctx.db.table('posts').update('post_media',{status:'PUBLISHED'});
    await assert.rejects(async()=>call(png));
  } finally { ctx.db.close(); await rm(dir,{recursive:true,force:true}); }
});

it('HTTP upload and preview require authentication and upload rejects missing CSRF header', async () => {
  const { createRuntime } = await import('../../../src/app/bootstrap.ts');
  const { loadConfig } = await import('../../../src/app/config.ts');
  const { startServer } = await import('../../../src/server/app.ts');
  const dir = await mkdtemp(join(tmpdir(), 'steer-media-http-'));
  const runtime = await createRuntime(loadConfig({APP_ENV:'test',DATABASE_PATH:':memory:',DATA_DIR:dir,CONSOLE_PASSWORD:'test-password',SESSION_SECRET:'test-media-secret-with-more-than-32-characters',SCHEDULER_ENABLED:'false',LOG_LEVEL:'silent'}));
  const server = await startServer(runtime,{host:'127.0.0.1',port:0});
  try {
    const path = '/api/posts/missing/upload-image';
    assert.equal((await fetch(server.url+path,{method:'POST',headers:{'x-console-request':'1'},body:'x'})).status,401);
    assert.equal((await fetch(server.url+'/api/posts/missing/image/00000000-0000-0000-0000-000000000000.png')).status,401);
    const login = await fetch(server.url+'/login',{method:'POST',redirect:'manual',headers:{'content-type':'application/x-www-form-urlencoded','x-console-request':'1'},body:new URLSearchParams({name:'测试',password:'test-password',next:'/'}).toString()});
    const cookie=login.headers.get('set-cookie')!.split(';')[0]!;
    assert.equal((await fetch(server.url+path,{method:'POST',headers:{cookie},body:'x'})).status,403);
  } finally { await server.close(); await runtime.close(); await rm(dir,{recursive:true,force:true}); }
});
