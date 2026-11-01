/** The task catalog is server supplied; no arbitrary tool invocation is accepted. */
export const WORKERS_JS = String.raw`
(() => {
  const root=document.querySelector('[data-workers]'); if(!root)return;
  const config=JSON.parse(root.dataset.workers), worker=config.worker;
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined&&text!==null)n.textContent=text;if(cls)n.className=cls;return n;};
  const path=id=>'/workers/'+encodeURIComponent(id)+'?dealer='+encodeURIComponent(config.dealer_id);
  const pageError=root.querySelector('[data-worker-error]');
  async function api(url,method='GET',body){
    let res,data;try{res=await fetch(url,{method,signal:AbortSignal.timeout(30000),headers:{'content-type':'application/json','x-console-request':'1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
    data=await res.json();}catch{throw new Error('连接暂时不可用，请稍后重试');}if(!res.ok)throw new Error(data.error?.display_message||'请求未完成，请重试');return data;
  }
  function dialog(title,opener){
    const d=el('dialog',null,'worker-dialog'),head=el('div',null,'worker-dialog-head'),h=el('h2',title),close=el('button','关闭','btn btn-ghost');
    h.id='worker-dialog-title';d.setAttribute('aria-labelledby',h.id);close.type='button';head.append(h,close);const form=el('form',null,'worker-form');d.append(head,form);document.body.append(d);
    const end=()=>{d.close();d.remove();opener.focus();};close.onclick=end;d.oncancel=e=>{e.preventDefault();end();};d.showModal();return {d,form,end};
  }
  function field(form,label,tag='input',value=''){
    const wrapper=el('label',label),input=el(tag);if(tag==='input')input.type='text';input.value=value;wrapper.append(input);form.append(wrapper);return input;
  }
  function checks(form,title,items,selected){
    const fs=el('fieldset');fs.append(el('legend',title));
    items.forEach(item=>{const label=el('label',null,'worker-choice'),input=el('input');input.type='checkbox';input.value=item.id;input.checked=selected.includes(item.id);const copy=el('span',item.name);if(item.description)copy.append(el('small',item.description));label.append(input,copy);fs.append(label);});form.append(fs);
    return ()=>[...fs.querySelectorAll('input:checked')].map(x=>x.value);
  }
  function submitControls(m,label){
    const error=el('p',null,'worker-error');error.setAttribute('role','alert');const footer=el('div',null,'worker-form-footer'),cancel=el('button','取消','btn btn-ghost'),submit=el('button',label,'btn btn-primary');cancel.type='button';cancel.onclick=m.end;submit.type='submit';footer.append(cancel,submit);m.form.append(error,footer);return {error,submit};
  }
  function configure(mode,opener){
    const source=mode==='create'?null:worker,m=dialog(mode==='create'?'新建 Worker':mode==='fork'?'Fork Worker':'编辑 Worker 与账号授权',opener);
    const name=field(m.form,'名称','input',source?(source.name+(mode==='fork'?' 副本':'')):'');name.required=true;name.maxLength=80;
    let readDuties=()=>source?.duties||[],instructions;
    if(mode!=='fork'){
      instructions=field(m.form,'工作说明（可选）','textarea',source?.instructions||'');instructions.maxLength=8000;
      m.form.append(el('p','说明供可用的模型参考；任务仍遵循现有技能规则与事实校验。','small muted'));
      readDuties=checks(m.form,'职责',config.duties.map(d=>({id:d.id,name:d.name,description:config.actions.filter(a=>a.duty===d.id).map(a=>a.label).join(' · ')})),source?.duties||[]);
    }else m.form.append(el('p','复制职责与工作说明。副本保持暂停，拥有独立任务与历史记录；账号只是共享授权，不复制登录态。','small muted'));
    const existing=mode==='edit'?source.account_ids:[],available=config.accounts.filter(a=>a.available||existing.includes(a.id));
    for(const id of existing)if(!available.some(a=>a.id===id))available.push({id,name:'已移除的账号',available:false});
    const initial=mode==='edit'?existing:(source?.account_ids||[]).filter(id=>available.some(a=>a.id===id&&a.available));
    const readAccounts=checks(m.form,'授权账号',available.map(a=>({id:a.id,name:a.name,description:a.available?'共享账号资源': '当前不可执行；取消勾选可撤销授权'})),initial);
    if(!available.some(a=>a.available)){const p=el('p',null,'small muted');p.append(document.createTextNode('暂无可用账号。可先保存 Worker，再'));const link=el('a','连接账号','link');link.href='/accounts?dealer='+encodeURIComponent(config.dealer_id)+'#add-account';p.append(link);m.form.append(p);}
    if(mode==='create')m.form.append(el('p','新 Worker 保存后处于暂停状态。配置完成后可启用并手动执行任务。','small muted'));
    const {error,submit}=submitControls(m,mode==='fork'?'创建暂停的副本':'保存');
    m.form.onsubmit=async e=>{e.preventDefault();if(!name.value.trim()){name.setCustomValidity('请输入名称');name.reportValidity();name.oninput=()=>name.setCustomValidity('');return;}submit.disabled=true;submit.textContent='保存中…';error.textContent='';try{
      const ids=readAccounts();const body={name:name.value.trim()};
      if(mode!=='edit'||JSON.stringify([...ids].sort())!==JSON.stringify([...existing].sort()))body.account_ids=ids;
      if(mode!=='fork'){body.instructions=instructions.value.trim();body.duties=readDuties();}
      const endpoint=mode==='create'?'/api/dealers/'+config.dealer_id+'/workers':'/api/workers/'+source.id+(mode==='fork'?'/fork':'');
      const data=await api(endpoint,mode==='edit'?'PATCH':'POST',body);location.href=path(data.worker.id);
    }catch(err){error.textContent=err.message;submit.disabled=false;submit.textContent=mode==='fork'?'创建暂停的副本':'保存';}};
    name.focus();
  }
  function taskDialog(opener){
    const m=dialog('执行手动任务',opener),actions=config.actions.filter(a=>worker.duties.includes(a.duty));
    const action=field(m.form,'任务类型','select');actions.forEach(a=>action.append(new Option(a.label,a.id)));
    const account=field(m.form,'使用账号','select');config.accounts.filter(a=>a.available&&worker.account_ids.includes(a.id)).forEach(a=>account.append(new Option(a.name,a.id)));
    const target=field(m.form,'任务目标','select'),targetLabel=target.parentElement;
    const guidance=el('p',null,'small muted');m.form.append(guidance);
    const instructions=field(m.form,'本次说明（可选）','textarea');instructions.maxLength=8000;
    m.form.append(el('p','任务仅执行所选技能，不发送消息或发布笔记。说明供可用模型参考。','small muted'));
    const {error,submit}=submitControls(m,'执行任务');let requestKey=null,requestBody=null;
    const sync=()=>{const a=actions.find(a=>a.id===action.value);target.replaceChildren();targetLabel.hidden=!a?.input_label;target.required=Boolean(a?.input_label);
      if(a?.input_label){targetLabel.firstChild.textContent=a.input_label;const items=a.id==='draft'?config.posts.filter(p=>p.account_id===account.value):config.leads.filter(l=>!l.account_id||l.account_id===account.value);items.forEach(item=>target.append(new Option(item.name,item.id)));guidance.textContent=items.length?'':a.id==='draft'?'该账号没有可起草的内容，请先在「内容」中创建计划。':'该账号没有可评估的门店客户。';}else guidance.textContent='';
      submit.disabled=!action.value||!account.value||(Boolean(a?.input_label)&&!target.value);};
    action.onchange=sync;account.onchange=sync;sync();
    m.form.onsubmit=async e=>{e.preventDefault();submit.disabled=true;submit.textContent='提交中…';error.textContent='';try{
      const body={action:action.value,account_id:account.value,...(!targetLabel.hidden?{target_id:target.value}:{}),instructions:instructions.value.trim()};const signature=JSON.stringify(body);
      if(signature!==requestBody){requestBody=signature;requestKey=globalThis.crypto?.randomUUID?.()||('worker-'+Date.now()+'-'+Math.random().toString(36).slice(2));}
      const accepted=await api('/api/workers/'+worker.id+'/tasks','POST',{...body,request_key:requestKey});m.end();showProgress([accepted.task]);progressHost.scrollIntoView({block:'nearest'});await refresh();
    }catch(err){error.textContent=err.message;submit.disabled=false;submit.textContent='执行任务';}};
    action.focus();
  }
  const progressHost=el('section',null,'worker-progress');
  progressHost.setAttribute('aria-label','任务进度');
  progressHost.setAttribute('aria-live','polite');
  progressHost.hidden=true;
  root.querySelector('[data-worker-history]')?.before(progressHost);
  function showProgress(tasks){
    const active=tasks.filter(t=>['QUEUED','RUNNING'].includes(t.status));
    const shown=active.length?active:tasks.slice(0,1);
    progressHost.hidden=!shown.length;progressHost.replaceChildren();
    shown.forEach(t=>{
      const label=config.actions.find(a=>a.id===t.action)?.label||t.action;
      const title=el('strong',label),bar=el('progress'),caption=el('p',null,'small muted');
      bar.max=1;bar.setAttribute('aria-label',label+'进度');
      if(t.status==='SUCCEEDED'){bar.value=1;caption.textContent='已完成 · 结果已保存，请在下方查看';}
      else if(t.status==='FAILED'){bar.value=0;caption.textContent='执行未完成 · '+(t.display_error||'请查看下方任务记录');}
      else caption.textContent=t.status==='QUEUED'?'排队中 · 等待执行':('执行中 · '+label+'，结果返回后自动更新');
      const item=el('div',null,'worker-progress-item');item.dataset.state=t.status;item.append(title,bar,caption);progressHost.append(item);
    });
  }
  const states={QUEUED:'排队中',RUNNING:'执行中',SUCCEEDED:'已完成',FAILED:'失败'};
  let fetching=false,pendingRefresh=false,pendingFocus=null,timer=null,lastSignature=null;
  function restoreHistoryFocus(identity){
    if(!identity)return;
    const history=root.querySelector('[data-worker-history]');
    const task=[...history.querySelectorAll('[data-task-id]')].find(n=>n.dataset.taskId===identity.taskId);
    const target=task&&[...task.querySelectorAll('[data-worker-control]')].find(n=>n.dataset.workerControl===identity.control);
    (target||task?.querySelector('summary')||root.querySelector('[data-worker-refresh]'))?.focus({preventScroll:true});
  }
  async function refresh(){
    if(!worker)return;if(fetching){pendingRefresh=true;return;}fetching=true;clearTimeout(timer);const status=root.querySelector('[data-worker-poll-status]');
    try{const result=await api('/api/workers/'+worker.id+'/tasks');const tasks=result.tasks.filter(t=>config.historyView||['QUEUED','RUNNING'].includes(t.status));const signature=JSON.stringify(tasks);if(signature!==lastSignature)showProgress(tasks);status.textContent='';const focused=document.activeElement;const focusedTask=focused?.closest('[data-task-id]');const focusIdentity=pendingFocus||(focusedTask?{taskId:focusedTask.dataset.taskId,control:focused?.dataset.workerControl}:null);
      if(signature!==lastSignature){lastSignature=signature;const history=root.querySelector('[data-worker-history]');const openIds=[...history.querySelectorAll('details[open]')].map(n=>n.dataset.taskId);
        history.replaceChildren();root.querySelector('[data-worker-task-count]').textContent=tasks.length;
        if(!tasks.length)history.append(el('p','当前没有任务记录，已结束的工作可在工作记录中查看。','muted worker-empty'));
        tasks.forEach(t=>{const d=el('details',null,'worker-task');d.dataset.taskId=t.id;d.id='task-'+t.id;d.open=openIds.includes(t.id)||location.hash==='#task-'+t.id;const summary=el('summary');summary.dataset.workerControl='summary';summary.append(el('span',config.actions.find(a=>a.id===t.action)?.label||t.action),el('span',states[t.status]||t.status,'status '+(t.status==='FAILED'?'s-red':t.status==='SUCCEEDED'?'s-green':'s-neutral')),el('time',new Date(t.created_at).toLocaleString('zh-CN',{timeZone:config.timezone})));d.append(summary);
          const body=el('div',null,'worker-task-body');body.append(el('p','账号：'+(config.accounts.find(a=>a.id===t.account_id)?.name||'账号已移除'),'small muted'));
          if(t.recovery_pending)body.append(el('p','连接暂时中断，系统会自动继续，无需重复提交。','small muted'));else if(t.display_error)body.append(el('p',t.display_error,'worker-error'));
          (t.result_lines||['尚无执行结果']).forEach(line=>body.append(el('p',line)));
          if(t.target_id&&['draft','qualification'].includes(t.action)){const link=el('a',t.action==='draft'?'查看内容草稿':'查看客户','link');link.dataset.workerControl='target';link.href=(t.action==='draft'?'/content/posts/':'/leads/')+encodeURIComponent(t.target_id)+'?dealer='+encodeURIComponent(config.dealer_id);body.append(link);}
          if(t.workflow_run_id){const link=el('a','查看执行明细','link');link.dataset.workerControl='workflow';link.href='/system/runs/'+encodeURIComponent(t.workflow_run_id)+'?dealer='+encodeURIComponent(config.dealer_id);body.append(link);}
          if(t.status==='FAILED'){const retry=el('button','重新执行','btn btn-ghost');retry.type='button';retry.dataset.workerControl='retry';retry.dataset.workerRetry=t.id;retry.disabled=worker.status!=='active';body.append(retry);}
          d.append(body);history.append(d);
        });
      }
      restoreHistoryFocus(focusIdentity);if(!pendingRefresh)pendingFocus=null;
      timer=setTimeout(refresh,tasks.some(t=>['QUEUED','RUNNING'].includes(t.status))?2500:10000);
    }catch(err){status.textContent='暂时无法更新进度，正在重新连接；任务可能仍在执行，请勿重复提交。';timer=setTimeout(refresh,5000);}finally{fetching=false;if(pendingRefresh){pendingRefresh=false;await refresh();}}
  }
  root.addEventListener('click',async e=>{const b=e.target.closest('button');if(!b)return;pageError.textContent='';
    if(b.hasAttribute('data-worker-create'))return configure('create',b);
    if(b.hasAttribute('data-worker-edit'))return configure('edit',b);
    if(b.hasAttribute('data-worker-fork'))return configure('fork',b);
    if(b.hasAttribute('data-worker-task'))return taskDialog(b);
    if(b.hasAttribute('data-worker-refresh'))return refresh();
    if(b.hasAttribute('data-worker-toggle')||b.hasAttribute('data-worker-retry')){const retryFocus=b.dataset.workerRetry?{taskId:b.dataset.workerRetry,control:'retry'}:null;let accepted=false;b.disabled=true;try{
      if(b.hasAttribute('data-worker-toggle')){await api('/api/workers/'+worker.id,'PATCH',{status:worker.status==='active'?'paused':'active'});location.reload();}
      else{await api('/api/worker-tasks/'+b.dataset.workerRetry+'/retry','POST',{});accepted=true;pendingFocus=retryFocus;await refresh();}
    }catch(err){pageError.textContent=err.message;}finally{b.disabled=false;if(retryFocus&&!accepted)restoreHistoryFocus(retryFocus);}}
  });
  if(worker)refresh();
})();
`;
