import { webcrypto } from 'node:crypto';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { ACCOUNT_ONBOARDING_JS } from '../../../src/server/account-onboarding-js.ts';

function harness() {
  class Element {
    children: Element[]=[]; textContent=''; hidden=false; disabled=false; value=''; type='';
    dataset: Record<string,string>={}; onclick: any; onsubmit: any; oncancel: any;
    tag:string;
    constructor(tag:string) {this.tag=tag;}
    append(...nodes:Element[]){this.children.push(...nodes);}
    replaceChildren(...nodes:Element[]){this.children=nodes;}
    setAttribute(){} removeAttribute(){} showModal(){} close(){} remove(){} focus(){}
    closest(){return this;}
  }
  const body=new Element('body');let click:any;
  const timers=new Map<number,{fn:()=>void,ms:number}>();let seq=0;
  const calls: {url:string; method:string; resolve:(v:any)=>void; body:any}[]=[];
  const location={href:''};
  const context={crypto:webcrypto,location,AbortController,encodeURIComponent,
    setTimeout:(fn:()=>void,ms:number)=>{timers.set(++seq,{fn,ms});return seq;},clearTimeout:(id:number)=>timers.delete(id),
    document:{body,createElement:(tag:string)=>new Element(tag),addEventListener:(_name:string,fn:any)=>{click=fn;}},
    fetch:(url:string,opts:any)=>new Promise((resolve,reject)=>{calls.push({url,method:opts.method,resolve,body:opts.body?JSON.parse(opts.body):undefined});opts.signal.addEventListener('abort',()=>reject(new Error('aborted')));}),
  };
  runInNewContext(ACCOUNT_ONBOARDING_JS,context);
  const opener=new Element('button');opener.dataset={accountOnboard:'dealer',dealerName:'门店'};
  const all=(e=body):Element[]=>[e,...e.children.flatMap(c=>all(c))];
  const respond=(i:number,data:unknown,status=200)=>calls[i].resolve({ok:status===200,status,json:async()=>data});
  const flush=async()=>{for(let i=0;i<20;i++)await Promise.resolve();};
  return {start:()=>click({target:opener}),calls,location,all,respond,flush,timers,async open(data:any={id:'bind',state:'verified',profile:{nickname:'真实账号',red_id:'123'}}){const p=click({target:opener});respond(0,data);await p;},
    fire(ms:number){const entry=[...timers].find(([,t])=>t.ms===ms);assert.ok(entry);timers.delete(entry[0]);entry[1].fn();}};
}

it('recovers a completed binding when the POST response times out, without submitting twice',async()=>{
  const h=harness();await h.open();const form=h.all().find(e=>e.tag==='form')!;
  const pending=form.onsubmit({preventDefault(){}});await form.onsubmit({preventDefault(){}});
  assert.equal(h.calls.length,2);
  h.fire(8000);assert.ok(h.all().some(e=>e.textContent.includes('响应较慢')));
  h.fire(45000);await h.flush();assert.equal(h.calls[2].method,'GET');
  h.respond(2,{state:'completed',account_id:'account'});await pending;
  assert.ok(h.all().some(e=>e.textContent==='账号绑定成功'));
  assert.equal((h.all().find(e=>e.textContent==='查看已绑定账号') as any).href,'/accounts?dealer=dealer#account-account');
  assert.equal(h.calls.filter(c=>c.url.endsWith('/confirm')).length,1);
});

it('keeps owner input and offers result recovery after both requests time out',async()=>{
  const h=harness();await h.open();const form=h.all().find(e=>e.tag==='form')!;
  h.all().find(e=>e.tag==='input')!.value='负责人';
  const pending=form.onsubmit({preventDefault(){}});h.fire(45000);await h.flush();h.fire(10000);await h.flush();
  for(const delay of [2000,4000,6000]){h.fire(delay);await h.flush();h.fire(10000);await h.flush();}
  await pending;
  assert.equal(h.location.href,'');assert.equal(h.all().find(e=>e.tag==='input')!.value,'负责人');
  const check=h.all().find(e=>e.textContent==='继续检查')!;assert.equal(check.hidden,false);
  assert.equal(h.all().find(e=>e.type==='submit')!.disabled,true);
  const query=check.onclick();h.respond(6,{state:'completed',account_id:'account'});await query;
  assert.ok(h.all().some(e=>e.textContent==='账号绑定成功'));
  assert.equal((h.all().find(e=>e.textContent==='查看已绑定账号') as any).href,'/accounts?dealer=dealer#account-account');
});

it('does not cancel or navigate when the modal closes during confirmation',async()=>{
  const h=harness();await h.open();const pending=h.all().find(e=>e.tag==='form')!.onsubmit({preventDefault(){}});
  h.all().find(e=>e.textContent==='关闭')!.onclick();
  h.respond(1,{account_id:'account',dealer_id:'dealer'});await pending;
  assert.equal(h.calls.some(c=>c.method==='DELETE'),false);assert.equal(h.location.href,'');
});

for(const [phase,message] of [['waiting_confirmation','扫码已识别'],['saving_session','登录已确认'],['checking_session','正在确认登录结果'],['verifying','2/2 · 读取资料']]) {
  it('shows observable phase '+phase+' and hides stale QR',async()=>{
    const h=harness();await h.open({id:'bind',state:'scanning',phase});
    assert.ok(h.all().some(e=>e.textContent.includes(message)));
    assert.equal(h.all().find(e=>e.tag==='img')!.hidden,true);
    assert.equal(h.all().filter(e=>e.tag==='li').length,0);
    assert.equal(h.all().filter(e=>e.tag==='progress').length,1);
    if(phase!=='verifying')assert.ok(h.all().some(e=>e.textContent.startsWith('1/2 · 登录')));
  });
}

