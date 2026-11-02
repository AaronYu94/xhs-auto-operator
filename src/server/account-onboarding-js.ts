/** Real scan-first binding. No draft account is created by this UI. */
export const ACCOUNT_ONBOARDING_JS = String.raw`
(() => {
  const el = (tag, text, cls) => { const n=document.createElement(tag); if(text)n.textContent=text; if(cls)n.className=cls; return n; };
  async function api(url, method='GET', body, timeoutMs=45000) {
    const controller=new AbortController();const deadline=setTimeout(()=>controller.abort(),timeoutMs);
    try {
      const response=await fetch(url,{method,signal:controller.signal,headers:{'content-type':'application/json','x-console-request':'1'},...(body===undefined?{}:{body:JSON.stringify(body)})});
      const data=await response.json().catch(()=>({}));
      if(!response.ok) { const error=new Error(data.error?.message || data.message || '请求未完成，请重试'); error.details=data.error?.details || data.details;error.code=data.error?.code||data.code;error.status=response.status;error.retryable=response.status>=500||response.status===429;throw error; }
      return data;
    } catch(error) {
      if(controller.signal.aborted){const timeout=new Error('连接暂时中断，正在恢复。');timeout.retryable=true;throw timeout;}
      if(!error.status)error.retryable=true;throw error;
    } finally {clearTimeout(deadline);}
  }
  function modal(title, opener) {
    const dialog=el('dialog',null,'onboard-dialog'); const header=el('div',null,'onboard-heading');
    const heading=el('h2',title);heading.id='onboard-title';dialog.setAttribute('aria-labelledby',heading.id);
    const close=el('button','关闭','btn btn-ghost');close.type='button'; header.append(heading,close);
    const body=el('div',null,'onboard-body'); dialog.append(header,body);document.body.append(dialog);dialog.showModal();
    let cleanup=()=>{};
    const end=()=>{cleanup();dialog.close();dialog.remove();opener.focus();};close.onclick=end;dialog.oncancel=e=>{e.preventDefault();end();};
    return {body,heading,end,setCleanup(fn){cleanup=fn;}};
  }
  // Account panels show background note progress without reloading the page.
  for(const node of document.querySelectorAll?.('[data-profile-sync]')||[]){
    let checks=0;async function watch(){try{const data=await api('/api/accounts/'+node.dataset.profileSync+'/profile-sync','GET',undefined,10000);node.textContent=data.message;
      if(data.state==='succeeded'&&node.nextElementSibling?.hasAttribute('data-synced-notes')){
        const box=node.nextElementSibling;box.replaceChildren();
        for(const note of data.notes||[]){const link=el('a',null,'acct-note');const url=new URL(note.url,location.origin);if(url.protocol!=='https:')continue;link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';if(note.cover_url){const img=el('img');img.src=note.cover_url;img.alt='';img.loading='lazy';link.append(img);}link.append(el('span',note.title||'（无标题）','acct-note-title'));box.append(link);}
      }
      if(['succeeded','failed'].includes(data.state))return;}catch{node.textContent='笔记同步状态暂时无法更新，账号绑定不受影响。';}if(++checks<60)setTimeout(watch,3000);else node.textContent='笔记仍在后台同步，可稍后重新打开账号查看进度。';}void watch();
  }
  let activeDialog=null;
  document.addEventListener('click', async event => {
    const button=event.target.closest('[data-account-onboard]');if(!button)return;
    if(activeDialog)activeDialog();
    let site=button.dataset.accountSite==='rednote'?'rednote':'mainland';
    let siteName=site==='rednote'?'Rednote':'小红书';
    const m=modal('添加 '+siteName+' 账号',button);
    activeDialog=m.end;
    const error=el('p',null,'onboard-error');error.setAttribute('role','alert');
    let recovering=false, failures=0, renewals=0, switched=false;
    let id=null, closed=false, timer=null, confirmed=false, binding=false, uncertain=false, tick=null, stalled=false, phase='preparing', phaseAt=Date.now();
    m.setCleanup(()=>{if(activeDialog===m.end)activeDialog=null;closed=true;clearTimeout(timer);clearTimeout(tick);if(id&&!confirmed&&!binding&&!uncertain)api('/api/account-onboarding/'+id,'DELETE').catch(()=>{});});
    const status=el('p','正在准备新的二维码，上一次未完成的扫码将自动结束…','onboard-status');status.setAttribute('role','status');
    const qr=el('img',null,'onboard-qr');qr.alt=siteName+'登录二维码';qr.hidden=true;
    const hint=el('p','请使用对应账号在手机 App 扫码，并确认登录。','small muted');
    const steps=el('div',null,'onboard-progress');
    const bar=el('progress');bar.max=1;bar.setAttribute('aria-label','登录进度');
    steps.append(bar,status);
    const elapsed=el('p','','small muted');elapsed.hidden=true;
    const recovery=el('div',null,'onboard-actions');
    const refresh=el('button','更换二维码','btn btn-ghost');refresh.type='button';refresh.onclick=()=>{if(!closed)startAttempt();};
    function setPhase(next){
      stalled=false;recovering=false;
      if(next!==phase){phase=next;phaseAt=Date.now();}
      const ready=['confirm','binding','complete'].includes(next);
      if(ready)bar.value=1;else bar.removeAttribute('value');
      bar.setAttribute('aria-label',['verifying','confirm','binding','complete'].includes(next)?'读取资料进度':'登录进度');
      status.textContent=next==='confirm'?'2/2 · 资料已读取，请确认归属':next==='binding'?'2/2 · 正在完成绑定':next==='complete'?'账号绑定成功':'1/2 · 正在准备登录';
    }
    function clock(){if(closed)return;const seconds=Math.floor((Date.now()-phaseAt)/1000);elapsed.textContent=stalled?'自动检查已暂停，现有账号不受影响。':recovering?'系统正在恢复连接 · '+seconds+' 秒':phase==='confirm'?'请核对账号信息并填写负责人。':phase==='complete'?'绑定已保存。':phase==='scan'||phase==='security_check'?'等待手机操作 · '+seconds+' 秒':'当前步骤已等待 '+seconds+' 秒';tick=setTimeout(clock,1000);}
    function complete(accountId,dealerId=button.dataset.accountOnboard){
      confirmed=true;uncertain=false;clearTimeout(timer);clearTimeout(tick);if(closed)return;setPhase('complete');
      status.textContent='账号绑定成功';hint.textContent='账号已保存到当前门店，可以在账号页查看。不会自动发送消息或发布内容。';error.textContent='';
      const view=el('a','查看已绑定账号','btn btn-primary');view.href='/accounts?dealer='+encodeURIComponent(dealerId)+'#account-'+encodeURIComponent(accountId);
      const notes=el('p','账号已绑定，笔记将在后台同步，不影响使用。','small muted');notes.setAttribute('role','status');
      m.body.replaceChildren(steps,notes,view);view.focus();
      let checks=0;
      async function watchNotes(){
        if(closed)return;
        try{const result=await api('/api/accounts/'+accountId+'/profile-sync','GET',undefined,10000);if(closed)return;notes.textContent=result.message;if(['succeeded','failed'].includes(result.state))return;}
        catch{if(closed)return;notes.textContent='账号已绑定，笔记同步状态暂时无法更新，不影响使用。';}
        if(++checks<60)timer=setTimeout(watchNotes,3000);else notes.textContent='账号已绑定，笔记仍在后台同步，可稍后进入账号页查看进度。';
      }
      void watchNotes();
    }
    setPhase('preparing');clock();
    const siteNotice=el('p','当前站点：'+siteName+(site==='rednote'?' · 仅测试资料和已有笔记读取':' · 小红书国内站'),'small muted');
    siteNotice.hidden=true;hint.hidden=true;
    m.body.append(steps,siteNotice,elapsed,qr,hint,error,recovery);
    if(site==='rednote')hint.textContent='使用对应账号扫码。Rednote 测试仅读取账号资料和已有笔记，不发送消息或发布内容。';
    function showIdentity(data) {
      setPhase('confirm');m.body.replaceChildren(steps);const profile=el('div',null,'onboard-profile');
      if(data.profile.avatar_url){const img=el('img');img.src=data.profile.avatar_url;img.alt='';img.onerror=()=>img.remove();profile.append(img);}
      const identity=el('div');identity.append(el('h3',data.profile.nickname),el('p','小红书号：'+(data.profile.red_id||'平台暂未返回'),'small muted'));profile.append(identity);
      m.body.append(profile,el('p','站点：'+siteName+(site==='rednote'?' · 仅测试资料和已有笔记读取':'')+' · 归属门店：'+button.dataset.dealerName,'small'));
      const form=el('form',null,'stack'); const owner=el('label','负责人');const input=el('input');input.type='text';input.required=true;input.maxLength=20;input.autocomplete='off';owner.append(input);form.append(owner);
      const progress=el('p','','small muted');progress.setAttribute('role','status');
      const submit=el('button','确认并完成绑定','btn btn-primary');submit.type='submit';
      const check=el('button','继续检查','btn btn-ghost');check.type='button';check.hidden=true;
      form.append(elapsed,progress,error,submit,check);m.body.append(form);
      async function reconcile(){const result=await api('/api/account-onboarding/'+id,'GET',undefined,10000);if(result.state==='completed'){complete(result.account_id);return true;}return false;}
      async function recoverResult(){
        check.disabled=true;submit.disabled=true;check.hidden=true;
        for(let n=0;n<4&&!closed;n++){
          progress.textContent='正在确认绑定结果 · 第 '+(n+1)+' 次检查。无需再次提交，负责人信息已保留。';
          try{if(await reconcile())return true;}catch(e){if(e.status===401||e.status===403){error.textContent='登录已过期，请重新登录控制台后查看账号。';break;}}
          if(n<3&&!closed)await new Promise(resolve=>setTimeout(resolve,2000*(n+1)));
        }
        if(!closed&&!confirmed){stalled=true;progress.textContent='连接暂时无法恢复，绑定结果尚未确认。已保留填写的信息，不会重复提交。';check.hidden=false;check.disabled=false;}
        return false;
      }
      check.onclick=()=>recoverResult();
      form.onsubmit=async e=>{
        e.preventDefault();if(binding||uncertain||closed)return;binding=true;uncertain=true;setPhase('binding');submit.disabled=true;check.hidden=true;submit.textContent='正在核验身份…';error.textContent='';
        progress.textContent='正在确认同一账号并保存归属，笔记将在绑定后后台加载。';
        const slow=setTimeout(()=>{if(!closed)progress.textContent=siteName+' 响应较慢，仍在核验。超过 45 秒会查询绑定结果，无需重新扫码。';},8000);
        try{
          const result=await api('/api/account-onboarding/'+id+'/confirm','POST',{salesperson_name:input.value.trim()});complete(result.account_id,result.dealer_id);
        }catch(e){
          clearTimeout(slow);if(closed)return;
          if(e.status&&e.status<500&&e.status!==408&&e.status!==429){uncertain=false;setPhase('confirm');error.textContent=e.message;progress.textContent='绑定尚未完成，填写的信息已保留。';return;}
          progress.textContent='正在查询服务器是否已完成绑定…';
          await recoverResult();
        }finally{clearTimeout(slow);binding=false;if(!uncertain){submit.disabled=false;submit.textContent='确认并完成绑定';}}

      };
      input.focus();
    }
    async function poll(data) {
      if(closed)return;
      if(data.site==='rednote'||data.site==='mainland'){site=data.site;siteName=site==='rednote'?'Rednote':'小红书';m.heading.textContent='添加 '+siteName+' 账号';siteNotice.textContent='当前站点：'+siteName;qr.alt=siteName+'登录二维码';}
      if(data.phase!=='verifying')failures=0;error.textContent='';
      if(data.state==='completed'){complete(data.account_id);return;}
      if(data.state==='verified'){showIdentity(data);return;}
      const next=data.phase||(data.qr?(data.qr.stage==='verify'?'security_check':'scan'):'preparing');setPhase(next);
      if(next==='continuing_session'){qr.hidden=true;status.textContent='正在接续扫码后的登录会话';hint.textContent='平台已切换站点，正在沿用本次授权核验身份，无需重新扫码。';}
      else if(next==='waiting_confirmation'){qr.hidden=true;status.textContent='扫码已识别，请在手机上确认登录';hint.textContent='确认后会自动保存会话并核验账号身份。';}
      else if(next==='saving_session'){qr.hidden=true;status.textContent='登录已确认，正在保存会话';hint.textContent='正在确认服务器可以使用本次登录，随后读取账号资料。';}
      else if(next==='checking_session'){qr.hidden=true;status.textContent='平台页面已切换，正在确认登录结果';hint.textContent='尚未确认登录成功。请留意手机是否还有确认提示，系统会继续检查。';}
      else if(next==='unsupported_site'){qr.hidden=true;status.textContent='正在识别账号所属站点';hint.textContent='系统会自动衔接对应的登录环境，请稍候。';}
      else if(next==='security_check'&&!data.qr){qr.hidden=true;status.textContent='小红书要求额外安全验证';hint.textContent='请检查手机上的验证提示；如果平台提供验证二维码，将在这里显示。';}
      else if(next==='verifying'){qr.hidden=true;status.textContent=siteName+' 手机登录已完成，正在核验账号身份';hint.textContent='正在读取用户身份、头像、昵称和小红书号；笔记不会阻塞绑定。';}
      else if(data.qr){qr.src=data.qr.image_data_url;qr.hidden=false;status.textContent=next==='security_check'?'小红书要求额外身份验证':'请扫码，并在手机上确认登录';hint.textContent=next==='security_check'?'请扫描当前新二维码完成平台验证，完成后系统会继续读取账号信息。':'手机确认后会自动进入身份核验。平台尚未返回确认结果时，此处会保持等待状态。';}
      else{qr.hidden=true;status.textContent='正在准备 '+siteName+' 登录二维码';hint.textContent='正在连接 '+siteName+' 并创建独立登录环境，二维码就绪后会自动显示。';}
      status.textContent=(next==='verifying'?'2/2 · 读取资料：':'1/2 · 登录：')+(next==='verifying'?'正在读取头像、昵称和小红书号':status.textContent);
      hint.hidden=next!=='security_check';
      if(refresh.parentNode!==recovery)recovery.replaceChildren(refresh);
      timer=setTimeout(readAttempt,1800);
    }
    async function readAttempt(){if(closed)return;const reading=id;try{const data=await api('/api/account-onboarding/'+reading,'GET',undefined,10000);if(id===reading)await poll(data);}catch(e){if(id===reading)failure(e);}}
    function failure(e) {
      if(closed)return;clearTimeout(timer);qr.hidden=true;
      if(['onboarding_expired','login_interrupted','login_expired'].includes(e.code)&&renewals<2){renewals++;startAttempt('原二维码已结束，正在自动准备新二维码…');return;}
      if((e.retryable||['identity_unverified','login_replacing'].includes(e.code))&&failures<4){
        failures++;stalled=false;recovering=true;status.textContent='正在恢复连接 · '+failures+'/4';hint.textContent='系统正在自动检查，无需重新扫码或重复提交。';error.textContent='';
        timer=setTimeout(readAttempt,Math.min(8000,1000*2**failures));return;
      }
      stalled=true;bar.value=0;bar.setAttribute('aria-label','连接已暂停');hint.hidden=false;error.textContent='';recovery.replaceChildren();
      if(e.code==='onboarding_replaced'){status.textContent='已在新窗口继续登录';hint.textContent='请使用最新打开的二维码，本窗口不会再发起连接。';return;}
      if(e.status===401||e.status===403){status.textContent='控制台登录已过期';hint.textContent='重新登录控制台后可以继续。已绑定账号不受影响。';return;}
      const accountId=e.details?.account_id, dealerId=e.details?.dealer_id;
      if(accountId&&dealerId){status.textContent='这个账号已经绑定';hint.textContent='无需重复添加，可以直接查看已有账号。';const link=el('a','查看已有账号','btn btn-primary');link.href='/accounts?dealer='+encodeURIComponent(dealerId)+'#account-'+encodeURIComponent(accountId);recovery.append(link);return;}
      status.textContent=e.code==='login_unavailable'?'登录服务暂不可用':e.status===429?'平台请求较多，连接暂缓':'连接尚未恢复';hint.textContent=e.code==='login_unavailable'?'暂时无法准备二维码，请稍后重试。已有账号仍会保留。':e.retryable?'网络连接暂时不稳定，已保留本次进度。点击继续连接可重新准备二维码。':'本次登录未完成。点击继续连接可重新准备二维码，已有账号仍会保留。';
      const fresh=el('button','继续连接','btn btn-primary');fresh.onclick=()=>{renewals=0;startAttempt();};recovery.append(fresh);
    }
    async function startAttempt(message='正在准备新的二维码…'){
      if(closed)return;clearTimeout(timer);failures=0;id='bind_'+crypto.randomUUID();const requestId=id;
      setPhase('preparing');qr.hidden=true;error.textContent='';recovery.replaceChildren();status.textContent='1/2 · 登录：'+message;hint.hidden=true;
      hint.textContent='系统会自动结束上一次未完成的扫码，并显示新的二维码。';
      m.heading.textContent='添加 '+siteName+' 账号';qr.alt=siteName+'登录二维码';siteNotice.textContent='当前站点：'+siteName+(site==='rednote'?' · 仅测试资料和已有笔记读取':' · 小红书国内站');
      for(let n=0;n<3&&!closed;n++){
        try{
          const data=await api('/api/dealers/'+button.dataset.accountOnboard+'/account-onboarding','POST',{site,request_id:requestId},90000);
          if(closed){await api('/api/account-onboarding/'+requestId,'DELETE').catch(()=>{});return;}
          if(id!==requestId)return;await poll(data);return;
        }catch(e){
          if(closed||id!==requestId)return;
          if((e.retryable||e.code==='login_replacing')&&n<2){status.textContent='正在恢复登录准备 · '+(n+1)+'/2';hint.textContent='正在确认同一次请求的结果，不会创建重复账号。';await new Promise(resolve=>setTimeout(resolve,2000*(n+1)));continue;}
          failure(e);return;
        }
      }
    }
    await startAttempt();
  });
})();
`;
