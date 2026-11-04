import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { RUN_PROGRESS_JS } from '../../../src/server/run-progress-js.ts';
import { CONSOLE_JS } from '../../../src/server/assets.ts';

function browser(withCancellation = false) {
  const timers = new Map<number,{fn:()=>Promise<void>;ms:number}>(); let serial=0, reads=0;
  const listeners: Record<string,(event?:unknown)=>void> = {};
  const scroll = {scrollTop:240,scrollLeft:12,parentElement:null};
  const text = {nodeType:3,nodeName:'#text',nodeValue:'old'};
  const summary = {nodeType:1,nodeName:'SUMMARY',tagName:'SUMMARY',attributes:[],childNodes:[],hasAttribute:()=>false,getAttribute:()=>null,setAttribute(){},removeAttribute(){}};
  const disclosure = {nodeType:1,nodeName:'DETAILS',tagName:'DETAILS',attributes:[{name:'open',value:''}],childNodes:[summary,text],hasAttribute:()=>false,getAttribute:()=>null,setAttribute(){},removeAttribute:()=>assert.fail('must preserve open'),matches:()=>false,open:true};
  const region = {nodeType:1,nodeName:'SECTION',tagName:'SECTION',attributes:[],childNodes:[disclosure],dataset:{runRegion:'steps'},className:'steps',hasAttribute:()=>false,getAttribute:()=>null,setAttribute(){},removeAttribute(){},querySelectorAll:()=>[],get innerHTML(){return text.nodeValue;}};
  const replacement = {nodeType:1,nodeName:'SECTION',tagName:'SECTION',attributes:[],childNodes:[{...disclosure,attributes:[],childNodes:[summary,{...text,nodeValue:'new'}]}],hasAttribute:()=>false};
  const status = {textContent:''};
  const feedback = {textContent:''};
  const savedFeedback = {textContent:''};
  let nextHasCancel = withCancellation;
  const group = {
    nodeType:1,nodeName:'DIV',dataset:{runCancel:'/api/workflow-runs/test-run/cancel'},
    remove(){region.childNodes.pop();savedGroup=false;},
    contains:(node:unknown)=>[open,keep,submit].includes(node as typeof open),
    querySelector:(selector:string)=>{
      if(selector==='[data-run-cancel-open]') return open;
      return selector.endsWith(':not([hidden])') && panel.hidden ? null : panel;
    },
  };
  function control(action:string) {
    return {
      disabled:false, expanded:'false',
      focus(){document.activeElement=this;},
      setAttribute(_key:string,value:string){this.expanded=value;},
      closest:(selector:string)=>selector==='[data-run-cancel]'?group:selector==='[data-run-cancel-confirm]'?panel:null,
      matches:(selector:string)=>selector.split(',').includes('[data-run-cancel-'+action+']'),
    };
  }
  const open=control('open'), keep=control('keep'), submit=control('submit'), heading=control('heading');
  const panel={hidden:true,querySelector:()=>keep,closest:()=>group};
  const posts:RequestInit[]=[];
  const handlers:Record<string,(event:{target:{closest:(selector:string)=>unknown};key?:string;preventDefault?:()=>void})=>Promise<void>|void>={};
  let finishPost:(response:{status:number;ok:boolean;json:()=>Promise<unknown>})=>void;
  let savedGroup=withCancellation;
  if(withCancellation) (region.childNodes as unknown[]).push(group);
  Object.defineProperty(replacement,'childNodes',{get:()=>[
    {...disclosure,attributes:[],childNodes:[summary,{...text,nodeValue:'new'}]},
    ...(nextHasCancel?[group]:[]),
  ]});
  const root = {dataset:{runProgress:'test-run',running:'true'},parentElement:scroll,querySelector:(selector:string)=>({
    '[data-run-sync-status]':status, '[data-run-cancel-feedback]':feedback,
    '[data-run-cancel]':savedGroup?group:null, '.run-headline':heading,
  }[selector] ?? (armed?{}:null)),querySelectorAll:()=>[region],
    addEventListener:(key:string,fn:typeof handlers[string])=>{handlers[key]=fn;}};
  const next = {dataset:{runProgress:'test-run',running:'true'},querySelector:(selector:string)=>selector==='[data-run-cancel]'?(nextHasCancel?group:null):selector==='[data-run-cancel-feedback]'?savedFeedback:replacement};
  let armed=false,modal=false,selected='',redirected=false,ok=true;
  const document = {hidden:false,activeElement:null as unknown,querySelector:(s:string)=>s==='[data-run-progress]'?root:modal?{}:null};
  const context = {document,window:{getSelection:()=>({toString:()=>selected})},location:{href:'https://example.test/system/runs/test-run?dealer=one',reload:()=>assert.fail('background reload')},
    AbortController, AbortSignal, DOMParser:class {parseFromString(){return {querySelector:()=>next};}},
    fetch:async(_url:string,options:RequestInit)=>{
      if(options.method==='POST'){
        posts.push(options);
        return new Promise(resolve=>{finishPost=resolve;});
      }
      reads++;return {ok,redirected,text:async()=>'<fragment>'};
    },
    setTimeout:(fn:()=>Promise<void>,ms:number)=>{const id=++serial;timers.set(id,{fn,ms});return id;},clearTimeout:(id:number)=>timers.delete(id),
    addEventListener:(key:string,fn:(event?:unknown)=>void)=>{listeners[key]=fn;}};
  runInNewContext(RUN_PROGRESS_JS,context);
  const tick=async()=>{const [id,timer]=[...timers].find(([,v])=>v.ms===5000)!;timers.delete(id);await timer.fn();};
  return {tick,timers,root,next,region,scroll,status,document,disclosure,listeners,
    feedback,savedFeedback,open,keep,submit,heading,panel,posts,
    click:(target:typeof open)=>handlers.click({target:{...target,closest:selector=>selector==='button'?target:target.closest(selector)}}),
    escape:()=>handlers.keydown({target:keep,key:'Escape',preventDefault(){}}),
    finishPost:(status:number,data:unknown)=>finishPost({status,ok:status<400,json:async()=>data}),
    set nextHasCancel(value:boolean){nextHasCancel=value;},get reads(){return reads;},set armed(value:boolean){armed=value;},set modal(value:boolean){modal=value;},set selected(value:string){selected=value;},set redirected(value:boolean){redirected=value;},set ok(value:boolean){ok=value;}};
}