it('recovers transient polling failures without asking the user to rescan',async()=>{
  const h=harness();await h.open({id:'bind',state:'scanning',phase:'scan'});
  h.fire(1800);h.respond(1,{error:{message:'offline'}},503);await h.flush();
  assert.ok(h.all().some(e=>e.textContent.includes('正在恢复连接')));
  h.fire(2000);h.respond(2,{state:'verified',profile:{nickname:'恢复账号'}});await h.flush();
  assert.ok(h.all().some(e=>e.textContent==='恢复账号'));
  assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
});
it('continues a site redirect in the original attempt without issuing another POST',async()=>{
  const h=harness();await h.open({state:'scanning',phase:'scan',site:'mainland'});h.fire(1800);
  h.respond(1,{state:'scanning',phase:'continuing_session',site:'rednote'});await h.flush();
  assert.ok(h.all().some(e=>e.textContent.includes('正在接续扫码后的登录会话')));
  assert.equal(h.all().find(e=>e.tag==='img')!.hidden,true);
  h.fire(1800);h.respond(2,{state:'verified',site:'rednote',profile:{nickname:'原会话身份'}});await h.flush();
  assert.ok(h.all().some(e=>e.textContent==='原会话身份'));
  assert.ok(h.all().some(e=>e.textContent==='添加 Rednote 账号'));
  assert.equal(h.calls.filter(c=>c.method==='POST').length,1);
});
it('does not fight the newer window after its own attempt was replaced',async()=>{
  const h=harness();await h.open({id:'bind',state:'scanning'});h.fire(1800);
  h.respond(1,{error:{code:'onboarding_replaced'}},409);await h.flush();
  assert.ok(h.all().some(e=>e.textContent==='已在新窗口继续登录'));
  assert.equal(h.calls.length,2);assert.equal([...h.timers.values()].some(t=>t.ms===1800),false);
});
it('renews an expired QR automatically',async()=>{
  const h=harness();await h.open({id:'bind',state:'scanning'});h.fire(1800);
  h.respond(1,{error:{code:'login_expired'}},409);await h.flush();
  assert.equal(h.calls[2].method,'POST');assert.notEqual(h.calls[0].body.request_id,h.calls[2].body.request_id);
});
it('shows the existing account directly for duplicate identity',async()=>{
  const h=harness();await h.open({id:'bind',state:'scanning'});h.fire(1800);
  h.respond(1,{error:{code:'account_already_bound',details:{account_id:'old',dealer_id:'dealer'}}},409);await h.flush();
  assert.ok(h.all().some(e=>e.textContent==='查看已有账号'));assert.equal(h.calls.length,2);
});

it('retries a lost creation response with exactly the same request ID',async()=>{
  const h=harness();const opening=h.start();h.fire(90000);await h.flush();h.fire(2000);await h.flush();
  assert.equal(h.calls[0].body.request_id,h.calls[1].body.request_id);
  h.respond(1,{state:'scanning',phase:'scan'});await opening;
});
it('ends automatic recovery after a bounded number of failures',async()=>{
  const h=harness();await h.open({state:'scanning'});h.fire(1800);
  for(let i=1;i<=5;i++){h.respond(i,{error:{message:'offline'}},503);await h.flush();if(i<5){h.fire(Math.min(8000,1000*2**i));await h.flush();}}
  assert.ok(h.all().some(e=>e.textContent==='暂时无法完成连接'));assert.equal(h.calls.length,6);
});

it('ignores a stale identity response after the user replaces the QR',async()=>{
  const h=harness();await h.open({state:'scanning'});h.fire(1800);
  h.all().find(e=>e.textContent==='更换二维码')!.onclick();await h.flush();
  h.respond(1,{state:'verified',profile:{nickname:'错误旧身份'}});await h.flush();
  assert.equal(h.all().some(e=>e.textContent==='错误旧身份'),false);
  h.respond(2,{state:'scanning'});await h.flush();
  assert.equal(h.calls.filter(c=>c.method==='POST').length,2);
});
it('does not reset the identity retry budget on no-progress verifying responses',async()=>{
  const h=harness();await h.open({state:'scanning',phase:'verifying'});
  let call=1;
  for(let n=1;n<=5;n++){
    h.fire(1800);h.respond(call++,{error:{code:'identity_unverified'}},409);await h.flush();
    if(n<5){h.fire(Math.min(8000,1000*2**n));h.respond(call++,{state:'scanning',phase:'verifying'});await h.flush();}
  }
  assert.ok(h.all().some(e=>e.textContent==='暂时无法完成连接'));
});

it('shows binding success before notes complete and updates note progress separately',async()=>{
 const h=harness();await h.open();const pending=h.all().find(e=>e.tag==='form')!.onsubmit({preventDefault(){}});
 h.respond(1,{account_id:'account',dealer_id:'dealer'});await pending;
 assert.ok(h.all().some(e=>e.textContent==='账号绑定成功'));assert.ok(h.calls[2].url.endsWith('/profile-sync'));
 h.respond(2,{state:'running',message:'账号已绑定，正在后台读取笔记'});await h.flush();
 assert.ok(h.all().some(e=>e.textContent==='账号已绑定，正在后台读取笔记'));
 h.fire(3000);h.respond(3,{state:'succeeded',message:'笔记已同步 · 7 篇'});await h.flush();
 assert.ok(h.all().some(e=>e.textContent==='笔记已同步 · 7 篇'));
 assert.equal(h.calls.filter(c=>c.url.endsWith('/confirm')).length,1);
});
