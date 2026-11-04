import { pollHistory, restoreHistoryFocus, visibleRunRows } from './history-state.ts';
import { NAV_ICON } from '../../src/server/navigation-icons.ts';
import { NAV_GROUPS, NAV_ACTIVE, NAV_TITLE } from '../../src/server/nav-model.ts';
import '../../src/server/function-icons.js';
import React,{useState,useEffect,useLayoutEffect,useRef} from 'react';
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
const workflows={goal_execution:'经营目标执行',worker_manual_task:'分工任务',reply_processing:'回复处理',content_publishing:'内容发布流程',signal_processing:'线索发现'};
const title=p=>p.title||(p.topic||'').replace(/^[a-z_]+:[a-z_]+:/,'')||'待生成内容';
const date=t=>t?new Date(t).toLocaleString('zh-CN',{timeZone:d?.timezone||'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'未记录';
const count=s=>d.post_counts.find(x=>x.status===s)?.count||0;
const outreach=()=>d.outreach_counts.find(x=>x.status==='READY_FOR_REVIEW')?.count||0;
const pages={history:'运行记录',workspace:'工作台',records:'内容记录',vehicles:'车型资料',resources:'账号',automation:'执行分工'};
function Status({value}){return <Badge variant='outline' className={value==='IN_REVIEW'?'status-review':value==='SUCCEEDED'?'status-success':''}>{labels[value]||value}</Badge>}
function NavigationIcon({icon}){return <svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='1.5' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true' dangerouslySetInnerHTML={{__html:NAV_ICON[icon]||NAV_ICON.accounts}}/>}
function Nav({page}){const {setOpenMobile,state}=useSidebar(); useLayoutEffect(()=>{const nav=document.querySelector('[data-slot=sidebar-content]');if(!nav)return;try{nav.scrollTop=Number(sessionStorage.getItem('st_nav_scroll'))||0}catch{} const save=()=>{try{sessionStorage.setItem('st_nav_scroll',String(nav.scrollTop))}catch{}};nav.addEventListener('scroll',save);nav.addEventListener('click',save,true);window.addEventListener('pagehide',save);return()=>{nav.removeEventListener('scroll',save);nav.removeEventListener('click',save,true);window.removeEventListener('pagehide',save)}},[]);
 const link=(item)=>{const local=item.path==='/workspace';const url=local?'#'+item.hash:business(item.path);const active=NAV_ACTIVE[page]===item.key;const q=Object.fromEntries(d.queue.map(c=>[c.id,c.count]));const count=item.key==='conversations'?(q.outreach||0)+(q.send||0)+(q.replies||0)+(q.handoff||0)+(q.failed||0)+(q.uncertain||0):item.key==='content'?(q.content||0)+(q.publish||0):item.key==='leads'?(q.appointments||0):0;return <SidebarMenuItem key={item.key}><SidebarMenuButton asChild isActive={active} tooltip={item.label}><a href={url} aria-label={item.label} aria-current={active?'page':undefined} onClick={()=>setOpenMobile(false)}><NavigationIcon icon={item.icon}/><span>{item.label}</span></a></SidebarMenuButton>{count>0&&<SidebarMenuBadge title={item.key==='leads'?'待确认预约项':item.key==='conversations'?'当前对话待办项':'当前内容待办项'}>{count}</SidebarMenuBadge>}</SidebarMenuItem>};
 return <Sidebar collapsible='icon' variant='inset'><SidebarHeader><a href='#workspace' className='brand flex items-center gap-3 p-2'><svg width='25' height='32'><use href='#st-mark'/></svg><span className='group-data-[collapsible=icon]:hidden'><b className='text-base'>驭客 Steer</b><small className='block text-muted-foreground'>智能运营工作空间</small></span></a></SidebarHeader><SidebarContent>{NAV_GROUPS.map(group=><SidebarGroup key={group.label}><SidebarGroupLabel>{group.label}</SidebarGroupLabel><SidebarMenu>{group.items.map(link)}</SidebarMenu></SidebarGroup>)}</SidebarContent><SidebarFooter><div className='nav-store group-data-[collapsible=icon]:hidden'>{d.dealer.name}</div><div className='nav-account'><a href='/logout' aria-label='退出登录' title='退出登录'><NavigationIcon url='/accounts'/></a></div></SidebarFooter></Sidebar>}
const queueActions = {content:'审核内容',outreach:'审核私信',replies:'审核回复',handoff:'查看对话',appointments:'确认预约',publish:'查看内容',send:'查看私信',failed:'处理发送失败',uncertain:'核对消息'};
const queueIcons = {content:FileText,outreach:Send,replies:MessageSquare,handoff:Headphones,appointments:CalendarClock,publish:FileText,send:Send,failed:MessageSquare,uncertain:Headphones};
function duration(ms) {
  if (ms == null) return null;
  if (ms < 1000) return '不足 1 秒';
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds} 秒` : seconds < 3600 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${Math.floor(seconds / 3600)} 小时 ${Math.floor(seconds % 3600 / 60)} 分`;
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
      <div className='ins-metric'><b className={speed.waiting?'is-warn':''}>{speed.waiting}</b><span>位客户超过 24 小时还没联系{speed.waiting_drafted?d.automatic_messaging ? `，其中 ${speed.waiting_drafted} 位有未发送记录` : `，其中 ${speed.waiting_drafted} 位的私信已写好，等你审核`:''}</span></div>
      {speed.examples.length>0&&<ul className='ins-wait'>{speed.examples.map(e=><li key={e.id}><a href={e.href}>{e.username}</a><span>等了 {span(e.waited_ms)}{e.drafted?(d.automatic_messaging?' · 尚未发送':' · 私信待审核'):''}</span></li>)}</ul>}
    </div>
  </section>;
}
function RunStatus({item}) {
  return <span className={`ops-run-status is-${item.status.toLowerCase()}`}>{item.outcome_label||'结果未记录'}</span>;
}

function RunRow({item, controls, titleRef}) {
  const Icon=item.has_problem?AlertCircle:item.status==='RUNNING'?RoviWorking:item.status==='FAILED'?AlertCircle:item.status==='SUCCEEDED'?CheckCircle2:Circle;
  return <li className={!item.summary?'is-no-summary':''} data-history-run={controls?item.id:undefined}>
    <div className='ops-activity-link'>
      <div className={`ops-run-symbol is-${item.status.toLowerCase()}`}><Icon size={17} aria-hidden='true'/></div>
      <div className='ops-activity-content'>
        <div className='ops-activity-title'>
          <h3><a ref={titleRef} href={item.href}>{item.title}</a></h3>
          {controls?<div className='history-run-tools'><RunStatus item={item}/>{controls.action}</div>:<RunStatus item={item}/>}
        </div>
        {controls?.feedback}
        <p>{item.summary||'没有记录新的业务产出，请查看执行详情。'}</p>
        {item.problem&&<details><summary>原因与处理建议</summary><p>{item.problem}</p></details>}
        <div className='ops-activity-meta'>
          <time dateTime={item.started_at||item.at}>开始 {date(item.started_at||item.at)}</time>
          {item.finished_at&&<time dateTime={item.finished_at}>结束 {date(item.finished_at)}</time>}
          {duration(item.duration_ms)&&<span>耗时 {duration(item.duration_ms)}</span>}
        </div>
        <div className='ops-result-actions'><a href={item.next_action?.href||item.href}>下一步：{item.next_action?.label||'查看执行记录'}<ArrowUpRight size={13} aria-hidden='true'/></a></div>
      </div>
    </div>
  </li>;
}

function HistoryRun({item, refresh}) {
  const [confirm,setConfirm]=useState(false);
  const [request,setRequest]=useState({state:'idle'});
  const trigger=useRef(null);
  const keep=useRef(null);
  const runTitle=useRef(null);
  const busy=useRef(false);
  const mounted=useRef(false);
  const panelId=React.useId();
  const canCancel=item.cancellation?.supported && item.cancellation.can_cancel;
  const pending=item.status==='RUNNING' && !!item.cancellation?.requested_at;
  const submitting=request.state==='sending';
  const accepted=request.state==='accepted';
  const showConfirm=confirm && canCancel && !submitting && !accepted;
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[]);
  useLayoutEffect(()=>{
    if (showConfirm) keep.current?.focus();
    else if (confirm) setConfirm(false);
  },[showConfirm,confirm]);

  async function cancel() {
    if (!canCancel || busy.current) return;
    busy.current=true;
    runTitle.current?.focus({preventScroll:true});
    setRequest({state:'sending'});
    try {
      const response=await fetch('/api/workflow-runs/'+encodeURIComponent(item.id)+'/cancel',{
        method:'POST', credentials:'same-origin', signal:AbortSignal.timeout(15000),
        headers:{'content-type':'application/json','x-console-request':'1'},
        body:JSON.stringify({reason:'运营取消'}),
      });
      const data=await response.json();
      if (!response.ok) throw new Error(data.error?.message||'操作未完成，请稍后再试。');
      if (mounted.current) setRequest({state:'accepted',pending:response.status===202 && !!data.cancellation?.requested_at});
    } catch(error) {
      if (mounted.current) setRequest({state:'error',message:error.name==='Error'?error.message:'未能确认请求结果，正在重新读取记录。'});
    } finally {
      busy.current=false;
      if (mounted.current) refresh(true);
    }
  }

  const message=submitting?'正在提交取消请求…'
    : pending || (canCancel && accepted && request.pending)?'取消请求已提交。Rovi 将在可安全停止时结束本次执行。'
    : canCancel && accepted?'取消请求已提交，正在更新执行记录。'
    : '';
  return <RunRow item={item} titleRef={runTitle} controls={{
    action:canCancel && !accepted && <button ref={trigger} className='history-button history-cancel' type='button' disabled={submitting}
      aria-label={`取消任务：${item.title}`} aria-expanded={showConfirm} aria-controls={showConfirm?panelId:undefined}
      onClick={()=>setConfirm(true)}>取消任务</button>,
    feedback:<>
      {showConfirm&&<div className='history-confirm' id={panelId} role='group' aria-label={`确认取消：${item.title}`} onKeyDown={e=>{
        if(e.key==='Escape'){e.stopPropagation();setConfirm(false);trigger.current?.focus()}
      }}>
        <p>确认取消本次执行？已经完成的操作会保留。</p>
        <div>
          <button ref={keep} className='history-button' type='button' onClick={()=>{setConfirm(false);trigger.current?.focus()}}>保留任务</button>
          <button className='history-button history-cancel' type='button' onClick={cancel}>确认取消</button>
        </div>
      </div>}
      <div className='history-run-feedback' role='status'>{message}</div>
      {request.state==='error'&&!pending&&item.status!=='CANCELLED'&&<p className='history-error' role='alert'>取消请求未确认：{request.message}</p>}
    </>,
  }}/>;
}

const historyFilters=[
  ['business_type','业务类型',[['prospecting','寻客'],['content','内容'],['research','研究'],['operations','其他运营']]],
  ['outcome','业务结果',[['completed','已完成'],['partial','部分完成'],['blocked','受阻'],['failed','失败'],['running','执行中'],['pending','等待执行'],['cancelled','已取消']]],
  ['needs_attention','需要处理',[['1','需要处理'],['0','无需处理']]],
];
class HistoryFocusBoundary extends React.Component {
  root=React.createRef();

  getSnapshotBeforeUpdate() {
    const previous=document.activeElement;
    if (!this.root.current?.contains(previous)) return null;
    return {previous,row:previous.closest('[data-history-run]')};
  }

  componentDidUpdate(_props,_state,snapshot) {
    if (!snapshot) return;
    restoreHistoryFocus(snapshot.previous,document.activeElement,document.body,
      ()=>snapshot.row?.isConnected && snapshot.row.querySelector('h3 a') || this.props.heading.current,
      target=>target.focus({preventScroll:true}));
  }

  render() { return <div ref={this.root}>{this.props.children}</div>; }
}

function HistoryResults({query,changeHistory,heading}) {
  const [{data,error},setSnapshot]=useState({data:null,error:false});
  const poller=useRef(null);
  useEffect(()=>{
    const controller=pollHistory({
      load:async signal=>{
        const response=await fetch('/api/business-history?'+query,{
          credentials:'same-origin',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(15000)]),
        });
        if (!response.ok) throw new Error('History unavailable');
        return response.json();
      },
      update:setSnapshot,
      visible:()=>!document.hidden,
    });
    poller.current=controller;
    const onFocus=()=>void controller.refresh();
    window.addEventListener('focus',onFocus);
    document.addEventListener('visibilitychange',controller.onVisibility);
    return ()=>{
      poller.current=null;
      controller.stop();
      window.removeEventListener('focus',onFocus);
      document.removeEventListener('visibilitychange',controller.onVisibility);
    };
  },[query]);
  const refresh=replace=>poller.current?.refresh(replace);
  const first=data?.items.length?data.offset+1:0;
  const last=data?data.offset+data.items.length:0;
  return <HistoryFocusBoundary heading={heading}>
    <div className='history-toolbar'>
      <p role='status'>{data?`共 ${data.total} 次执行`:error?'记录暂未载入':'正在载入记录…'}</p>
      {data && (data.total>data.limit || data.offset>0) && <nav aria-label='执行记录分页'>
        <span>{first ? `${first}–${last}` : '本页无记录'}</span>
        <button className='history-button' type='button' disabled={!data.offset} onClick={()=>changeHistory('offset',String(Math.max(0,data.offset-data.limit)))}>上一页</button>
        <button className='history-button' type='button' disabled={data.offset+data.limit>=data.total} onClick={()=>changeHistory('offset',String(data.offset+data.limit))}>下一页</button>
      </nav>}
    </div>
    {error&&<div className='history-load-error'>
      <p role='alert'>{data?'暂时无法更新，仍显示上次载入的记录。':'无法载入记录，请检查筛选条件或重试。'}</p>
      <button type='button' className='history-button' onClick={()=>refresh()}>重试</button>
    </div>}
    {data?.items.length>0 && <ol className='ops-activity'>{data.items.map(item=><HistoryRun key={item.id} item={item} refresh={refresh}/>)}</ol>}
    {data?.items.length===0 && <p className='ops-empty'>没有符合当前筛选条件的执行记录。</p>}
  </HistoryFocusBoundary>;
}

