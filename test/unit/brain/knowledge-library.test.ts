import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTestContext } from '../../helpers/context.ts';
import { dealerIdByKey, loadDealerFixture } from '../../helpers/fixtures.ts';
import { saveKnowledgeDocument as save, publishKnowledgeDocument as publish, archiveKnowledgeDocument as archive, listKnowledgeDocuments as list, retrieveKnowledge as retrieve, getKnowledge, verifyClaims, type KnowledgeDocumentInput } from '../../../src/skills/operations/dealer-brain/index.ts';
function setup() { const ctx=createTestContext(); const s=loadDealerFixture(ctx); return {ctx,hz:dealerIdByKey(s,'hz-bmw'),sh:dealerIdByKey(s,'sh-bmw')}; }
const input: KnowledgeDocumentInput={scope:'brand',brand:'BMW',topic:'warranty',title:'电池质保',content:'电池质保按官方保修手册执行。',source:'官方手册',source_locator:'manual.md#battery'};
describe('versioned knowledge library',()=>{
  it('keeps drafts out of queries, publishes shared brand evidence and preserves source',()=>{const {ctx,hz,sh}=setup();const d=save(ctx,hz,input,'editor');assert.equal(retrieve(ctx,sh,{text:'电池质保'}).status,'missing');assert.ok(!getKnowledge(ctx,hz).some(x=>x.id===d.id));publish(ctx,hz,d.id,'reviewer');const r=retrieve(ctx,sh,{text:'电池质保'});assert.equal(r.status,'answered');assert.equal(r.documents[0].source_locator,input.source_locator);assert.equal(list(ctx,sh)[0].reviewed_by,'reviewer');assert.equal(verifyClaims(ctx,sh,r.text,r.facts).passed,true);});
  it('keeps store docs private and enforces official topic authority',()=>{const {ctx,hz,sh}=setup();const d=save(ctx,hz,{...input,scope:'store',topic:'store_policy'},'a');publish(ctx,hz,d.id,'a');assert.equal(list(ctx,sh).length,0);assert.throws(()=>publish(ctx,sh,d.id,'a'));const wrong=save(ctx,hz,{...input,scope:'store'},'a');assert.throws(()=>publish(ctx,hz,wrong.id,'a'));assert.throws(()=>save(ctx,hz,{...input,brand:'Tesla'},'a'));});
  it('isolates group and brand even for null-dealer rows',()=>{const {ctx,hz,sh}=setup();const d=save(ctx,hz,input,'a');publish(ctx,hz,d.id,'a');ctx.db.table('dealers').update(sh,{brands:['Tesla']});assert.equal(list(ctx,sh).length,0);assert.equal(getKnowledge(ctx,sh).some(r=>r.id===d.id),false);assert.equal(verifyClaims(ctx,sh,input.content,[{kind:'knowledge',id:d.id,claim:input.content}]).passed,false);ctx.db.table('dealer_groups').insert({id:'foreign',name:'foreign',created_at:ctx.clock.iso()});ctx.db.table('dealers').update(sh,{group_id:'foreign',brands:['BMW']});assert.equal(list(ctx,sh).length,0);});
  it('requires discriminators and rejects mismatched applicability',()=>{const {ctx,hz}=setup();const d=save(ctx,hz,{...input,model:'i3',model_year:2026,trim:'35L',region:'杭州'},'a');publish(ctx,hz,d.id,'a');assert.deepEqual(retrieve(ctx,hz,{text:'质保'}).missing,['model','model_year','trim','region']);assert.equal(retrieve(ctx,hz,{text:'质保',model:'i3',model_year:2025}).status,'missing');assert.equal(retrieve(ctx,hz,{text:'质保',model:'i3',model_year:2026,trim:'35L',region:'杭州'}).status,'answered');});
  it('retains revisions, checks edit version and invalidates superseded refs',()=>{const {ctx,hz}=setup();const d=save(ctx,hz,input,'a');publish(ctx,hz,d.id,'a');assert.throws(()=>save(ctx,hz,{...input,document_id:d.document_id},'a'));const next=save(ctx,hz,{...input,document_id:d.document_id,expected_version:1,content:'以新版官方手册为准。'},'a');publish(ctx,hz,next.id,'b');assert.equal(list(ctx,hz).length,2);assert.equal(list(ctx,hz).find(x=>x.id===d.id)?.status,'archived');assert.equal(verifyClaims(ctx,hz,d.content,[{kind:'knowledge',id:d.id,claim:d.content}]).passed,false);assert.throws(()=>publish(ctx,hz,d.id,'a'));archive(ctx,hz,next.id,'b');assert.equal(retrieve(ctx,hz,{text:'质保'}).status,'missing');});
  it('fails closed for expiry, conflicting sources, forged claims and document money',()=>{const {ctx,hz}=setup();const d=save(ctx,hz,input,'a');publish(ctx,hz,d.id,'a');assert.equal(verifyClaims(ctx,hz,'编造内容',[{kind:'knowledge',id:d.id,claim:'编造内容'}]).passed,false);const other=save(ctx,hz,{...input,content:'电池不适用此质保。'},'a');publish(ctx,hz,other.id,'a');assert.equal(retrieve(ctx,hz,{text:'电池质保'}).status,'conflict');assert.equal(verifyClaims(ctx,hz,d.content,[{kind:'knowledge',id:d.id,claim:d.content}]).passed,false);archive(ctx,hz,other.id,'a');const expired=save(ctx,hz,{...input,valid_until:'2025-01-01'},'a');publish(ctx,hz,expired.id,'a');assert.equal(getKnowledge(ctx,hz).some(x=>x.id===expired.id),false);const price=save(ctx,hz,{...input,topic:'finance_process',content:'优惠8000元'},'a');publish(ctx,hz,price.id,'a');assert.equal(verifyClaims(ctx,hz,price.content,[{kind:'knowledge',id:price.id,claim:price.content}]).passed,false);assert.equal(retrieve(ctx,hz,{text:'what is the and of'}).status,'missing');});
});

