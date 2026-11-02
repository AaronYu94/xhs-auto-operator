import { ROVI_CSS } from './rovi-css.ts';
import { ROVI_DEFS, EYES, EXPRESSION, roviSvg } from './rovi-art.ts';

const ROVI_ART = `const ROVI_DEFS=${JSON.stringify(ROVI_DEFS)};const EYES=${JSON.stringify(EYES)};const EXPRESSION=${JSON.stringify(EXPRESSION)};const roviSvg=${String(roviSvg)};`;

/**
 * Rovi — every AI action in the console goes through one companion.
 *
 * - Page actions marked `data-rovi` are listed in Rovi's panel; `data-rovi="button"` also stays on the page with Rovi's
 *   face, anything else leaves the page. Rovi clicks the original control, so the existing handler, its guards and its
 *   server-side capability checks stay exactly as they were.
 * - Worker task progress comes from the work tray's `steer:tasks` event; queue counts from /api/dealers/:id/rovi.
 * - Goals go to /api/goals; shortcuts start the same workflows the pages do. Every message Rovi shows is either our own
 *   fixed copy or the server's (already store-language) reply, inserted as text.
 */
export const ROVI_JS = String.raw`(()=>{
'use strict';
if(window.__rovi)return;window.__rovi=true;
if(!getComputedStyle(document.documentElement).getPropertyValue('--rv-surface')){const style=document.createElement('style');style.id='rv-style';style.textContent=${JSON.stringify(ROVI_CSS)};document.head.append(style);}
const HEADERS={'content-type':'application/json','x-console-request':'1'};
const NS='http://www.w3.org/2000/svg';
const STATE_WORD={idle:'在线',thinking:'正在理解…',working:'正在执行',waiting:'排队中',success:'刚完成',alert:'需要你看一下',sleeping:'连接中断'};
const ICONS={spark:'m12 3 2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4Z',file:'M14 3H6a1 1 0 0 0-1 1v16h14V8Zm0 0v5h5M9 12h6m-6 4h6',users:'M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-6 9v-1a6 6 0 0 1 12 0v1m1-15a3 3 0 0 1 0 6m2 3a6 6 0 0 1 3 5',chart:'M4 3v17h17M8 15l4-6 4 3 5-8',send:'m3 10 18-7-6 18-4-8Zm8 3L21 3',check:'m5 12 4 4L19 6',chev:'m9 5 7 7-7 7',close:'m6 6 12 12M6 18 18 6',target:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-4a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-4a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',inbox:'M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5',pen:'M4 20h4L19 9l-4-4L4 16Zm9-13 4 4',search:'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 4 4',voice:'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM5 11a7 7 0 0 0 14 0M12 18v3',image:'M4 5h16v14H4Zm0 11 5-5 4 4 2-2 5 5M15 9h.01',car:'M5 16h14M6 16v2m12-2v2M4 12l2-5h12l2 5v4H4Zm3 2h.01M17 14h.01',arrow:'M5 12h14m-5-5 5 5-5 5',clock:'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13v4l3 2',alert:'M12 8v5m0 4v.01M12 3 2 20h20Z'};
function icon(name,cls){const s=document.createElementNS(NS,'svg');s.setAttribute('viewBox','0 0 24 24');s.setAttribute('class',cls||'rv-icon');s.setAttribute('aria-hidden','true');const p=document.createElementNS(NS,'path');p.setAttribute('d',ICONS[name]||ICONS.spark);s.append(p);return s;}
const el=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;};

// ── the mascot (geometry from the approved Rovi · Fold board) ──────────────────────────────────────────────
${ROVI_ART}
function pet(cls,state,mcls){const box=el('span',cls);box.innerHTML=roviSvg(state||'idle',mcls);return box;}
function setPose(box,state){const svg=box&&box.querySelector('.rv-mascot');if(svg&&svg.dataset.state!==state){svg.dataset.state=state;svg.dataset.expression=EXPRESSION[state];}}


// ── state ─────────────────────────────────────────────────────────────────────────────────────────────
let dealer='',tasks=null,summary=null,offline=false,busy=null,flash=null,flashTimer=0,trigger,panel,notice,log,secQueue,secTasks,suggest,form,input,send;
const pageActions=[];
const store={get(k,f){try{const v=sessionStorage.getItem(k);return v?JSON.parse(v):f;}catch{return f;}},set(k,v){try{sessionStorage.setItem(k,JSON.stringify(v));}catch{}}};
function currentDealer(){return document.querySelector('select[aria-label="切换门店"],select[aria-label="选择门店"]')?.value||new URLSearchParams(location.search).get('dealer')||'';}
const withDealer=path=>path+(path.includes('?')?'&':'?')+'dealer='+encodeURIComponent(dealer);
function state(){
  if(busy)return busy.thinking?'thinking':'working';
  if(flash)return flash;
  const live=tasks||[];
  if(live.some(t=>t.status==='RUNNING'||t.recovering))return 'working';
  if(live.some(t=>t.status==='QUEUED'))return 'waiting';
  if(offline)return 'sleeping';
  if(live.some(t=>t.status==='FAILED'&&!t.recovering&&Date.now()-Date.parse(t.updated_at)<3600000))return 'alert';
  return 'idle';
}
function statusLine(s){
  const live=tasks||[];const running=live.find(t=>t.status==='RUNNING');
  if(busy)return busy.label+(busy.thinking?'':'…');
  if(s==='working'&&running)return '正在'+running.label.replace(/^正在/,'');
  if(s==='idle'&&summary&&summary.pending_total>0)return summary.pending_total+' 项等你处理';
  return STATE_WORD[s];
}
function paint(){
  if(!trigger)return;const s=state();
  trigger.dataset.state=s;panel.dataset.state=s;
  setPose(trigger,s);setPose(panel.querySelector('.rv-head'),s);
  trigger.querySelector('.rv-trigger-state').textContent=statusLine(s)==='在线'?'AI 助手':statusLine(s);
  panel.querySelector('.rv-status span').textContent=statusLine(s);
  const badge=trigger.querySelector('.rv-trigger-badge');const n=summary?summary.pending_total:0;badge.hidden=!(n>0);badge.textContent=n>99?'99+':String(n);
  const line=statusLine(s);trigger.setAttribute('aria-label','Rovi AI 助手，'+line+(n>0&&!line.includes('项')?'，'+n+' 项等你处理':''));
}
function pulse(kind){flash=kind;clearTimeout(flashTimer);flashTimer=setTimeout(()=>{flash=null;paint();},kind==='success'?4200:6000);paint();}

// ── messages ─────────────────────────────────────────────────────────────────────────────────────────
function history(){return store.get('rv_log_'+dealer,[]);}
function say(text,opts={}){
  const entry={who:opts.user?'user':'rovi',text:String(text).slice(0,600),kind:opts.kind||'',href:opts.href||'',link:opts.link||'',at:Date.now()};
  const all=history().concat(entry).slice(-24);store.set('rv_log_'+dealer,all);
  renderMsg(entry);
  if(!opts.user&&!isOpen()&&opts.notify!==false)showNotice(opts.title||(entry.kind==='err'?'没能完成':'Rovi'),entry.text,entry.kind==='err'?'alert':entry.kind==='ok'?'success':'idle');
}
function renderMsg(m){
  if(!log)return;const b=el('div','rv-msg '+(m.who==='user'?'is-user':'is-rovi')+(m.kind?' is-'+m.kind:''),m.text);
  if(m.href&&/^\/(?!\/)/.test(m.href)){b.append(document.createElement('br'));const a=el('a',null,m.link||'查看');a.href=m.href;a.append(icon('chev'));b.append(a);}
  log.append(b);const sc=panel.querySelector('.rv-scroll');if(isOpen())sc.scrollTop=sc.scrollHeight;
}
function greet(){
  const h=Number(new Intl.DateTimeFormat('en-US',{hour:'numeric',hour12:false,timeZone:'Asia/Shanghai'}).format(new Date()));
  const hello=h<5?'夜深了':h<11?'早上好':h<13?'中午好':h<18?'下午好':'晚上好';
  const n=summary?summary.pending_total:null;const live=(tasks||[]).filter(t=>t.status==='RUNNING'||t.status==='QUEUED').length;
  const parts=[hello+'，我是 Rovi。'];
  if(n>0)parts.push('现在有 '+n+' 项等你处理'+(live?'，我手上还有 '+live+' 个任务在跑':'')+'。');
  else if(live)parts.push('我手上有 '+live+' 个任务在跑，完成了会告诉你。');
  else if(n===0)parts.push('现在没有需要你处理的事。');
  parts.push('想让我做什么，直接告诉我经营目标，或从下面选。');
  return parts.join('');
}
function renderLog(){panel.querySelector('.rv-greet').textContent=greet();log.replaceChildren();history().forEach(renderMsg);}

// ── notice ───────────────────────────────────────────────────────────────────────────────────────────
function showNotice(title,text,pose){
  if(!notice){notice=el('div','rv-notice');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.append(pet('rv-notice-pet','success'));const copy=el('div');copy.append(el('strong'),el('p'));const x=el('button','rv-icon-btn');x.type='button';x.setAttribute('aria-label','关闭提示');x.append(icon('close'));notice.append(copy,x);document.body.append(notice);
    x.addEventListener('click',e=>{e.stopPropagation();hideNotice();});notice.addEventListener('click',()=>{hideNotice();open();});}
  notice.querySelector('strong').textContent=title;notice.querySelector('p').textContent=text;setPose(notice,pose);
  requestAnimationFrame(()=>notice.classList.add('is-in'));clearTimeout(notice._t);notice._t=setTimeout(hideNotice,7000);
  store.set('rv_notice',{title,text,pose,at:Date.now()});
}
function hideNotice(){if(notice){notice.classList.remove('is-in');store.set('rv_notice',null);}}

// ── page actions handed to Rovi ─────────────────────────────────────────────────────────────────────
function collect(){
  document.querySelectorAll('[data-rovi]').forEach(node=>{
    if(node.dataset.roviReady)return;node.dataset.roviReady='1';
    const label=(node.dataset.roviLabel||node.textContent||'').trim().replace(/^让\s*(Rovi|AI)\s*/,'');if(!label)return;
    const shown=node.dataset.rovi==='button';
    if(shown)node.prepend(pet('rv-btn-pet','idle','is-tiny is-still'));else node.classList.add('rv-absorbed');
    // The same action offered twice on one page (a primary button and its 更多操作 copy) is one thing Rovi can do.
    const key=(node.dataset.url||'')+'|'+(node.dataset.body||'');const same=node.dataset.url&&pageActions.find(a=>a.key===key&&a.node.isConnected);
    if(same){if(shown)Object.assign(same,{node,label});return;}
    pageActions.push({node,label,key,detail:node.dataset.roviDetail||'',url:node.dataset.url||''});
  });
}
function runPageAction(a,item){
  if(busy||a.node.disabled)return;
  busy={label:a.label};paint();item&&item.setAttribute('aria-disabled','true');say(a.label,{user:true});
  const done=()=>{if(a.node.getAttribute('aria-busy')==='true')return;mo.disconnect();clearTimeout(guard);busy=null;item&&item.removeAttribute('aria-disabled');paint();};
  const mo=new MutationObserver(done);mo.observe(a.node,{attributes:true,attributeFilter:['aria-busy','disabled']});
  const guard=setTimeout(done,120000);
  a.node.click();
  if(a.node.getAttribute('aria-busy')!=='true')setTimeout(done,50);
}

// ── shortcuts: the same server actions the pages expose ────────────────────────────────────────────
const SHORTCUTS=[
  {label:'找新客户',detail:'从公开笔记和评论里找想买车的人',icon:'users',url:()=>'/api/workflows/lead_discovery/run',run:true},
  {label:'排下周选题',detail:'按每个账号的人设和主推车型排一周',icon:'pen',url:()=>'/api/workflows/account_planning/run',run:true},
  {label:'撰写到期选题',detail:'写好文案和配图，留给你审核',icon:'file',url:()=>'/api/workflows/content_publishing/run',run:true},
  {label:'生成今日日报',detail:'汇总今天的线索、内容和跟进',icon:'chart',url:()=>'/api/reports/'+encodeURIComponent(dealer),report:true},
];
async function api(url,body){
  const res=await fetch(url,{method:'POST',headers:HEADERS,credentials:'same-origin',body:JSON.stringify(body||{})});
  let data=null;try{data=await res.json();}catch{}
  if(res.status===401){location.href='/login?next='+encodeURIComponent(location.pathname+location.search);throw new Error('请先登录');}
  if(!res.ok)throw new Error(data&&data.error&&data.error.message?data.error.message:'暂时没办成（'+res.status+'），稍后再试一次。');
  return data;
}
function watchRun(run,label){
  if(!run||!run.id)return;const runs=store.get('rv_runs',[]).filter(r=>r.id!==run.id);runs.push({id:run.id,label,dealer,at:Date.now()});store.set('rv_runs',runs.slice(-8));pollRuns();
}
let runTimer=0;
async function pollRuns(){
  clearTimeout(runTimer);const runs=store.get('rv_runs',[]).filter(r=>Date.now()-r.at<6*3600000);if(!runs.length)return;
  const keep=[];
  for(const r of runs){
    try{const res=await fetch('/api/workflow-runs/'+encodeURIComponent(r.id),{credentials:'same-origin',cache:'no-store'});if(!res.ok){keep.push(r);continue;}const data=await res.json();const st=data&&data.run&&data.run.status;
      if(st==='SUCCEEDED'){if(r.dealer===dealer){say(r.label+'，做完了。',{kind:'ok',href:'/system/runs/'+encodeURIComponent(r.id)+'?dealer='+encodeURIComponent(r.dealer),link:'看看做了什么',title:'任务已完成'});pulse('success');}}
      else if(st==='FAILED'||st==='CANCELLED'){if(r.dealer===dealer){say(r.label+(st==='CANCELLED'?'，已取消。':'，没有做完。'),{kind:'err',href:'/system/runs/'+encodeURIComponent(r.id)+'?dealer='+encodeURIComponent(r.dealer),link:'查看原因',title:'任务没有完成'});pulse('alert');}}
      else keep.push(r);
    }catch{keep.push(r);}
  }
  store.set('rv_runs',keep);if(keep.length)runTimer=setTimeout(pollRuns,6000);
}
async function runShortcut(s,item){
  if(busy)return;busy={label:s.label};paint();item&&item.setAttribute('aria-disabled','true');say(s.label,{user:true});
  try{
    const data=await api(s.url(),{dealer_id:dealer});
    if(s.report){say('今日日报已经生成。',{kind:'ok',href:withDealer('/intel'),link:'去研究情报查看'});pulse('success');}
    else{say('好的，已经开始「'+s.label+'」。做完了我会告诉你。',{href:data&&data.run?'/system/runs/'+encodeURIComponent(data.run.id)+'?dealer='+encodeURIComponent(dealer):'',link:'看进度',notify:false});watchRun(data&&data.run,s.label);}
  }catch(err){say(err.message,{kind:'err'});pulse('alert');}
  finally{busy=null;item&&item.removeAttribute('aria-disabled');paint();}
}
async function submitGoal(text){
  busy={label:'正在理解你的目标',thinking:true};paint();send.disabled=true;say(text,{user:true});
  try{
    const data=await api('/api/goals',{dealer_id:dealer,text});
    const notes=data&&data.goal&&data.goal.spec&&Array.isArray(data.goal.spec.notes)?data.goal.spec.notes.filter(n=>typeof n==='string').slice(0,3):[];
    say('收到，我会按这个目标安排工作'+(notes.length?'：\n· '+notes.join('\n· '):'。')+'\n要你过目的私信会在「对话」里等你，笔记在「内容日历」。',{href:withDealer('/operations'),link:'查看经营目标',notify:false});
    watchRun(data&&data.run,'经营目标「'+text.slice(0,16)+(text.length>16?'…':'')+'」');pulse('success');
  }catch(err){say(err.message,{kind:'err'});pulse('alert');}
  finally{busy=null;send.disabled=false;paint();}
}

// ── panel sections ─────────────────────────────────────────────────────────────────────────────────
// Rovi's panel reads like a colleague's note, not a menu: what waits for you (plain rows with a count), what it did
// (a short timeline with times and results), and what you can hand it (chips by the input).
const hhmm=iso=>{const d=new Date(iso);if(isNaN(d))return '';const now=new Date();const p=n=>String(n).padStart(2,'0');return d.toDateString()===now.toDateString()?p(d.getHours())+':'+p(d.getMinutes()):(d.getMonth()+1)+'/'+d.getDate();};
function heading(sec,title,count){const h=sec.querySelector('h3');h.replaceChildren(document.createTextNode(title));if(count)h.append(el('span','rv-sec-n',String(count)));}
function todoRow(q){const a=el('a','rv-todo');a.href=q.href;a.append(el('span','rv-todo-label',q.title),el('span','rv-todo-n',String(q.count)));return a;}
function workItem(t,times){
  const run=t.status==='RUNNING'||t.status==='QUEUED'||t.recovering;
  const failed=t.status==='FAILED'&&!t.recovering;
  const a=el('a','rv-work');a.href=run?t.detail_href:t.result_href;a.dataset.state=run?'running':failed?'failed':t.status==='SUCCEEDED'?'done':'idle';
  const head=el('span','rv-work-head');head.append(el('b',null,t.label));
  const state=t.recovering?'恢复中':t.status==='RUNNING'?'执行中':t.status==='QUEUED'?'排队中':failed?'没做完':'';
  head.append(el('span','rv-work-meta',state||hhmm(t.updated_at)+(times>1?' · '+times+' 次':'')));
  a.append(head);
  const detail=(t.status==='SUCCEEDED'&&t.result_lines&&t.result_lines[0])||t.error||'';
  if(detail)a.append(el('span','rv-work-detail',detail));
  if(run){const bar=el('span','rv-bar');bar.append(el('i'));a.append(bar);}
  return a;
}
function chip(label,title,onClick){const c=el('button','rv-chip',label);c.type='button';if(title)c.title=title;c.addEventListener('click',()=>onClick(c));return c;}
function section(title){const s=el('section','rv-sec');s.append(el('h3',null,title),el('div','rv-list'));return s;}
function fill(sec,items){sec.querySelector('.rv-list').replaceChildren(...items);sec.hidden=!items.length;}
let sectionsKey='';
function renderSections(force){
  if(!panel)return;
  const key=JSON.stringify([pageActions.filter(a=>a.node.isConnected).map(a=>a.label),summary,(tasks||[]).slice(0,6).map(t=>[t.id,t.status,t.recovering,t.result_lines,t.error]),dealer]);
  if(!force&&key===sectionsKey)return;sectionsKey=key;
  const queue=summary?summary.queue:[];
  fill(secQueue,queue.map(todoRow));heading(secQueue,'等你处理',queue.reduce((n,q)=>n+q.count,0));
  // Two runs that came back with the same result are one line, counted, not two identical rows.
  const merged=[];
  for(const t of (tasks||[])){const sig=t.label+'|'+t.status+'|'+((t.result_lines||[])[0]||'')+'|'+(t.error||'');const same=merged.find(m=>m.sig===sig&&!(t.status==='RUNNING'||t.status==='QUEUED'));if(same){same.times++;continue;}merged.push({sig,t,times:1});if(merged.length>=3)break;}
  fill(secTasks,merged.map(m=>workItem(m.t,m.times)));
  const pageUrls=new Set(pageActions.map(a=>a.url));
  const chips=[...pageActions.filter(a=>a.node.isConnected).map(a=>chip(a.label,a.detail,n=>runPageAction(a,n))),...SHORTCUTS.filter(s=>!pageUrls.has(s.url())&&(/\/content/.test(location.pathname)?s.icon==='pen'||s.icon==='file':/\/(leads|conversations)/.test(location.pathname)?s.icon==='users':s.icon==='users'||s.report)).map(s=>chip(s.label,s.detail,n=>runShortcut(s,n)))];
  suggest.replaceChildren(...chips);suggest.hidden=!chips.length;
}

// ── shell ──────────────────────────────────────────────────────────────────────────────────────────
function isOpen(){return !!panel&&panel.classList.contains('is-open');}
let lastFocus=null;
function open(){if(!panel)return;lastFocus=document.activeElement;input.placeholder=document.querySelector('#st-command-input')?.placeholder||'说一个经营目标，如：本月多找 30 个 SUV 客户';collect();renderLog();renderSections(true);panel.classList.add('is-open');panel.removeAttribute('inert');document.documentElement.classList.add('rv-open');trigger.setAttribute('aria-expanded','true');hideNotice();refreshSummary();setTimeout(()=>{const sc=panel.querySelector('.rv-scroll');sc.scrollTop=0;input.focus({preventScroll:true});},350);}
function close(){if(!isOpen())return;panel.classList.remove('is-open');panel.setAttribute('inert','');document.documentElement.classList.remove('rv-open');trigger.setAttribute('aria-expanded','false');if(lastFocus&&lastFocus.isConnected)lastFocus.focus({preventScroll:true});else trigger.focus({preventScroll:true});}
function build(){
  if(!document.getElementById('rv-pf')){const d=el('div');d.id='rv-defs';d.style.cssText='position:absolute;width:0;height:0;overflow:hidden';d.setAttribute('aria-hidden','true');d.innerHTML=ROVI_DEFS;document.body.append(d);}
  trigger=el('button','rv-trigger');trigger.type='button';trigger.setAttribute('aria-haspopup','dialog');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','rovi-panel');
  const text=el('span','rv-trigger-text');text.append(el('span','rv-trigger-name','Rovi'),el('span','rv-trigger-state','AI 助手'));
  const badge=el('span','rv-trigger-badge');badge.hidden=true;badge.setAttribute('aria-hidden','true');
  trigger.append(pet('rv-trigger-pet','idle','is-tiny'),text,badge);
  trigger.addEventListener('click',()=>isOpen()?close():open());
  panel=el('aside','rv-panel');panel.id='rovi-panel';panel.setAttribute('role','dialog');panel.setAttribute('aria-label','Rovi AI 助手');panel.setAttribute('inert','');
  const head=el('header','rv-head');const copy=el('div','rv-head-copy');const st=el('div','rv-status');st.append(el('i','rv-dot'),el('span',null,'在线'));copy.append(el('strong',null,'Rovi'),st);
  const x=el('button','rv-icon-btn');x.type='button';x.setAttribute('aria-label','收起 Rovi');x.append(icon('close'));x.addEventListener('click',close);
  head.append(pet('rv-head-pet','idle'),copy,x);
  const scroll=el('div','rv-scroll');const greeting=el('div','rv-msg is-rovi rv-greet');log=el('div','rv-log');log.setAttribute('aria-live','polite');
  secQueue=section('等你处理');secTasks=section('我刚做的');
  scroll.append(greeting,secQueue,secTasks,log);
  form=el('form','rv-form');input=el('textarea');input.rows=1;input.maxLength=500;input.placeholder='说一个经营目标，如：本月多找 30 个 SUV 客户';input.setAttribute('aria-label','给 Rovi 的经营目标');
  send=el('button','rv-send');send.type='submit';send.setAttribute('aria-label','交给 Rovi');send.append(icon('send'));form.append(input,send);
  input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();form.requestSubmit();}});
  input.addEventListener('input',()=>{input.style.height='42px';input.style.height=Math.min(120,input.scrollHeight)+'px';});
  form.addEventListener('submit',e=>{e.preventDefault();const t=input.value.trim();if(!t||busy)return;if(!dealer){say('还没有选门店，先在右上角选一个门店。',{kind:'err'});return;}input.value='';input.style.height='42px';submitGoal(t);});
  suggest=el('div','rv-suggest');suggest.setAttribute('aria-label','可以交给 Rovi 的事');const dock=el('div','rv-dock');dock.append(suggest,form);
  panel.append(head,scroll,dock);document.body.append(panel);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen()){e.preventDefault();close();}});
  document.addEventListener('pointerdown',e=>{if(isOpen()&&!panel.contains(e.target)&&!trigger.contains(e.target)&&!(notice&&notice.contains(e.target))&&window.innerWidth<=640)close();});
}
function mount(){
  const bar=document.querySelector('.topbar-right')||document.querySelector('.workspace-topbar > .ml-auto')||document.querySelector('.workspace-topbar');
  if(!bar)return false;if(trigger&&bar.contains(trigger))return true;
  if(!trigger)build();bar.prepend(trigger);document.documentElement.classList.add('rv-on');paint();return true;
}

// ── data ───────────────────────────────────────────────────────────────────────────────────────────
let sumTimer=0;
async function refreshSummary(){
  clearTimeout(sumTimer);const id=currentDealer();if(id!==dealer){dealer=id;summary=null;if(isOpen())renderLog();}
  if(id&&!document.hidden){try{const res=await fetch('/api/dealers/'+encodeURIComponent(id)+'/rovi',{credentials:'same-origin',cache:'no-store'});if(res.ok){summary=await res.json();offline=false;}else if(res.status>=500)offline=true;}catch{offline=true;}}
  paint();if(isOpen())renderSections();sumTimer=setTimeout(refreshSummary,30000);
}
window.addEventListener('steer:batch-reviewed',()=>{clearTimeout(sumTimer);refreshSummary();});
window.addEventListener('steer:tasks',e=>{
  const prev=tasks;tasks=e.detail&&Array.isArray(e.detail.tasks)?e.detail.tasks:[];offline=!!(e.detail&&e.detail.offline);
  if(prev){for(const t of tasks){const p=prev.find(x=>x.id===t.id);if(p&&(p.status==='RUNNING'||p.status==='QUEUED')&&p.status!==t.status){
    if(t.status==='SUCCEEDED'){say(t.label+'，做完了'+(t.result_lines&&t.result_lines[0]?'：'+t.result_lines[0]:'。'),{kind:'ok',href:t.result_href,link:t.result_label||'查看结果',title:'任务已完成'});pulse('success');}
    else if(t.status==='FAILED'&&!t.recovering){say(t.label+'没有做完'+(t.error?'：'+t.error:'。'),{kind:'err',href:t.result_href,link:t.result_label||'查看原因',title:'任务没有完成'});pulse('alert');}
  }}}
  paint();if(isOpen())renderSections();
});
// The console's toast is the result of every page action; Rovi says it instead.
function watchToast(){
  const hook=t=>{if(t.dataset.rvWatched)return;t.dataset.rvWatched='1';new MutationObserver(()=>{if(!t.classList.contains('show')||!t.textContent)return;const key=t.textContent+'|'+t.className;if(t._rv===key)return;t._rv=key;setTimeout(()=>{t._rv='';},5200);const err=t.classList.contains('err');say(t.textContent,{kind:err?'err':'ok',title:err?'没能完成':'好了'});pulse(err?'alert':'success');}).observe(t,{attributes:true,attributeFilter:['class'],childList:true,characterData:true,subtree:true});};
  const existing=document.getElementById('toast');if(existing)hook(existing);
  new MutationObserver(()=>{const t=document.getElementById('toast');if(t)hook(t);}).observe(document.body,{childList:true});
}

function start(){
  if(!mount()){setTimeout(start,400);return;}
  dealer=currentDealer();collect();watchToast();refreshSummary();pollRuns();
  const last=store.get('rv_notice',null);if(last&&Date.now()-last.at<8000)showNotice(last.title,last.text,last.pose);
  new MutationObserver(list=>{if(list.every(m=>panel.contains(m.target)||trigger.contains(m.target)||(notice&&notice.contains(m.target))))return;mount();const before=pageActions.length;collect();if(isOpen()&&pageActions.length!==before)renderSections();}).observe(document.body,{childList:true,subtree:true});
  document.addEventListener('visibilitychange',()=>{document.documentElement.classList.toggle('rv-paused',document.hidden);if(!document.hidden)refreshSummary();});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();`;