function HistoryWorkspace({dealerId}) {
  const [query,setQuery]=useState(()=>new URLSearchParams(location.search));
  const heading=useRef(null);
  const changeHistory=(key,value)=>{
    const next=new URLSearchParams(query);
    if(value && (key!=='offset'||value!=='0')) next.set(key,value);
    else next.delete(key);
    if(key!=='offset') next.delete('offset');
    setQuery(next);
    window.history.replaceState(null,'',location.pathname+(next.size?'?'+next:'')+'#history');
  };
  const requestQuery=new URLSearchParams(query);
  requestQuery.set('dealer_id',dealerId);
  return <section className='ops-workspace history-workspace' aria-labelledby='history-title'>
    <div className='ops-section-heading history-heading'>
      <h2 id='history-title' ref={heading} tabIndex={-1}>执行历史</h2>
      <nav aria-label='执行管理'>
        {[['管理排期',business('/system')+'#schedule'],['经营目标',business('/operations')],['执行分工',business('/workers')],['系统记录',business('/system')]].map(([label,href])=>
          <a key={label} className='ops-text-link' href={href}>{label}<ArrowUpRight size={13} aria-hidden='true'/></a>)}
      </nav>
    </div>
    <form className='history-filters' aria-label='筛选执行记录' onSubmit={e=>e.preventDefault()}>
      {historyFilters.map(([key,label,options])=><label key={key}>
        {label}
        <select value={query.get(key)||''} onChange={e=>changeHistory(key,e.target.value)}>
          <option value=''>全部</option>
          {options.map(([value,text])=><option key={value} value={value}>{text}</option>)}
        </select>
      </label>)}
      <fieldset>
        <legend>执行开始日期 <span>（门店时区）</span></legend>
        <div className='history-date-range'>
          <input type='date' aria-label='开始日期范围：从' value={query.get('from')||''} onChange={e=>changeHistory('from',e.target.value)}/>
          <span aria-hidden='true'>至</span>
          <input type='date' aria-label='开始日期范围：至' value={query.get('to')||''} onChange={e=>changeHistory('to',e.target.value)}/>
        </div>
      </fieldset>
    </form>
    <HistoryFocusBoundary heading={heading}>
      <HistoryResults key={requestQuery.toString()} query={requestQuery.toString()} changeHistory={changeHistory} heading={heading}/>
    </HistoryFocusBoundary>
  </section>;
}