it('normalizes topic identity and checks all applicable evidence in a relevant topic', () => {
  const { ctx, hz } = setup();
  const a = save(ctx, hz, { ...input, topic: ' Warranty ', title: 'Battery coverage', content: 'Battery protection is included.' }, 'a');
  const b = save(ctx, hz, { ...input, topic: 'warranty', title: 'Exclusions', content: 'Protection is excluded.' }, 'a');
  publish(ctx, hz, a.id, 'a');
  publish(ctx, hz, b.id, 'a');
  assert.equal(a.topic, 'warranty');
  const result = retrieve(ctx, hz, { text: 'Battery' });
  assert.equal(result.status, 'conflict');
  assert.equal(result.documents.length, 2);
  assert.equal(verifyClaims(ctx, hz, a.content, [{ kind: 'knowledge', id: a.id, claim: a.content }]).passed, false);
});

it('routes English and Chinese live operational questions to structured facts', () => {
  const { ctx, hz } = setup();
  const d = save(ctx, hz, { ...input, topic: 'finance_process', title: 'Current price and stock', content: 'Current price is 300000 yuan. Cars are available today. 可以明天预约。' }, 'a');
  publish(ctx, hz, d.id, 'a');
  for (const text of ['What is the current price?', 'How much does it cost?', 'Is this car in stock?', 'Are cars available today?', 'Can I book an appointment tomorrow?', '现在价格多少？', '今天还有车吗？', '明天能预约吗？']) {
    const r = retrieve(ctx, hz, { text });
    assert.equal(r.status, 'missing', text);
    assert.deepEqual(r.missing, ['structured_facts'], text);
  }
});

