import { it } from 'node:test';
import assert from 'node:assert/strict';
import { setupContent, insertPost } from './helpers.ts';
import { composeVisuals, visualPlan } from '../../../src/skills/content/post-generation/visuals.ts';
function setup() {
  const s=setupContent(); const group=s.ctx.db.table('dealers').require(s.dealerId).group_id;
  for(const angle of ['front_three_quarter','rear_three_quarter','side','cockpit','rear_seats']) s.ctx.db.run('INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',angle,group,'BMW','i3',2026,angle,'official','https://example.org/'+angle,'https://example.org/','/refs/'+angle+'.jpg',s.ctx.clock.iso());
  const post=insertPost(s.ctx,{dealer_id:s.dealerId,account_id:s.acc('xhs-hz-official'),pillar:'model_review',model:'i3',title:'2026 i3 座舱',status:'DRAFTED',body:'看看座舱。'});
  return {...s,post};
}
it('matches exact model/year and prioritizes cabin views without changing posts',async()=>{
  const s=setup();const plan=visualPlan(s.ctx,s.post);
  assert.equal(plan.mode,'official');assert.equal(plan.assets[0]?.angle,'cockpit');
  assert.equal(visualPlan(s.ctx,{...s.post,title:'2026 i3 后排'}).assets[0]?.angle,'rear_seats');
  assert.throws(()=>visualPlan(s.ctx,{...s.post,title:'2025 i3 座舱'}),/年款/);
  assert.equal(visualPlan(s.ctx,{...s.post,model:'i30',title:'i30'}).mode,'cards');
  let copied:string[]=[];
  s.ctx.contentImages={render:async()=>{throw new Error('No text cards');},attach:async files=>{copied=files;return files.map((_,i)=>'/post-media/'+i+'.jpg');}};
  const items=await composeVisuals(s.ctx,s.post);assert.equal(items?.[0]?.kind,'official');assert.ok(copied[0]?.includes('cockpit'));
  assert.deepEqual(s.ctx.db.table('posts').require(s.post.id).images,[]);s.ctx.db.close();
});
it('scene composition uses actual reference paths and fails honestly when image provider is absent',async()=>{
 const s=setup();s.ctx.contentImages={render:async()=>[],attach:async f=>f};
 const p={...s.post,title:'2026 i3 海边出游'};
 await assert.rejects(composeVisuals(s.ctx,p),/生图服务尚未连接/);
 assert.equal(s.ctx.db.get<{state:string}>('SELECT state FROM post_visual_jobs WHERE post_id=?',p.id)?.state,'failed');
 s.ctx.sceneImages={generate:async(prompt,refs)=>{assert.ok(prompt.includes('2026'));assert.equal(refs.length,2);assert.ok(refs.every(r=>r.startsWith('/refs/')));return {path:'/post-media/scene.png',model:'test'};}};
 const result=await composeVisuals(s.ctx,p);assert.equal(result?.[0]?.kind,'ai_scene');assert.ok(result?.slice(1).every(i=>i.kind==='official'));s.ctx.db.close();
});
it('does not select references from another brand',()=>{const s=setup();s.ctx.db.run("UPDATE vehicle_reference_assets SET brand='Other'");assert.equal(visualPlan(s.ctx,s.post).mode,'cards');s.ctx.db.close();});
it('keeps similar model names separate and accepts a short MONA model code',()=>{
 const s=setup(),group=s.ctx.db.table('dealers').require(s.dealerId).group_id;
 for(const [id,model] of [['p7','P7'],['p7-plus','P7+'],['p7i','P7i'],['m03','MONA M03'],['g9','G9'],['g9l','G9L']])s.ctx.db.run('INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,group,'BMW',model,2026,'front_three_quarter','official','https://example.org/'+id,'https://example.org/','/refs/'+id+'.jpg',s.ctx.clock.iso());
 for(const [name,expected] of [['P7+','p7-plus'],['P7','p7'],['P7i','p7i'],['M03','m03'],['MONA M03','m03'],['G9L','g9l'],['G9','g9']]){
  const p={...s.post,model:name,title:'2026 '+name+' 外观'};
  assert.deepEqual(visualPlan(s.ctx,p).assets.map(a=>a.id),[expected]);
 }
 assert.equal(visualPlan(s.ctx,{...s.post,model:'',title:'P7 与 P7+ 对比'}).mode,'cards');
 s.ctx.db.close();
});