function OperationsWorkspace() {
  const operations = d.operations;
  const allAttention = operations?.attention ?? [];
  const attention = allAttention.filter(item=>item.kind==='account');
  const activity = (operations?.activity ?? []).filter(item=>item.status==='RUNNING');
  const upcoming = operations?.upcoming ?? [];
  const activeUpcoming = upcoming.filter(item=>item.status==='running');
  const pausedUpcoming = upcoming.filter(item=>item.status==='paused');
  const queues = [...d.queue].filter(q=>q.count>0).sort((a,b)=>['uncertain','failed','handoff','appointments','replies','outreach','content','publish','send'].indexOf(a.id)-['uncertain','failed','handoff','appointments','replies','outreach','content','publish','send'].indexOf(b.id));
  const pending = d.pending_total;
  const hasAttention = attention.length > 0 || pending > 0;
  const soleQueue = pending===1 ? queues.find(category=>category.count===1) : null;
  const firstHome=queues[0]?.home;
  const primaryHref=attention.length===1?attention[0].href:attention.length>1?business('/accounts'):soleQueue?.items[0]?.href||firstHome||business('/conversations');
  const primaryLabel=attention.length===1?'查看账号':attention.length>1?'查看账号问题':soleQueue?queueActions[soleQueue.id]||'查看事项':'开始处理';
  const scheduler = operations?.scheduler_enabled;
  const nextState = {pending:'等待执行',running:'执行中',scheduled:'已排期',paused:'已暂停',due:'待执行',invalid:'需检查配置'};
  return <div className='ops-workspace'>
    {d.automatic_messaging&&<section className='ops-progress' aria-label='客户跟进结果'><div className='ops-section-heading'><h2>客户跟进</h2><a className='ops-text-link' href={business('/conversations')}>查看对话<ArrowUpRight size={14}/></a></div><div className='ops-daily-line'><a href={business('/conversations?filter=following')}><strong>{d.contact_outcomes?.following??0}</strong> 位等待自动跟进</a><a href={business('/leads?contact=any')}><strong>{d.contact_outcomes?.captured??0}</strong> 位已留资</a><a href={business('/leads?contact=phone')}><strong>{d.contact_outcomes?.phone??0}</strong> 位已获手机</a><a href={business('/leads?contact=wechat')}><strong>{d.contact_outcomes?.wechat??0}</strong> 位已获微信</a><a href={business('/conversations?filter=needs_human')}><strong>{d.contact_outcomes?.needs_human??0}</strong> 位需要人工</a></div><p className='ins-note'>新消息按门店规则自动跟进。留资来自已保存的手机或微信；历史未发送记录不会自动补发。</p></section>}
    <section className={`ops-attention ${hasAttention?'has-work':''}`} aria-labelledby='ops-attention-title'>
      <div className='ops-attention-heading rv-greeting'>
        <Rovi state={attention.length?'alert':activity.some(item=>item.status==='RUNNING')?'working':hasAttention?'idle':'success'} className='rv-greeting-pet' still={false}/>
        <div><h2 id='ops-attention-title'>{greeting()}，{hasAttention?`有 ${pending} 项业务待办${attention.length ? '，另有连接提醒' : ''}`:'今天没有需要你处理的事'}</h2><p>{attention.length ? `${attention.length} 项连接或执行提醒${pending ? `，另有 ${pending} 项业务待办` : ''}。` : pending ? '我按类型排好了，先处理最急的。' : d.automatic_messaging ? '客户跟进自动进行；需要你处理的例外和内容审批会放在这里。' : '有新的审批或异常，我会放在这里。'}</p></div>
        {hasAttention&&<a className='ops-primary-action' href={primaryHref} >{primaryLabel}<ArrowUpRight size={16}/></a>}
      </div>
      {attention.length>0&&<div className='ops-issues'>{attention.slice(0,2).map(item=><a className='ops-issue' key={item.id} href={item.href}><AlertCircle size={17}/><div><strong>{item.title}</strong><p>{item.detail}</p></div><ChevronRight size={16}/></a>)}{attention.length>2&&<a className='ops-text-link' href={business('/accounts')}>查看其他账号问题<ArrowUpRight size={14}/></a>}</div>}
      {queues.length>0&&<div className='ops-queue-list'>{[{title:'客户跟进',ids:['handoff','appointments','replies','outreach','send','failed','uncertain']},{title:'内容审核与发布',ids:['content','publish']}].map(group=>{const groupQueues=queues.filter(category=>group.ids.includes(category.id));return groupQueues.length>0&&<div className='ops-queue-group' key={group.title}><h3>{group.title}</h3>{groupQueues.map(category=>{const Icon=queueIcons[category.id]||Inbox;const item=category.count===1?category.items[0]:null;const body=<><Icon size={17}/><span className='ops-queue-name'>{category.title}{!item&&<b>{category.count}</b>}</span><span className='ops-queue-preview'>{item?<><strong>{item.title}</strong><small>{[item.account_name,item.detail].filter(Boolean).join(' · ')||'所属账号未记录'}</small></>:category.items.slice(0,2).map(row=>row.title).join('、')||category.description}</span><span className='ops-row-action'>{item?queueActions[category.id]||'查看事项':`查看 ${category.count} 项`}<ArrowUpRight size={14}/></span></>;return <a className='ops-queue-row' key={category.id} href={item?item.href:category.home}>{body}</a>})}</div>})}</div>}
    </section>
    <Insights data={d.insights}/>
    <div className='ops-body'>
      <section className='ops-progress' aria-labelledby='ops-progress-title'>
        <div className='ops-section-heading'><h2 id='ops-progress-title'>当前工作</h2><span className='ops-heading-links'><a className='ops-new-plan' href={business('/operations')+'#new-plan'}>新建寻客任务<ArrowUpRight size={14}/></a><a className='ops-text-link' href={business('/operations')}>经营目标<ArrowUpRight size={14}/></a><a className='ops-text-link' href='#history'>运行记录<ArrowUpRight size={14}/></a></span></div>
        {operations?.today&&<div className='ops-daily-line'><span>今日产出 · {operations.today.date.slice(5).replace('-','/')}</span>{d.metrics&&<a href={business('/leads')} title={d.metrics.buyers_scope}><strong>{d.metrics.buyers_current}</strong> 位当前可跟进</a>}<a href={business('/leads?'+new URLSearchParams({discovered_from:operations.today.date,discovered_to:operations.today.date,closed:'1'}))}><strong>{operations.today.leads_created}</strong> 条新入库线索</a><a href={business('/content')}><strong>{operations.today.content_created}</strong> 条新建内容</a><a href={business('/content?view=published')}><strong>{operations.today.published}</strong> 篇已发布</a></div>}
        <div className='ops-history-heading'><h3>正在执行</h3>{activity.length>0&&<span>最近一次 {date(activity[0].at)}</span>}</div>
        {activity.length ? <ol className='ops-activity'>{visibleRunRows(activity,false).map(item=><RunRow key={item.id} item={item}/>)}</ol> : <div className='ops-empty rv-empty'><Rovi state={operations?'sleeping':'waiting'} className='rv-empty-pet'/><p>{operations?'Rovi 现在没有在执行任务':'运营进展暂未载入'}</p><a className='ops-text-link' href={business('/system')}>查看系统记录<ArrowUpRight size={14}/></a></div>}
      </section>
      <aside className='ops-plan' aria-labelledby='ops-plan-title'>
        <div className='ops-section-heading'><h2 id='ops-plan-title'>执行状态</h2><a className='ops-text-link' href={business('/workers')}>安排工作<Plus size={14}/></a></div>
        <div className={`ops-scheduler ${scheduler===false?'is-paused':''}`}><span className='ops-scheduler-indicator'/><strong>{scheduler===true?'自动执行已开启':scheduler===false?'自动执行已暂停':'自动执行状态待确认'}</strong><p>{scheduler===false?'已保存的排期不会自动启动，手动任务仍可执行。':scheduler===true?'系统将按已配置的排期执行任务。':'进入设置检查调度状态。'}</p></div>
        {activeUpcoming.length ? <ol className='ops-upcoming'>{activeUpcoming.slice(0,4).map(item=><li key={item.id}><a href={item.href}><div className='ops-upcoming-state'><span className={`ops-plan-state is-${item.status}`}>{nextState[item.status]||'已配置'}</span>{item.at&&<time dateTime={item.at}>{date(item.at)}</time>}</div><h3>{item.title}</h3><p>{item.detail}</p></a></li>)}</ol> : <div className='ops-empty'><p>{operations?(pausedUpcoming.length?'暂无正在执行的任务。':'暂无正在执行或已排期的任务。'):'工作安排暂未载入。'}</p></div>}
        <a className='ops-plan-settings ops-text-link' href={business('/system')+'#schedule'}>管理排期与运行设置<ArrowUpRight size={14}/></a>
      </aside>
    </div>
  </div>;
}