test('polls fragments without navigation, preserves expanded details and scroll, stops at completion',async()=>{
  const b=browser(); await b.tick();assert.equal(b.reads,1);assert.equal(b.region.innerHTML,'new');assert.equal(b.disclosure.open,true);assert.equal(b.scroll.scrollTop,240);assert.equal(b.scroll.scrollLeft,12);
  b.next.dataset.running='false';await b.tick();assert.equal(b.root.dataset.running,'false');assert.equal(b.timers.size,0);
  assert.ok(CONSOLE_JS.includes(RUN_PROGRESS_JS));assert.doesNotMatch(CONSOLE_JS,/auto\.dataset\.autorefresh|querySelector\('\[data-autorefresh\]'\)/);
});
test('pauses for hidden pages, modal, editing and selected text and retains focused regions',async()=>{
  const b=browser();b.document.hidden=true;await b.tick();b.document.hidden=false;b.modal=true;await b.tick();b.modal=false;b.armed=true;await b.tick();b.armed=false;
  b.document.activeElement={matches:()=>true};await b.tick();b.document.activeElement=null;b.selected='selected text';await b.tick();b.selected='';assert.equal(b.reads,0);
  b.document.activeElement=b.disclosure;await b.tick();assert.equal(b.region.innerHTML,'new');assert.equal(b.document.activeElement,b.disclosure);b.document.activeElement=null;await b.tick();assert.equal(b.region.innerHTML,'new');
});
test('errors, login redirects and wrong run preserve content, retry, and dispose on navigation',async()=>{
  const b=browser();b.ok=false;await b.tick();assert.equal(b.region.innerHTML,'old');assert.match(b.status.textContent,/自动重试/);b.ok=true;b.redirected=true;await b.tick();assert.equal(b.region.innerHTML,'old');b.redirected=false;b.next.dataset.runProgress='other';await b.tick();assert.equal(b.region.innerHTML,'old');
  b.listeners.pagehide();assert.equal(b.timers.size,0);
});

test('Back/Forward cache restore resumes polling without reloading',async()=>{
  const b=browser();b.listeners.pagehide();assert.equal(b.timers.size,0);b.listeners.pageshow({persisted:true});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(b.reads,1);assert.ok(b.timers.size>0);
});


test('detail confirmation survives polling, keeps the run on Escape or Keep, and only submits on explicit confirmation',async()=>{
  const b=browser(true);
  await b.click(b.open);
  assert.equal(b.open.expanded,'true');
  assert.equal(b.document.activeElement,b.keep);
  assert.equal(b.panel.hidden,false);
  await b.tick();
  assert.equal(b.reads,1);
  assert.equal(b.panel.hidden,false);
  assert.equal(b.document.activeElement,b.keep);
  b.escape();
  assert.equal(b.panel.hidden,true);
  assert.equal(b.document.activeElement,b.open);
  await b.click(b.open);
  await b.click(b.keep);
  assert.equal(b.panel.hidden,true);
  assert.equal(b.posts.length,0);
  await b.click(b.open);
  const sending=b.click(b.submit);
  await b.click(b.submit);
  assert.equal(b.posts.length,1);
  assert.deepEqual(JSON.parse(String(b.posts[0].body)),{reason:'运营取消'});
  assert.equal(b.document.activeElement,b.heading);
  assert.equal(b.open.disabled,true);
  b.nextHasCancel=false;
  b.savedFeedback.textContent='取消请求已提交。Rovi 将在可安全停止时结束本次执行。';
  b.finishPost(202,{cancellation:{requested_at:'2026-11-04T00:00:00Z'}});
  await sending;
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(b.root.dataset.running,'true');
  assert.equal(b.feedback.textContent,b.savedFeedback.textContent);
  b.savedFeedback.textContent='';
  b.next.dataset.running='false';
  await b.tick();
  assert.equal(b.root.dataset.running,'false');
  assert.equal(b.feedback.textContent,'');
});

test('detail polling returns focus to the headline when cancellation becomes unavailable',async()=>{
  const b=browser(true);
  await b.click(b.open);
  b.nextHasCancel=false;
  b.next.dataset.running='false';
  await b.tick();
  assert.equal(b.document.activeElement,b.heading);
  assert.equal(b.root.querySelector('[data-run-cancel]'),null);
  assert.equal(b.root.dataset.running,'false');
  assert.equal(b.posts.length,0);
});
