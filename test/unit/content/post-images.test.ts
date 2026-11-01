import { it } from 'node:test';
import assert from 'node:assert/strict';
import { setupContent, insertPost } from './helpers.ts';
import { generatePost } from '../../../src/skills/content/post-generation/index.ts';
import { generatePostImages } from '../../../src/skills/content/post-generation/images.ts';
import { cardDocuments } from '../../../src/providers/content-images/index.ts';
it('cards escape untrusted copy and contain every body character without external resources',()=>{
  const body='正文 <script>danger</script> '.repeat(30);
  const cards=cardDocuments({title:'选车 <test>',body,author:'门店'});
  assert.ok(cards.length>2);
  assert.ok(cards.every(c=>c.includes("default-src 'none'")));
  assert.ok(!cards.join('').includes('<script>'));
  assert.ok(cards[0].includes('&lt;test&gt;'));
});
it('generated copy is accompanied by actual renderer results and keeps existing uploads',async()=>{
  const s=setupContent();
  let calls=0;
  s.ctx.contentImages={render:async input=>{calls++;assert.ok(input.body);return ['/data/post-media/card.png'];}};
  const p=insertPost(s.ctx,{dealer_id:s.dealerId,account_id:s.acc('xhs-hz-official'),pillar:'model_review',model:'i3'});
  const drafted=await generatePost(s.ctx,p.id);
  assert.deepEqual(drafted.images,['/data/post-media/card.png']);
  s.ctx.db.table('posts').update(p.id,{images:['/data/uploaded.jpg']});
  await generatePost(s.ctx,p.id);
  assert.equal(calls,1);
  assert.deepEqual(s.ctx.db.table('posts').require(p.id).images,['/data/uploaded.jpg']);
  s.ctx.db.close();
});
it('backfill shares concurrent rendering, preserves copy, and requires review again',async()=>{
  const s=setupContent();
  const p=insertPost(s.ctx,{dealer_id:s.dealerId,account_id:s.acc('xhs-hz-official'),pillar:'model_review',model:'i3'});
  const drafted=await generatePost(s.ctx,p.id);
  s.ctx.db.table('posts').update(p.id,{status:'IN_REVIEW'});
  let calls=0;s.ctx.contentImages={render:async()=>{calls++;return ['/data/post-media/card.png'];}};
  const [a,b]=await Promise.all([generatePostImages(s.ctx,p.id,'test'),generatePostImages(s.ctx,p.id,'test')]);
  assert.equal(calls,1);assert.equal(a.body,drafted.body);assert.equal(b.status,'DRAFTED');assert.equal(b.review,null);
  s.ctx.db.close();
});