it('returns a relevant verbatim passage rather than an entire multiparagraph document', () => {
  const { ctx, hz } = setup();
  const passage = 'Battery care: keep the charging connector clean.';
  const unrelated = 'Paint care: wash with clean water. '.repeat(30);
  const d = save(ctx, hz, { ...input, topic: 'care', content: unrelated + '\n\n' + passage + '\n\n' + 'Tyre care: inspect before travel.' }, 'a');
  publish(ctx, hz, d.id, 'a');
  const r = retrieve(ctx, hz, { text: 'charging connector' });
  assert.equal(r.status, 'answered');
  assert.equal(r.text, passage);
  assert.equal(r.facts[0].claim, passage);
  assert.equal(r.documents[0].source_locator, input.source_locator);
  assert.equal(verifyClaims(ctx, hz, r.text, r.facts).passed, true);
});

it('distinguishes appointment procedures from live appointment availability', () => {
  const { ctx, hz } = setup();
  const d = save(ctx, hz, { ...input, scope: 'store', topic: 'appointment_process', title: '预约流程 / appointment booking process', content: 'To book an appointment, contact the service desk. 预约流程：联系服务台提交意向，等待确认。' }, 'a');
  publish(ctx, hz, d.id, 'a');
  for (const text of ['How do I book an appointment?', 'What is the booking process?', 'How do I schedule a visit?', 'How do I schedule this visit?', '预约流程是什么？', '怎么预约？']) {
    assert.equal(retrieve(ctx, hz, { text, topic: 'appointment_process' }).status, 'answered', text);
  }
  for (const text of ['Are appointment slots available?', 'Can I book an appointment tomorrow?', 'Is there an appointment at 3pm?', 'Can I schedule this Friday?', 'Can I schedule next week?', 'Can I book a visit on 2026-09-13?', 'Can I schedule November 3?', '明天能预约吗？', '现在还有预约名额吗？', '周五可以预约吗？']) {
    const result = retrieve(ctx, hz, { text, topic: 'appointment_process' });
    assert.equal(result.status, 'missing', text);
    assert.deepEqual(result.missing, ['structured_facts'], text);
  }
});

it('validates exported retrieval query text and topic at runtime', () => {
  const { ctx, hz } = setup();
  for (const query of [null, {}, { text: 42 }, { text: '' }, { text: '质保', topic: 1 }]) {
    assert.throws(() => retrieve(ctx, hz, query as never), (error: unknown) => error instanceof Error && error.name === 'ValidationError');
  }
});

for (const topic of ['store', 'store_policy', 'business_hours', 'service', 'delivery', 'appointment_process', '门店', '营业时间', '交付', '预约流程', '门店政策']) {
  it(`enforces store authority for ${topic}, including persisted normalized wrong-scope rows`, () => {
    const { ctx, hz, sh } = setup();
    const wrong = save(ctx, hz, { ...input, topic }, 'a');
    assert.throws(() => publish(ctx, hz, wrong.id, 'a'), /权威来源/);
    // Simulate a revision published before the topic normalization fix.
    ctx.db.table('dealer_knowledge').update(wrong.id, { data: { library: { ...wrong, topic: topic.replaceAll('_', ''), status: 'published', reviewed_by: 'a', reviewed_at: ctx.clock.iso() } } });
    for (const dealer of [hz, sh]) {
      assert.equal(retrieve(ctx, dealer, { text: input.content, topic }).status, 'missing');
      assert.equal(verifyClaims(ctx, dealer, wrong.content, [{ kind: 'knowledge', id: wrong.id, claim: wrong.content }]).passed, false);
    }
    const local = save(ctx, hz, { ...input, topic, scope: 'store' }, 'a');
    publish(ctx, hz, local.id, 'a');
    assert.equal(retrieve(ctx, hz, { text: input.content, topic }).status, 'answered');
    assert.equal(retrieve(ctx, sh, { text: input.content, topic }).status, 'missing');
  });
}
