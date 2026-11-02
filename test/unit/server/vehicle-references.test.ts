import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupContent, insertPost } from '../content/helpers.ts';
import { Router, type RequestContext } from '../../../src/server/http.ts';
import type { ServerRuntime } from '../../../src/server/runtime.ts';
import { registerVehicleReferenceRoutes, referenceImageType } from '../../../src/server/api/vehicle-references.ts';
import { referenceLibrary, referenceVersion } from '../../../src/server/vehicle-reference-library.ts';
import { VEHICLE_REFERENCE_JS } from '../../../src/server/vehicle-reference-js.ts';
import { visualPlan, type ReferenceAsset } from '../../../src/skills/content/post-generation/visuals.ts';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1sAAAAASUVORK5CYII=','base64');
it('rejects non-raster, incomplete and oversized uploads and parses library script',()=>{
 assert.equal(referenceImageType(png),'png');
 for(const invalid of [Buffer.from('<svg/>'),png.subarray(0,30),Buffer.alloc(2*1024*1024+1)])assert.throws(()=>referenceImageType(invalid));
 new Function(VEHICLE_REFERENCE_JS);
});
it('uploads scoped references, replaces optimistically, preserves historical images and selects new material',async()=>{
 const s=setupContent();const dir=await mkdtemp(join(tmpdir(),'reference-test-'));
 try {
  const router=new Router();registerVehicleReferenceRoutes(router,{ctx:s.ctx,config:{data_dir:dir}} as unknown as ServerRuntime);
  const call=async(method:string,path:string,params:Record<string,string>,bytes=png)=>{const match=router.match(method,path);assert.equal(match.kind,'found');if(match.kind!=='found')throw new Error('route missing');assert.notEqual(match.route.opts.public,true);return match.route.handler({params:match.params,query:new URLSearchParams(params),actor:'test',rawBody:async()=>bytes} as RequestContext);};
  const fields={dealer:s.dealerId,brand:'BMW',model:'i3',year:'2026',angle:'cockpit'};
  await assert.rejects(call('POST','/api/vehicle-references',{...fields,year:'wrong'}));
  await assert.rejects(call('POST','/api/vehicle-references',{...fields,brand:'Wrong brand'}));
  await assert.rejects(call('POST','/api/vehicle-references',{...fields,angle:'unknown'}));
  const result=await call('POST','/api/vehicle-references',fields);const id=(result.json as {id:string}).id;
  const original=s.ctx.db.get<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE id=?',id)!;
  assert.deepEqual(await readFile(original.local_path),png);
  const preview=await call('GET','/api/vehicle-references/'+id+'/image',{dealer:s.dealerId});assert.deepEqual(preview.body,png);
  const post=insertPost(s.ctx,{dealer_id:s.dealerId,account_id:s.acc('xhs-hz-official'),pillar:'model_review',model:'i3',title:'2026 i3 座舱'});
  s.ctx.db.table('posts').update(post.id,{images:['/preserved/draft.png']});
  const before=s.ctx.db.table('posts').require(post.id);
  await call('POST','/api/vehicle-references/'+id+'/replace',{dealer:s.dealerId,version:referenceVersion(original)});
  const replaced=s.ctx.db.get<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE id=?',id)!;
  assert.notEqual(replaced.local_path,original.local_path);assert.equal(replaced.angle,'cockpit');assert.equal(replaced.model_year,2026);
  assert.equal(visualPlan(s.ctx,post).assets[0]?.local_path,replaced.local_path);
  assert.deepEqual(s.ctx.db.table('posts').require(post.id),before);
  assert.deepEqual(await readFile(original.local_path),png,'original file retained');
  await assert.rejects(call('POST','/api/vehicle-references/'+id+'/replace',{dealer:s.dealerId,version:referenceVersion(original)}),/素材已更新/);
  const dealer=s.ctx.db.table('dealers').require(s.dealerId), group=s.ctx.db.table('dealer_groups').require(dealer.group_id);
  s.ctx.db.table('dealer_groups').insert({...group,id:'other-group'});s.ctx.db.table('dealers').insert({...dealer,id:'other-dealer',group_id:'other-group'});
  await assert.rejects(call('GET','/api/vehicle-references/'+id+'/image',{dealer:'other-dealer'}));
  const html=referenceLibrary(s.ctx,dealer);assert.match(html,/i3/);assert.match(html,/2026 款/);assert.match(html,/座舱/);assert.match(html,/用户上传/);assert.doesNotMatch(html,new RegExp(dir));
 }finally{s.ctx.db.close();await rm(dir,{recursive:true,force:true});}
});
it('shows one cover per model, defers other images, and keeps years separate inside the disclosure',()=>{
 const s=setupContent(),dealer=s.ctx.db.table('dealers').require(s.dealerId);
 for(const [id,model,year,angle] of [['a','i3',2026,'front_three_quarter'],['b','i3',2026,'cockpit'],['c','i3',2025,'side'],['d','X3',2026,'front']])s.ctx.db.run('INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,dealer.group_id,'BMW',model,year,angle,'official','https://example.org/'+id,'https://example.org/','/refs/'+id+'.jpg',s.ctx.clock.iso());
 const html=referenceLibrary(s.ctx,dealer);
 assert.equal((html.match(/<details class="reference-model"/g)||[]).length,2);
 assert.equal((html.match(/<img class="reference-model-cover"/g)||[]).length,2);
 assert.equal((html.match(/<img data-reference-src=/g)||[]).length,4);
 assert.doesNotMatch(html,/<details class="reference-model"[^>]*\bopen\b/);
 assert.match(html,/data-reference-year-group="2025"/);assert.match(html,/data-reference-year-group="2026"/);
 assert.match(html,/2 款车有图片 · 共 4 张/);assert.match(html,/model=i3(?:&amp;|&)year=2026/);
 s.ctx.db.close();
});