function App(){const [,setDataVersion]=useState(0);useEffect(()=>{let stopped=false,busy=false;const timer=setInterval(async()=>{if(document.hidden||busy)return;busy=true;try{const r=await fetch('/api/workspace'+location.search,{credentials:'same-origin',cache:'no-store',signal:AbortSignal.timeout(15000)});if(r.ok){const next=await r.json();if(!stopped){d=next;setDataVersion(v=>v+1)}}}catch{}finally{busy=false}},30000);return()=>{stopped=true;clearInterval(timer)}},[]);const [page,setPage]=useState((['#exceptions','#attention'].includes(location.hash)?'workspace':location.hash.slice(1))||'workspace');const [query,setQuery]=useState('');const [filter,setFilter]=useState('all');const [selected,setSelected]=useState(null);const [dark,setDark]=useState(document.cookie.includes('st_theme=dark'));useEffect(()=>{const f=()=>{setPage((['#exceptions','#attention'].includes(location.hash)?'workspace':location.hash.slice(1))||'workspace');setQuery('');setSelected(null)};addEventListener('hashchange',f);return()=>removeEventListener('hashchange',f)},[]);useEffect(()=>{document.documentElement.classList.toggle('dark',dark);document.documentElement.dataset.theme=dark?'dark':'light';document.cookie='st_theme='+(dark?'dark':'light')+';path=/;max-age=31536000;SameSite=Lax'},[dark]);const posts=d.posts.filter(p=>(title(p)+' '+(p.body||'')).toLowerCase().includes(query.toLowerCase()));
const postCards=list=><div className='grid gap-5 xl:grid-cols-2'>{list.map(p=><Card key={p.id} className='gap-0 overflow-hidden py-0 shadow-none'><div className='border-b bg-muted/45 p-6'><div className='mb-5 flex items-center justify-between'><span className='flex items-center gap-2 text-xs text-muted-foreground'><FileText size={14}/>图文草稿</span><Status value={p.status}/></div><h3 className='text-lg font-semibold leading-7'>{title(p)}</h3><p className='mt-3 line-clamp-4 text-sm leading-7 text-muted-foreground'>{p.body||'文案尚未生成，保留原记录状态。'}</p></div><CardContent className='flex items-center justify-between gap-3 p-5'><span className='flex items-center gap-2 text-xs text-muted-foreground'><ImageOff size={15}/>{p.image_count?`${p.image_count} 张图片`:'尚未附图'}</span><span className='text-xs text-muted-foreground'>更新于 {date(p.updated_at)}</span></CardContent><CardFooter className='justify-between border-t px-5 py-4'><span className='text-xs text-muted-foreground'>{d.accounts.find(a=>a.id===p.account_id)?.nickname||'关联账号已归档或不可用'}</span><Button variant='outline' size='sm' onClick={()=>setSelected({kind:'post',...p})}>查看内容<ArrowUpRight/></Button></CardFooter></Card>)}</div>;
const accounts=<div className='space-y-5'>{d.accounts.map(a=><div key={a.id} className='flex items-center gap-3'><Avatar className='size-10 rounded-lg'><AvatarImage src={a.avatar_url} alt={a.nickname}/><AvatarFallback className='rounded-lg'><Users size={18}/></AvatarFallback></Avatar><div className='min-w-0 flex-1'><p className='truncate text-sm font-medium'>{a.nickname}</p><p className='text-xs text-muted-foreground'>{a.site==='rednote'?'Rednote':'小红书'} · {a.salesperson_name||'未指定负责人'}</p></div></div>)}</div>;
return <SidebarProvider><div dangerouslySetInnerHTML={{__html:brand+ROVI_DEFS}}/><Nav page={page}/><SidebarInset className='min-w-0'><header className='workspace-topbar'><div className='workspace-heading'><SidebarTrigger aria-label='展开或收起导航'/><h1 className='topbar-title'>{pages[page]||'工作台'}</h1></div><div className='topbar-right'>{d.provider_mode==='simulation'&&<span className='mode-pill mode-simulation' title='这里的线索、笔记和评论都是演示用的样例，不是真实客户'>演示数据</span>}<form className='search' method='get' action='/leads' role='search'><Search aria-hidden='true'/><input name='q' placeholder='搜索客户线索' aria-label='搜索'/><input type='hidden' name='dealer' value={d.dealer.id}/></form><label className='store-pill'><select className='store-select' aria-label='选择门店' value={d.dealer.id} onChange={e=>{location.href='/workspace?dealer='+encodeURIComponent(e.target.value)+'#'+page}}>{d.dealers.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><Button variant='ghost' size='icon' aria-label={dark?'切换浅色':'切换深色'} onClick={()=>setDark(!dark)}>{dark?<Sun/>:<Moon/>}</Button></div></header><main className='workspace-content'>{['none','manual'].includes(d.provider_mode)&&<p role='status' className='mb-4 rounded-lg border p-3 text-sm'>小红书服务尚未连接。<a className='ml-2 underline' href={business('/accounts')}>检查账号连接</a></p>}
<div className={['workspace','history'].includes(page)?'hidden':'mb-6 flex flex-wrap gap-2'}>{(page==='workspace'?[['安排工作','/workers'],['经营目标','/operations'],['客户线索','/leads'],['客户对话','/conversations']]:['attention','history'].includes(page)?[]:page==='resources'?[['添加或管理账号','/accounts'],['门店设置','/setup']]:page==='vehicles'?[['新增、编辑或导入车型','/vehicles']]:page==='automation'?[['管理分工与任务','/workers']]:[['编辑与管理内容','/content']]).map(([label,path])=><Button key={path} variant='outline' size='sm' asChild><a href={business(path)}>{({ '/workers': <Workflow size={15}/>, '/operations': <Workflow size={15}/>, '/leads': <Users size={15}/>, '/conversations': <MessageSquare size={15}/>, '/accounts': <Users size={15}/>, '/vehicles': <Car size={15}/>, '/setup': <ShieldCheck size={15}/>, '/content': <FileText size={15}/> })[path]}{label}</a></Button>)}</div>{page==='workspace'&&<OperationsWorkspace/>}
{page==='history'&&<HistoryWorkspace key={d.dealer.id} dealerId={d.dealer.id}/>}

{page==='records'&&<Card className='shadow-none'><CardHeader><CardTitle>内容记录</CardTitle><CardDescription>累计 {d.post_counts.reduce((n,x)=>n+x.count,0)} 条记录；本页载入 {d.posts.length} 条近期及待审批内容。</CardDescription><Input className='mt-4 max-w-sm' placeholder='搜索标题或正文…' aria-label='搜索内容记录' value={query} onChange={e=>setQuery(e.target.value)}/></CardHeader><CardContent><Table><TableHeader><TableRow><TableHead>内容</TableHead><TableHead>状态</TableHead><TableHead>更新时间</TableHead><TableHead className='text-right'>详情</TableHead></TableRow></TableHeader><TableBody>{posts.map(p=><TableRow key={p.id}><TableCell className='min-w-56 font-medium'>{title(p)}</TableCell><TableCell><Status value={p.status}/></TableCell><TableCell className='whitespace-nowrap text-muted-foreground'>{date(p.updated_at)}</TableCell><TableCell className='text-right'><Button variant='ghost' size='sm' onClick={()=>setSelected({kind:'post',...p})}>查看</Button></TableCell></TableRow>)}</TableBody></Table>{!posts.length&&<Empty text='没有匹配的内容' detail='请尝试其他关键词。'/>}</CardContent></Card>}
{page==='vehicles'&&<>{d.vehicles.length ? <div className='grid gap-5 md:grid-cols-2'>{d.vehicles.map(v=><Card key={v.id} className='shadow-none'><CardHeader><CardTitle>{v.brand_zh} {v.model_zh}</CardTitle><CardDescription>{v.model_year} · {v.trim}</CardDescription></CardHeader><CardFooter><Button asChild variant='outline'><a href={business('/vehicles/'+v.id)}>查看与编辑车型</a></Button></CardFooter></Card>)}</div> : <Empty text='建立你的车型参考库' detail='当前门店所属组暂无在用车型。添加车型事实和多角度实拍图后，智能体可以据此准备车型介绍、政策解读和用车场景内容。' icon={Car}/>}<div className='mt-6 grid gap-4 md:grid-cols-3'>{[['车型事实','车型、年款、版本、配置与有效政策。'],['多角度参考图','外观、前后侧面、座舱和细节素材。'],['生成时引用','供图片与文案任务共享，保持车辆外观和事实一致。']].map(([t,b])=><div key={t} className='px-2 py-4'><h3 className='text-sm font-medium'>{t}</h3><p className='mt-2 text-sm leading-6 text-muted-foreground'>{b}</p></div>)}</div><p className='mt-4 text-xs text-muted-foreground'>进入车型管理维护资料与图片；查看资料不会触发内容生成。</p></>}
{page==='resources'&&<><div className='grid gap-5 md:grid-cols-2 xl:grid-cols-3'>{d.accounts.map(a=><Card key={a.id} className='shadow-none'><CardHeader><div className='mb-4 flex items-center justify-between'><Avatar className='size-12 rounded-xl'><AvatarImage src={a.avatar_url} alt={a.nickname}/><AvatarFallback className='rounded-xl'><Users/></AvatarFallback></Avatar><Badge variant='secondary'>{a.site==='rednote'?'Rednote':'小红书'}</Badge></div><CardTitle>{a.nickname}</CardTitle><CardDescription>负责人：{a.salesperson_name||'未指定'}</CardDescription></CardHeader><CardContent className='border-t pt-5 text-xs leading-6 text-muted-foreground'>上次核验：{date(a.auth_checked_at)}<br/>登录状态为上次检测记录；可进入账号页检测连接。</CardContent></Card>)}</div><Card className='mt-6 shadow-none'><CardHeader><CardTitle>{d.dealer.name}</CardTitle><CardDescription>{d.dealer.city} · {d.dealer.address||'地址未填写'}</CardDescription></CardHeader></Card></>}
{page==='automation'&&<div className='grid gap-5 md:grid-cols-2'>{d.workers.map(w=><Card key={w.id} className='shadow-none'><CardHeader><div className='flex items-center justify-between'><Workflow className='mb-4 text-muted-foreground'/><Status value={w.status}/></div><CardTitle>{w.name}</CardTitle><CardDescription>独立执行分工 · 账号作为共享资源</CardDescription></CardHeader><CardContent className='text-sm leading-7 text-muted-foreground'>已保存的分工配置。进入管理页可安排任务、修改职责和账号授权。</CardContent></Card>)}</div>}
</main></SidebarInset><Sheet open={!!selected} onOpenChange={o=>!o&&setSelected(null)}><SheetContent className='w-full overflow-y-auto sm:max-w-xl'><SheetHeader className='border-b p-6'><SheetTitle className='pr-6 text-xl leading-8'>{selected?.kind==='post'?title(selected):selected?.text}</SheetTitle><SheetDescription>已保存的{selected?.kind==='post'?'内容':'目标'}</SheetDescription></SheetHeader><div className='space-y-6 p-6'>{selected?.kind==='post'?<><div className='flex items-center gap-3'><Status value={selected.status}/><span className='text-xs text-muted-foreground'>更新于 {date(selected.updated_at)}</span></div><p className='whitespace-pre-wrap text-sm leading-8'>{selected.body||'正文尚未生成。'}</p><Separator/><Button asChild><a href={business('/content/posts/'+selected.id)}>编辑与审核<ArrowUpRight/></a></Button><p className='text-xs leading-6 text-muted-foreground'>审核通过后，可在内容详情中发布。</p></>:<><Button asChild variant='outline'><a href={business('/operations')}>管理经营目标</a></Button><h3 className='font-medium'>近期执行记录</h3>{d.runs.filter(r=>r.goal_id===selected?.id).map(r=><div key={r.id} className='flex items-center justify-between border-b pb-4 text-sm'><span>{workflows[r.workflow]||'工作执行'}<small className='mt-1 block text-muted-foreground'>{date(r.started_at)}</small></span><Badge variant='outline'>{r.outcome_label||'结果未记录'}</Badge></div>)}{!d.runs.some(r=>r.goal_id===selected?.id)&&<p className='text-sm text-muted-foreground'>本页未载入该目标的近期执行记录。</p>}</>}</div></SheetContent></Sheet></SidebarProvider>}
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
