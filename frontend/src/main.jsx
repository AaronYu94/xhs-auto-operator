import { NAV_ICON } from '../../src/server/navigation-icons.ts';
import { NAV_GROUPS, NAV_ACTIVE, NAV_TITLE } from '../../src/server/nav-model.ts';
import '../../src/server/function-icons.js';
import React,{useState,useEffect,useLayoutEffect} from 'react';
import {createRoot} from 'react-dom/client';
import {LayoutDashboard,Inbox,FileText,Car,Users,Workflow,ChevronRight,ArrowUpRight,Search,Moon,Sun,Clock,CheckCircle2,ImageOff,ShieldCheck,FolderOpen,Send,MessageSquare,Headphones,CalendarClock,AlertCircle,LoaderCircle,Circle,Plus} from 'lucide-react';
import {SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarFooter,SidebarGroup,SidebarGroupLabel,SidebarMenu,SidebarMenuItem,SidebarMenuButton,SidebarMenuBadge,SidebarInset,SidebarTrigger,useSidebar} from '@/components/ui/sidebar';
import {Button} from '@/components/ui/button';
import {Card,CardHeader,CardTitle,CardDescription,CardContent,CardFooter} from '@/components/ui/card';
import {Tabs,TabsList,TabsTrigger,TabsContent} from '@/components/ui/tabs';
import {Badge} from '@/components/ui/badge';
import {Input} from '@/components/ui/input';
import {Separator} from '@/components/ui/separator';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {Table,TableHeader,TableRow,TableHead,TableBody,TableCell} from '@/components/ui/table';
import {Avatar,AvatarImage,AvatarFallback} from '@/components/ui/avatar';
import brand from './brand.svg.html?raw';
import { ROVI_DEFS, roviSvg } from '../../src/server/rovi-art.ts';
import { ROVI_CSS } from '../../src/server/rovi-css.ts';
import { TOKENS_CSS } from '../../src/server/tokens.ts';
import './styles/index.css';
import './steer.css';
import '../../src/server/navigation.css';
let d;
if(!document.getElementById('st-tokens')){const style=document.createElement('style');style.id='st-tokens';style.textContent=TOKENS_CSS;document.head.prepend(style);}
if(!document.getElementById('rv-style')){const style=document.createElement('style');style.id='rv-style';style.textContent=ROVI_CSS;document.head.append(style);}
/** Rovi drawn inline: still unless its state is news, the same art the panel and server pages use. */
function Rovi({state='idle',className='',still=true,tiny=false}){return <span className={'rv-art '+className} aria-hidden='true' dangerouslySetInnerHTML={{__html:roviSvg(state,[still&&'is-still',tiny&&'is-tiny'].filter(Boolean).join(' '))}}/>}
const greeting=()=>{const h=Number(new Intl.DateTimeFormat('en-US',{hour:'numeric',hour12:false,timeZone:d?.timezone||'Asia/Shanghai'}).format(new Date()));return h<5?'夜深了':h<11?'早上好':h<13?'中午好':h<18?'下午好':'晚上好'};
const business=(path)=>path+(path.includes("?")?"&":"?")+new URLSearchParams({dealer:d.dealer.id});
const labels={IN_REVIEW:'待审批',CHANGES_REQUIRED:'待修订',PLANNED:'待生成',PUBLISHED:'已发布',SUCCEEDED:'已完成',FAILED:'执行失败',RUNNING:'执行中',active:'已启用',paused:'已暂停'};
const workflows={goal_execution:'经营目标执行',worker_manual_task:'Worker 任务',reply_processing:'回复处理',content_publishing:'内容发布流程',signal_processing:'线索发现'};
const title=p=>p.title||(p.topic||'').replace(/^[a-z_]+:[a-z_]+:/,'')||'待生成内容';
const date=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:d?.timezone||'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'未记录';
const count=s=>d.post_counts.find(x=>x.status===s)?.count||0;
const outreach=()=>d.outreach_counts.find(x=>x.status==='READY_FOR_REVIEW')?.count||0;
const pages={history:'运行记录',workspace:'工作台',attention:'待我处理',records:'内容记录',vehicles:'车型资料',resources:'账号与门店',automation:'执行分工'};
function Status({value}){return <Badge variant='outline' className={value==='IN_REVIEW'?'status-review':value==='SUCCEEDED'?'status-success':''}>{labels[value]||value}</Badge>}
function NavigationIcon({icon}){return <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true' dangerouslySetInnerHTML={{__html:NAV_ICON[icon]||NAV_ICON.accounts}}/>}
function Nav({page}){const {setOpenMobile,state}=useSidebar(); useLayoutEffect(()=>{const nav=document.querySelector('[data-slot=sidebar-content]');if(!nav)return;try{nav.scrollTop=Number(sessionStorage.getItem('st_nav_scroll'))||0}catch{} const save=()=>{try{sessionStorage.setItem('st_nav_scroll',String(nav.scrollTop))}catch{}};nav.addEventListener('scroll',save);nav.addEventListener('click',save,true);window.addEventListener('pagehide',save);return()=>{nav.removeEventListener('scroll',save);nav.removeEventListener('click',save,true);window.removeEventListener('pagehide',save)}},[]);
 const link=(item)=>{const local=item.path==='/workspace';const url=local?'#'+item.hash:business(item.path);const active=NAV_ACTIVE[page]===item.key;const count=item.key==='attention'?d.pending_total:0;return <SidebarMenuItem key={item.key}><SidebarMenuButton asChild isActive={active} tooltip={item.label}><a href={url} aria-label={item.label} aria-current={active?'page':undefined} onClick={()=>setOpenMobile(false)}><NavigationIcon icon={item.icon}/><span>{item.label}</span></a></SidebarMenuButton>{count>0&&<SidebarMenuBadge>{count}</SidebarMenuBadge>}</SidebarMenuItem>};
 return <Sidebar collapsible='icon' variant='inset'><SidebarHeader><a href='#workspace' className='brand flex items-center gap-3 p-2'><svg width='25' height='32'><use href='#st-mark'/></svg><span className='group-data-[collapsible=icon]:hidden'><b className='text-base'>驭客 Steer</b><small className='block text-muted-foreground'>智能运营工作空间</small></span></a></SidebarHeader><SidebarContent>{NAV_GROUPS.map(group=><SidebarGroup key={group.label}><SidebarGroupLabel>{group.label}</SidebarGroupLabel><SidebarMenu>{group.items.map(link)}</SidebarMenu></SidebarGroup>)}</SidebarContent><SidebarFooter><div className='nav-store group-data-[collapsible=icon]:hidden'>{d.dealer.name}</div><div className='nav-account'><a href='/logout' aria-label='退出登录' title='退出登录'><NavigationIcon url='/accounts'/></a></div></SidebarFooter></Sidebar>}
const queueActions = {content:'审核内容',outreach:'审核私信',replies:'审核回复',handoff:'查看对话',appointments:'确认预约',publish:'查看内容',send:'查看私信'};
const queueIcons = {content:FileText,outreach:Send,replies:MessageSquare,handoff:Headphones,appointments:CalendarClock,publish:FileText,send:Send};
function duration(ms) {
  if (ms == null) return null;
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} 秒` : seconds < 3600 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
}
let refreshData=()=>{};
/** The console's toast element: Rovi watches it and says the result (rovi-js.ts watchToast). */
function say(text,kind='ok'){let t=document.getElementById('toast');if(!t){t=document.createElement('div');t.id='toast';t.setAttribute('role','status');document.body.append(t)}t.textContent=text;t.className='toast show '+kind}
async function post(url,body){const r=await fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-console-request':'1'},body:JSON.stringify(body||{})});let j=null;try{j=await r.json()}catch{}if(r.status===401){location.href='/login?next='+encodeURIComponent(location.pathname+location.search+location.hash);throw new Error('请先登录')}if(!r.ok)throw new Error(j?.error?.message||'没有办成（'+r.status+'），稍后再试一次。');return j}
async function copyText(text){try{await navigator.clipboard.writeText(text);return true}catch{return false}}
/** A button that does one thing through the item's own API; `confirm` asks for a second click first. */
function Act({label,busyLabel,confirm,primary,quiet,onRun}){const [state,setState]=useState('idle');useEffect(()=>{if(state!=='armed')return;const t=setTimeout(()=>setState('idle'),4000);return()=>clearTimeout(t)},[state]);
  return <button type='button' className={'q-act'+(primary?' is-primary':'')+(quiet?' is-quiet':'')+(state==='armed'?' is-armed':'')} disabled={state==='busy'} aria-busy={state==='busy'} onClick={async()=>{if(confirm&&state!=='armed'){setState('armed');return}setState('busy');try{await onRun()}catch(e){say(e.message,'err')}finally{setState('idle')}}}>{state==='busy'?(busyLabel||label):state==='armed'?confirm:label}</button>}
/** 待我处理 as a triage: a list to scan on the left, one item in focus on the right; finishing one opens the next. */
function Triage({filter,setFilter,query,setQuery}){
  const cats=d.queue.filter(c=>c.count>0);
  const visible=cats.filter(c=>filter==='all'||c.id===filter).flatMap(c=>c.items.filter(x=>(x.title+' '+gist(x)).toLowerCase().includes(query.toLowerCase())).map(x=>({c,x,key:c.id+':'+x.id})));
  const [sel,setSel]=useState(null);
  const idx=Math.max(0,visible.findIndex(v=>v.key===sel));
  const cur=visible[idx];
  const listRef=React.useRef(null);
  const go=step=>{const n=visible[Math.min(visible.length-1,Math.max(0,idx+step))];if(n){setSel(n.key);listRef.current?.querySelector(`[data-key="${CSS.escape(n.key)}"]`)?.scrollIntoView({block:'nearest'})}};
  useEffect(()=>{const onKey=e=>{if(e.metaKey||e.ctrlKey||e.altKey||(e.target instanceof Element&&e.target.closest('textarea,input,select,[contenteditable]')))return;if(e.key==='j'||e.key==='ArrowDown'){e.preventDefault();go(1)}if(e.key==='k'||e.key==='ArrowUp'){e.preventDefault();go(-1)}};addEventListener('keydown',onKey);return()=>removeEventListener('keydown',onKey)});
  // After an action the item leaves the queue: stay at the same position, which is now the next item.
  const onDone=()=>{const next=visible[idx+1]||visible[idx-1];setSel(next?next.key:null);refreshData()};
  if(d.pending_total===0)return <Empty text='没有需要你处理的事' detail='有新的私信、回复、内容或预约要你点头时，会出现在这里。'/>;
  let lastCat=null;
  return <div className='q-triage'>
    <div className='q-side'>
      <div className='q-tabs' role='tablist'>{[{id:'all',title:'全部',count:d.pending_total},...cats].map(c=><button key={c.id} type='button' role='tab' aria-selected={filter===c.id} className={filter===c.id?'is-on':''} onClick={()=>{setFilter(c.id);setQuery('');setSel(null)}}>{c.title}<em>{c.count}</em></button>)}</div>
      <div className='q-search'><Search aria-hidden='true'/><input aria-label='搜索待办' placeholder='搜索客户或内容' value={query} onChange={e=>setQuery(e.target.value)}/></div>
      <ol className='q-items' ref={listRef}>{visible.map(v=>{const head=filter==='all'&&v.c.id!==lastCat?<li key={'h'+v.c.id} className='q-items-group'>{v.c.title}</li>:null;lastCat=v.c.id;const on=cur&&v.key===cur.key;const sc=v.x.inline?.customer?.score;return [head,<li key={v.key}><button type='button' data-key={v.key} className={'q-item'+(on?' is-on':'')} aria-current={on?'true':undefined} onClick={()=>{setSel(v.key);if(innerWidth<=900)requestAnimationFrame(()=>document.querySelector('.qf')?.scrollIntoView({block:'start',behavior:'smooth'}))}}><span className='q-item-top'><b>{v.x.title}</b><time>{date(v.x.updated_at)}</time></span><span className='q-item-gist'>{gist(v.x)||v.c.description}</span>{sc!=null&&<span className='q-item-meta'>意向 {sc}</span>}</button></li>]})}</ol>
      {!visible.length&&<p className='q-none'>没有匹配的待办。</p>}
    </div>
    <div className='q-main'>{cur?<QueueFocus key={cur.key} category={cur.c} item={cur.x} position={idx+1} total={visible.length} onDone={onDone}/>:<p className='q-none'>选一条开始处理。</p>}</div>
  </div>;
}
/** The one line a list row shows: what the customer said, else the item's own detail. */
const gist=item=>{const x=item.inline;return x?.customer?.said||x?.customer_said||x?.excerpt||item.detail||''};
/** The facts that decide an item, each on its own (never a dot-joined run). */
function facts(item){const x=item.inline,out=[];
  if(x?.kind==='outreach'){if(x.customer.score!=null)out.push(['意向',String(x.customer.score)]);if(x.customer.vehicle)out.push(['想要',x.customer.vehicle]);if(x.account_name)out.push(['发送账号',x.account_name])}
  else if(x?.kind==='reply'){if(x.account_name)out.push(['回复账号',x.account_name])}
  else if(x?.kind==='post'){if(x.account_name)out.push(['账号',x.account_name]);out.push(['配图',x.image_count?x.image_count+' 张':'还没有'])}
  else if(item.account_name)out.push(['账号',item.account_name]);
  return out}
/** The item in focus: what it takes to decide, and one primary action. Finishing moves to the next item. */
function QueueFocus({category,item,position,total,onDone}){
  const x=item.inline;const [text,setText]=useState(x?.message??x?.draft??'');
  useEffect(()=>{setText(x?.message??x?.draft??'')},[item.id]);
  const finish=msg=>{say(msg);onDone()};
  let primary=null;const more=[];let body=null;
  if(x?.kind==='outreach'){
    body=<>{x.customer.said&&<figure className='qf-said'><figcaption>客户说</figcaption><blockquote>{x.customer.said}</blockquote></figure>}
      <div className='qf-draft'><div className='qf-draft-head'><span className='rv-tag'><Rovi tiny className='rv-tag-pet'/>Rovi 起草</span>{x.status==='READY_FOR_REVIEW'&&<span>可以直接改</span>}</div>{x.status==='READY_FOR_REVIEW'?<textarea aria-label={'给 '+item.title+' 的私信'} value={text} maxLength={1000} onChange={e=>setText(e.target.value)}/>:<p>{x.message}</p>}</div></>;
    if(x.status==='READY_FOR_REVIEW')primary=<Act primary label='通过并复制' busyLabel='正在提交…' onRun={async()=>{const r=await post(`/api/outreach/${x.id}/approve`,{message:text.trim()||undefined});if(r?.outreach?.status!=='APPROVED'){say('「'+item.title+'」的私信没通过发送前检查，已拦下，没有复制。到这位客户的线索页看原因并重新生成。','err');onDone();return}const ok=await copyText(text);finish(ok?'已通过并复制。去小红书粘贴发送，发完点「我已发送」。':'已通过。复制没有成功，请在「待发送」里再点复制。')}}/>;
    else if(x.can_send)primary=<Act primary label='确认发送' confirm='确认发给客户？再点一次' busyLabel='正在发送…' onRun={async()=>{const r=await post(`/api/outreach/${x.id}/send`);const st=r?.outreach?.status;if(st==='SENT')finish('已发出，平台已确认');else if(st==='BLOCKED'){say('没通过发送前检查，没有发出。到线索页看原因。','err');onDone()}else finish('已提交，平台还没确认，结果出来前不会重发')}}/>;
    else primary=<Act primary label='复制私信' onRun={async()=>{say(await copyText(x.message)?'已复制，去小红书粘贴发送，发完点「我已发送」':'复制没有成功，请手动选择文字复制')}}/>;
    more.push(<Act key='sent' label='我已发送' confirm={'确认已由「'+(x.account_name||'负责账号')+'」发出？再点一次'} onRun={async()=>{await post(`/api/outreach/${x.id}/mark-sent`);finish('已登记为人工发送')}}/>);
    more.push(<Act key='cancel' quiet label='不发了' confirm='确认取消？再点一次' onRun={async()=>{await post(`/api/outreach/${x.id}/cancel`,{reason:'运营在待我处理取消'});finish('已取消')}}/>);
  }else if(x?.kind==='reply'){
    body=<>{x.customer_said&&<figure className='qf-said'><figcaption>客户说</figcaption><blockquote>{x.customer_said}</blockquote></figure>}<div className='qf-draft'><div className='qf-draft-head'><span className='rv-tag'><Rovi tiny className='rv-tag-pet'/>Rovi 起草</span><span>可以直接改</span></div><textarea aria-label={'回复 '+item.title} value={text} maxLength={1000} onChange={e=>setText(e.target.value)}/></div></>;
    primary=<Act primary label='通过并复制' busyLabel='正在提交…' onRun={async()=>{await post(`/api/messages/${x.id}/approve`,{text:text.trim()||undefined});const ok=await copyText(text);say(ok?'回复已通过并复制。发完点「我已发送」。':'回复已通过。复制没有成功，请到对话里复制。');refreshData()}}/>;
    more.push(<Act key='sent' label='我已发送' confirm='确认已在小红书发出？再点一次' onRun={async()=>{await post(`/api/messages/${x.id}/mark-sent`);finish('已登记人工发送')}}/>);
  }else if(x?.kind==='post'){
    body=x.excerpt?<p className='qf-text'>{x.excerpt}</p>:null;
    primary=<Act primary label='通过' onRun={async()=>{await post(`/api/posts/${x.id}/approve`);finish('内容已通过，进入发布安排')}}/>;
  }else if(x?.kind==='appointment'){
    body=item.detail?<p className='qf-text'>{item.detail}</p>:null;
    primary=<Act primary label='确认预约' onRun={async()=>{await post(`/api/appointments/${x.id}/confirm`);finish('预约已确认')}}/>;
  }else body=item.detail?<p className='qf-text'>{item.detail}</p>:null;
  const f=facts(item);
  return <article className='qf' aria-label={category.title+'：'+item.title}>
    <header className='qf-head'><div><span className='qf-kind'>{category.title}</span><h2>{item.title}</h2></div><span className='qf-pos'>{position} / {total}</span></header>
    {f.length>0&&<dl className='qf-facts'>{f.map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
    {body}
    <footer className='qf-bar'>{primary||<a className='q-act is-primary' href={item.href}>{category.kind==='review'?'打开审核':'打开处理'}</a>}{more}<a className='q-link' href={item.href}>详情<ArrowUpRight size={13}/></a></footer>
  </article>;
}
/** 1 小时内按分钟，两天内按小时（一位小数），更久按天。 */
function span(ms){const m=ms/60000;if(m<60)return Math.max(1,Math.round(m))+' 分钟';const h=m/60;if(h<48)return (Math.round(h*10)/10)+' 小时';return Math.round(h/24)+' 天'}
/** The funnel and response speed of the last 30 days, both from real rows (workspace-insights.ts). */
function Insights({data}){
  if(!data)return null;
  const {funnel,speed}=data;const top=funnel.steps[0]?.count||0;
  return <section className='ops-insights' aria-label='近 30 天获客与跟进速度'>
    <div className='ins-funnel'>
      <div className='ops-section-heading'><h2>近 {funnel.days} 天获客</h2><a className='ops-text-link' href={business('/leads')}>全部线索<ArrowUpRight size={14}/></a></div>
      {top===0?<p className='ins-empty'>近 {funnel.days} 天还没有发现客户。在右上角 Rovi 里点「找新客户」，找到的人会从这里一步步往下走。</p>:<>
        <ol className='ins-steps'>{funnel.steps.map((s,i)=><li key={s.key}><span className='ins-label'>{s.label}</span><span className='ins-bar' aria-hidden='true'><i style={{width:(s.count?Math.max(1.5,s.count/top*100):0)+'%'}}/></span><span className='ins-n'>{s.count}</span><span className='ins-ratio'>{i>0&&s.ratio!=null?Math.round(s.ratio*100)+'%':''}</span></li>)}</ol>
        {funnel.drop&&<p className='ins-note'><Rovi tiny className='rv-tag-pet'/><span>流失最多在「{funnel.drop.from} → {funnel.drop.to}」：{funnel.drop.before} 位里有 {funnel.drop.after} 位走到下一步。</span></p>}
      </>}
    </div>
    <div className='ins-speed'>
      <div className='ops-section-heading'><h2>跟进速度</h2></div>
      <div className='ins-metric'><b>{speed.median_ms==null?'暂无':span(speed.median_ms)}</b><span>{speed.median_ms==null?`近 ${speed.days} 天还没有发出的私信`:`从发现到发出第一条私信，${speed.measured} 位客户的中位数`}</span></div>
      <div className='ins-metric'><b className={speed.waiting?'is-warn':''}>{speed.waiting}</b><span>位客户超过 24 小时还没联系{speed.waiting_drafted?`，其中 ${speed.waiting_drafted} 位的私信已写好，等你审核`:''}</span></div>
      {speed.examples.length>0&&<ul className='ins-wait'>{speed.examples.map(e=><li key={e.id}><a href={e.href}>{e.username}</a><span>等了 {span(e.waited_ms)}{e.drafted?' · 私信待审核':''}</span></li>)}</ul>}
    </div>
  </section>;
}
function OperationsWorkspace({openCategory,history=false}) {
  const operations = d.operations;
  const allAttention = operations?.attention ?? [];
  const attention = allAttention.filter(item=>item.kind==='account');
  const historical = allAttention.filter(item=>item.kind==='run');
  const activity = (operations?.activity ?? []).filter(item=>history||item.status==='RUNNING');
  const upcoming = operations?.upcoming ?? [];
  const activeUpcoming = upcoming.filter(item=>history?item.status!=='paused':item.status==='running');
  const pausedUpcoming = upcoming.filter(item=>item.status==='paused');
  const queues = [...d.queue].filter(q=>q.count>0).sort((a,b)=>['handoff','appointments','replies','outreach','content','publish','send'].indexOf(a.id)-['handoff','appointments','replies','outreach','content','publish','send'].indexOf(b.id));
  const pending = d.pending_total;
  const hasAttention = attention.length > 0 || pending > 0;
  const soleQueue = pending===1 ? queues.find(category=>category.count===1) : null;
  const primaryHref=attention.length===1?attention[0].href:attention.length>1?business('/accounts'):soleQueue?.items[0]?.href||'#attention';
  const primaryLabel=attention.length===1?'查看账号':attention.length>1?'查看账号问题':soleQueue?queueActions[soleQueue.id]||'查看事项':'处理待办';
  const scheduler = operations?.scheduler_enabled;
  const runState = {PENDING:'等待执行',RUNNING:'执行中',SUCCEEDED:'已完成',FAILED:'失败',CANCELLED:'已取消',PAUSED:'已暂停',SKIPPED:'已跳过'};
  const nextState = {pending:'等待执行',running:'执行中',scheduled:'已排期',paused:'已暂停',due:'待执行',invalid:'需检查配置'};
  return <div className='ops-workspace'>
    {!history&&<section className={`ops-attention ${hasAttention?'has-work':''}`} aria-labelledby='ops-attention-title'>
      <div className='ops-attention-heading rv-greeting'>
        <Rovi state={attention.length?'alert':activity.some(item=>item.status==='RUNNING')?'working':hasAttention?'idle':'success'} className='rv-greeting-pet' still={false}/>
        <div><h2 id='ops-attention-title'>{greeting()}，{hasAttention?`有 ${attention.length+pending} 件事需要你处理`:'今天没有需要你处理的事'}</h2><p>{attention.length ? `${attention.length} 个账号需要检查登录状态${pending ? `，另有 ${pending} 项业务待办` : ''}。` : pending ? '我按类型排好了，先处理最急的。' : '有新的审批或异常，我会放在这里。'}</p></div>
        {hasAttention&&<a className='ops-primary-action' href={primaryHref} onClick={()=>{if(primaryHref==='#attention')openCategory('all')}}>{primaryLabel}<ArrowUpRight size={16}/></a>}
      </div>
      {attention.length>0&&<div className='ops-issues'>{attention.slice(0,2).map(item=><a className='ops-issue' key={item.id} href={item.href}><AlertCircle size={17}/><div><strong>{item.title}</strong><p>{item.detail}</p></div><ChevronRight size={16}/></a>)}{attention.length>2&&<a className='ops-text-link' href={business('/accounts')}>查看其他账号问题<ArrowUpRight size={14}/></a>}</div>}
      {queues.length>0&&<div className='ops-queue-list'>{[{title:'客户跟进',ids:['handoff','appointments','replies','outreach','send']},{title:'内容审核与发布',ids:['content','publish']}].map(group=>{const groupQueues=queues.filter(category=>group.ids.includes(category.id));return groupQueues.length>0&&<div className='ops-queue-group' key={group.title}><h3>{group.title}</h3>{groupQueues.map(category=>{const Icon=queueIcons[category.id]||Inbox;const item=category.count===1?category.items[0]:null;const body=<><Icon size={17}/><span className='ops-queue-name'>{category.title}{!item&&<b>{category.count}</b>}</span><span className='ops-queue-preview'>{item?<><strong>{item.title}</strong><small>{[item.account_name,item.detail].filter(Boolean).join(' · ')||'所属账号未记录'}</small></>:category.items.slice(0,2).map(row=>row.title).join('、')||category.description}</span><span className='ops-row-action'>{item?queueActions[category.id]||'查看事项':`查看 ${category.count} 项`}<ArrowUpRight size={14}/></span></>;return item?<a className='ops-queue-row' key={category.id} href={item.href}>{body}</a>:<button className='ops-queue-row' key={category.id} onClick={()=>openCategory(category.id)}>{body}</button>})}</div>})}</div>}
      {history&&historical.length>0&&<a className='ops-text-link' href='#history'>{historical.length} 项历史执行需检查<ArrowUpRight size={14}/></a>}
    </section>}
    {!history&&<Insights data={d.insights}/>}
    <div className='ops-body'>
      <section className='ops-progress' aria-labelledby='ops-progress-title'>
        <div className='ops-section-heading'><h2 id='ops-progress-title'>{history?'执行历史':'当前工作'}</h2><span className='ops-heading-links'>{!history&&<a className='ops-text-link' href={business('/operations')}>经营目标<ArrowUpRight size={14}/></a>}<a className='ops-text-link' href={history?business('/system'):'#history'}>{history?'查看全部执行记录':'运行记录'}<ArrowUpRight size={14}/></a></span></div>
        {!history&&operations?.today&&<div className='ops-daily-line'><span>今日产出 · {operations.today.date.slice(5).replace('-','/')}</span><a href={business('/leads')}><strong>{operations.today.leads_created}</strong> 条新增线索</a><a href={business('/content')}><strong>{operations.today.content_created}</strong> 条新建内容</a><a href={business('/content?view=published')}><strong>{operations.today.published}</strong> 篇已发布</a></div>}
        <div className='ops-history-heading'><h3>{history?'最近执行':'正在执行'}</h3>{activity.length>0&&<span>最近一次 {date(activity[0].at)}</span>}</div>
        {activity.length ? <ol className='ops-activity'>{activity.slice(0,history?20:4).map(item=>{
          const Icon=item.has_problem?AlertCircle:item.status==='RUNNING'?RoviWorking:item.status==='FAILED'?AlertCircle:item.status==='SUCCEEDED'?CheckCircle2:Circle;
          return <li key={item.id} className={!item.summary?'is-no-summary':''}><div className='ops-activity-link'><div className={`ops-run-symbol is-${item.status.toLowerCase()}`}><Icon size={17}/></div><div className='ops-activity-content'><div className='ops-activity-title'><h3><a href={item.href}>{item.title}</a></h3><span className={`ops-run-status is-${item.status.toLowerCase()}`}>{item.has_problem&&item.status==='SUCCEEDED'?'已结束 · 需检查':runState[item.status]||'已结束'}</span></div><p>{item.summary||'未记录产出摘要'}</p><div className='ops-activity-meta'><time dateTime={item.at}>{date(item.at)}</time>{duration(item.duration_ms)&&<span>耗时 {duration(item.duration_ms)}</span>}</div><div className='ops-result-actions'>{item.business_link&&<a href={item.business_link.href}>{item.business_link.label}<ArrowUpRight size={13}/></a>}<a href={item.href}>执行详情<ChevronRight size={13}/></a></div></div></div></li>;
        })}</ol> : <div className='ops-empty rv-empty'><Rovi state={operations?'sleeping':'waiting'} className='rv-empty-pet'/><p>{operations?(history?'暂无执行记录':'Rovi 现在没有在执行任务'):'运营进展暂未载入'}</p><a className='ops-text-link' href={business('/system')}>查看系统记录<ArrowUpRight size={14}/></a></div>}
      </section>
      <aside className='ops-plan' aria-labelledby='ops-plan-title'>
        <div className='ops-section-heading'><h2 id='ops-plan-title'>{history?'已安排的工作':'执行状态'}</h2><a className='ops-text-link' href={business('/workers')}>安排工作<Plus size={14}/></a></div>
        <div className={`ops-scheduler ${scheduler===false?'is-paused':''}`}><span className='ops-scheduler-indicator'/><strong>{scheduler===true?'自动执行已开启':scheduler===false?'自动执行已暂停':'自动执行状态待确认'}</strong><p>{scheduler===false?'已保存的排期不会自动启动，手动任务仍可执行。':scheduler===true?'系统将按已配置的排期执行任务。':'进入设置检查调度状态。'}</p></div>
        {activeUpcoming.length ? <ol className='ops-upcoming'>{activeUpcoming.slice(0,history?100:4).map(item=><li key={item.id}><a href={item.href}><div className='ops-upcoming-state'><span className={`ops-plan-state is-${item.status}`}>{nextState[item.status]||'已配置'}</span>{item.at&&<time dateTime={item.at}>{date(item.at)}</time>}</div><h3>{item.title}</h3><p>{item.detail}</p></a></li>)}</ol> : <div className='ops-empty'><p>{operations?(pausedUpcoming.length?'暂无正在执行的任务。':'暂无正在执行或已排期的任务。'):'工作安排暂未载入。'}</p></div>}
        {history&&pausedUpcoming.length>0&&<details className='ops-paused-plans'><summary>已暂停排期<span>{pausedUpcoming.length}</span><ChevronRight size={14}/></summary><ol className='ops-upcoming'>{pausedUpcoming.map(item=><li key={item.id}><a href={item.href}><h3>{item.title}</h3><p>{item.detail.split(' · ')[0]}</p></a></li>)}</ol></details>}
        <a className='ops-plan-settings ops-text-link' href={business('/system')+'#schedule'}>管理排期与运行设置<ArrowUpRight size={14}/></a>
        {history&&<details className='ops-goals'><summary>经营目标<span>{d.goals.length}</span><ChevronRight size={15}/></summary><div>{d.goals.slice(0,5).map(goal=><a key={goal.id} href={business('/operations')}><span>{goal.text}</span><ChevronRight size={14}/></a>)}{!d.goals.length&&<p>暂无经营目标。</p>}<a className='ops-text-link' href={business('/operations')}>管理经营目标<ArrowUpRight size={14}/></a></div></details>}
      </aside>
    </div>
  </div>;
}

function App(){const [,setDataVersion]=useState(0);useEffect(()=>{refreshData=async()=>{try{const r=await fetch('/api/workspace'+location.search,{credentials:'same-origin',cache:'no-store'});if(r.ok){d=await r.json();setDataVersion(v=>v+1)}}catch{}};return()=>{refreshData=()=>{}}},[]);useEffect(()=>{let stopped=false,busy=false;const timer=setInterval(async()=>{if(document.hidden||busy)return;busy=true;try{const r=await fetch('/api/workspace'+location.search,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});if(r.ok){const next=await r.json();if(!stopped){d=next;setDataVersion(v=>v+1)}}}catch{}finally{busy=false}},30000);return()=>{stopped=true;clearInterval(timer)}},[]);const [page,setPage]=useState((location.hash==='#exceptions'?'attention':location.hash.slice(1))||'workspace');const [query,setQuery]=useState('');const [filter,setFilter]=useState('all');const [selected,setSelected]=useState(null);const [dark,setDark]=useState(document.cookie.includes('st_theme=dark'));useEffect(()=>{const f=()=>{setPage((location.hash==='#exceptions'?'attention':location.hash.slice(1))||'workspace');setQuery('');setSelected(null)};addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f)},[]);useEffect(()=>{document.documentElement.classList.toggle('dark',dark);document.documentElement.dataset.theme=dark?'dark':'light';document.cookie='st_theme='+(dark?'dark':'light')+';path=/;max-age=31536000;SameSite=Lax'},[dark]);const posts=d.posts.filter(p=>(title(p)+' '+(p.body||'')).toLowerCase().includes(query.toLowerCase()));
const postCards=list=><div className='grid gap-5 xl:grid-cols-2'>{list.map(p=><Card key={p.id} className='gap-0 overflow-hidden py-0 shadow-none'><div className='border-b bg-muted/45 p-6'><div className='mb-5 flex items-center justify-between'><span className='flex items-center gap-2 text-xs text-muted-foreground'><FileText size={14}/>图文草稿</span><Status value={p.status}/></div><h3 className='text-lg font-semibold leading-7'>{title(p)}</h3><p className='mt-3 line-clamp-4 text-sm leading-7 text-muted-foreground'>{p.body||'文案尚未生成，保留原记录状态。'}</p></div><CardContent className='flex items-center justify-between gap-3 p-5'><span className='flex items-center gap-2 text-xs text-muted-foreground'><ImageOff size={15}/>{p.image_count?`${p.image_count} 张图片`:'尚未附图'}</span><span className='text-xs text-muted-foreground'>更新于 {date(p.updated_at)}</span></CardContent><CardFooter className='justify-between border-t px-5 py-4'><span className='text-xs text-muted-foreground'>{d.accounts.find(a=>a.id===p.account_id)?.nickname||'关联账号已归档或不可用'}</span><Button variant='outline' size='sm' onClick={()=>setSelected({kind:'post',...p})}>查看内容<ArrowUpRight/></Button></CardFooter></Card>)}</div>;
const accounts=<div className='space-y-5'>{d.accounts.map(a=><div key={a.id} className='flex items-center gap-3'><Avatar className='size-10 rounded-lg'><AvatarImage src={a.avatar_url} alt={a.nickname}/><AvatarFallback className='rounded-lg'><Users size={18}/></AvatarFallback></Avatar><div className='min-w-0 flex-1'><p className='truncate text-sm font-medium'>{a.nickname}</p><p className='text-xs text-muted-foreground'>{a.site==='rednote'?'Rednote':'小红书'} · {a.salesperson_name||'未指定负责人'}</p></div></div>)}</div>;
return <SidebarProvider><div dangerouslySetInnerHTML={{__html:brand+ROVI_DEFS}}/><Nav page={page}/><SidebarInset className='min-w-0'><header className='workspace-topbar'><div className='workspace-heading'><SidebarTrigger aria-label='展开或收起导航'/><h1 className='topbar-title'>{pages[page]||'工作台'}</h1></div><div className='topbar-right'>{d.provider_mode==='simulation'&&<span className='mode-pill mode-simulation' title='这里的线索、笔记和评论都是演示用的样例，不是真实客户'>演示数据</span>}<form className='search' method='get' action='/leads' role='search'><Search aria-hidden='true'/><input name='q' placeholder='搜索线索、用户、车型' aria-label='搜索'/><input type='hidden' name='dealer' value={d.dealer.id}/></form><label className='store-pill'><select className='store-select' aria-label='选择门店' value={d.dealer.id} onChange={e=>{location.href='/workspace?dealer='+encodeURIComponent(e.target.value)+'#'+page}}>{d.dealers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><Button variant='ghost' size='icon' aria-label={dark?'切换浅色':'切换深色'} onClick={()=>setDark(!dark)}>{dark?<Sun/>:<Moon/>}</Button></div></header><main className='workspace-content'>{['none','manual'].includes(d.provider_mode)&&<p role='status' className='mb-4 rounded-lg border p-3 text-sm'>小红书服务尚未连接。<a className='ml-2 underline' href={business('/accounts')}>检查账号连接</a></p>}
<div className={page==='workspace'?'hidden':'mb-6 flex flex-wrap gap-2'}>{(page==='workspace'?[['安排工作','/workers'],['经营目标','/operations'],['客户线索','/leads'],['客户对话','/conversations']]:['attention','history'].includes(page)?[]:page==='resources'?[['添加或管理账号','/accounts'],['门店设置','/setup']]:page==='vehicles'?[['新增、编辑或导入车型','/vehicles']]:page==='automation'?[['管理 Worker 与任务','/workers']]:[['编辑与管理内容','/content']]).map(([label,path])=><Button key={path} variant='outline' size='sm' asChild><a href={business(path)}>{({ '/workers': <Workflow size={15}/>, '/operations': <Workflow size={15}/>, '/leads': <Users size={15}/>, '/conversations': <MessageSquare size={15}/>, '/accounts': <Users size={15}/>, '/vehicles': <Car size={15}/>, '/setup': <ShieldCheck size={15}/>, '/content': <FileText size={15}/> })[path]}{label}</a></Button>)}</div>{page==='workspace'&&<OperationsWorkspace openCategory={category=>{setFilter(category);location.hash='attention'}}/>}
{page==='history'&&<OperationsWorkspace history openCategory={()=>{location.hash='attention'}}/>}
{page==='attention'&&<Triage filter={filter} setFilter={setFilter} query={query} setQuery={setQuery}/>}
{page==='records'&&<Card className='shadow-none'><CardHeader><CardTitle>内容记录</CardTitle><CardDescription>共 {d.post_counts.reduce((n,x)=>n+x.count,0)} 条记录；本页载入 {d.posts.length} 条近期及待审批内容。</CardDescription><Input className='mt-4 max-w-sm' placeholder='搜索标题或正文…' aria-label='搜索内容记录' value={query} onChange={e=>setQuery(e.target.value)}/></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>内容</TableHead><TableHead>状态</TableHead><TableHead>更新时间</TableHead><TableHead className='text-right'>详情</TableHead></TableRow></TableHeader><TableBody>{posts.map(p=><TableRow key={p.id}><TableCell className='min-w-56 font-medium'>{title(p)}</TableCell><TableCell><Status value={p.status}/></TableCell><TableCell className='whitespace-nowrap text-muted-foreground'>{date(p.updated_at)}</TableCell><TableCell className='text-right'><Button variant='ghost' size='sm' onClick={()=>setSelected({kind:'post',...p})}>查看</Button></TableCell></TableRow>)}</TableBody></Table>{!posts.length&&<Empty text='没有匹配的内容' detail='请尝试其他关键词。'/>}</CardContent></Card>}
{page==='vehicles'&&<>{d.vehicles.length ? <div className='grid gap-5 md:grid-cols-2'>{d.vehicles.map(v=><Card key={v.id} className='shadow-none'><CardHeader><CardTitle>{v.brand_zh} {v.model_zh}</CardTitle><CardDescription>{v.model_year} · {v.trim}</CardDescription></CardHeader><CardFooter><Button asChild variant='outline'><a href={business('/vehicles/'+v.id)}>查看与编辑车型</a></Button></CardFooter></Card>)}</div> : <Empty text='建立你的车型参考库' detail='当前门店所属组暂无在用车型。添加车型事实和多角度实拍图后，智能体可以据此准备车型介绍、政策解读和用车场景内容。' icon={Car}/>}<div className='mt-6 grid gap-4 md:grid-cols-3'>{[['车型事实','车型、年款、版本、配置与有效政策。'],['多角度参考图','外观、前后侧面、座舱和细节素材。'],['生成时引用','供图片与文案任务共享，保持车辆外观和事实一致。']].map(([t,b])=><div key={t} className='px-2 py-4'><h3 className='text-sm font-medium'>{t}</h3><p className='mt-2 text-sm leading-6 text-muted-foreground'>{b}</p></div>)}</div><p className='mt-4 text-xs text-muted-foreground'>进入车型管理维护资料与图片；查看资料不会触发内容生成。</p></>}
{page==='resources'&&<><div className='grid gap-5 md:grid-cols-2 xl:grid-cols-3'>{d.accounts.map(a=><Card key={a.id} className='shadow-none'><CardHeader><div className='mb-4 flex items-center justify-between'><Avatar className='size-12 rounded-xl'><AvatarImage src={a.avatar_url} alt={a.nickname}/><AvatarFallback className='rounded-xl'><Users/></AvatarFallback></Avatar><Badge variant='secondary'>{a.site==='rednote'?'Rednote':'小红书'}</Badge></div><CardTitle>{a.nickname}</CardTitle><CardDescription>负责人：{a.salesperson_name||'未指定'}</CardDescription></CardHeader><CardContent className='border-t pt-5 text-xs leading-6 text-muted-foreground'>上次核验：{date(a.auth_checked_at)}<br/>登录状态为上次检测记录；可进入账号页检测连接。</CardContent></Card>)}</div><Card className='mt-6 shadow-none'><CardHeader><CardTitle>{d.dealer.name}</CardTitle><CardDescription>{d.dealer.city} · {d.dealer.address||'地址未填写'}</CardDescription></CardHeader></Card></>}
{page==='automation'&&<div className='grid gap-5 md:grid-cols-2'>{d.workers.map(w=><Card key={w.id} className='shadow-none'><CardHeader><div className='flex items-center justify-between'><Workflow className='mb-4 text-muted-foreground'/><Status value={w.status}/></div><CardTitle>{w.name}</CardTitle><CardDescription>独立执行分工 · 账号作为共享资源</CardDescription></CardHeader><CardContent className='text-sm leading-7 text-muted-foreground'>展示已保存的 Worker 配置；进入管理页可安排任务、修改分工和账号授权。</CardContent></Card>)}</div>}
</main></SidebarInset><Sheet open={!!selected} onOpenChange={o=>!o&&setSelected(null)}><SheetContent className='w-full overflow-y-auto sm:max-w-xl'><SheetHeader className='border-b p-6'><SheetTitle className='pr-6 text-xl leading-8'>{selected?.kind==='post'?title(selected):selected?.text}</SheetTitle><SheetDescription>已保存的{selected?.kind==='post'?'内容':'目标'}</SheetDescription></SheetHeader><div className='space-y-6 p-6'>{selected?.kind==='post'?<><div className='flex items-center gap-3'><Status value={selected.status}/><span className='text-xs text-muted-foreground'>更新于 {date(selected.updated_at)}</span></div><p className='whitespace-pre-wrap text-sm leading-8'>{selected.body||'正文尚未生成。'}</p><Separator/><Button asChild><a href={business('/content/posts/'+selected.id)}>编辑与审核<ArrowUpRight/></a></Button><p className='text-xs leading-6 text-muted-foreground'>审核通过后，可在内容详情中发布。</p></>:<><Button asChild variant='outline'><a href={business('/operations')}>管理经营目标</a></Button><h3 className='font-medium'>近期执行记录</h3>{d.runs.filter(r=>r.goal_id===selected?.id).map(r=><div key={r.id} className='flex items-center justify-between border-b pb-4 text-sm'><span>{workflows[r.workflow]||'工作执行'}<small className='mt-1 block text-muted-foreground'>{date(r.started_at)}</small></span><Status value={r.status}/></div>)}{!d.runs.some(r=>r.goal_id===selected?.id)&&<p className='text-sm text-muted-foreground'>本页未载入该目标的近期执行记录。</p>}</>}</div></SheetContent></Sheet></SidebarProvider>}
function RoviWorking(){return <Rovi state='working' tiny still={false} className='rv-run-icon'/>}
function Empty({text,detail}){return <div className='flex flex-col items-center rounded-xl border border-dashed px-6 py-16 text-center'><Rovi className='rv-studio-empty-pet'/><h2 className='text-lg font-semibold'>{text}</h2><p className='mt-3 max-w-lg text-sm leading-7 text-muted-foreground'>{detail}</p></div>}
const root=createRoot(document.getElementById('root'));
const initialData=document.getElementById('workspace-initial-data');
if(initialData){d=JSON.parse(initialData.textContent);root.render(<App/>)}else{root.render(<div role='status' className='p-10 text-sm text-muted-foreground'>正在加载门店工作台…</div>)}
async function load(){
 try {
  const res=await fetch('/api/workspace'+location.search,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(res.status===401){location.href='/login?next='+encodeURIComponent(location.pathname+location.search+location.hash);return;}
  if(!res.ok)throw new Error('暂时无法读取门店数据（'+res.status+'）');
  d=await res.json(); root.render(<App/>);
 } catch(error){root.render(<div role='alert' className='space-y-4 p-10'><h1 className='text-xl font-semibold'>工作台加载失败</h1><p className='text-sm text-muted-foreground'>{error.name==='TimeoutError'?'连接超时，请重试。':error.message}</p><Button onClick={load}>重新加载</Button><a className='ml-4 underline' href='/operations'>打开经营管理</a></div>);}
}
if(!initialData)load();
