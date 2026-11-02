export const CREATION_JS = String.raw`
(() => {
 const root=document.querySelector('[data-studio]');if(!root)return;
 const boot=JSON.parse(root.dataset.bootstrap), form=root.querySelector('[data-studio-form]');
 const feedback=root.querySelector('[data-studio-feedback]'), result=root.querySelector('[data-studio-results]'), images=root.querySelector('[data-studio-images]');
 const title=root.querySelector('[data-studio-title]'), body=root.querySelector('[data-studio-body]'), dialog=root.querySelector('dialog');
 let current=null, data=null, requesting=false, polling=false, dirty=false, hydrated=null, fingerprint='', refsTouched=false;
 const packs=[...new Set(boot.refs.map(r=>JSON.stringify([r.brand,r.model,r.year])))];
 function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(cls)n.className=cls;return n;}
 function option(select,value,label){const n=el('option',label);n.value=value;select.append(n);}
 packs.forEach(p=>{const [brand,model,year]=JSON.parse(p);option(form.elements.pack,p,brand+' '+model+' · '+year+' 款');});if(!packs.length){option(form.elements.pack,'','还没有带参考图的车型');form.elements.pack.disabled=true;}
 const route=new URLSearchParams(location.search);const requested=packs.find(p=>{const [,model,year]=JSON.parse(p);return model===route.get('model')&&String(year)===route.get('year');});if(requested)form.elements.pack.value=requested;
 const packRefs=()=>boot.refs.filter(r=>JSON.stringify([r.brand,r.model,r.year])===form.elements.pack.value);
 const imageUrl=(version)=>'/api/creations/'+encodeURIComponent(current)+'/images/'+encodeURIComponent(version)+'?dealer='+encodeURIComponent(boot.dealer);
 const active=()=>data?.jobs.some(j=>['queued','running'].includes(j.state));
 async function api(path,method='GET',payload){const r=await fetch(path+(path.includes('?')?'&':'?')+'dealer='+encodeURIComponent(boot.dealer),{method,headers:method==='GET'?{}:{'content-type':'application/json','x-console-request':'1'},body:payload?JSON.stringify(payload):undefined});let b;try{b=await r.json();}catch{throw new Error('暂时无法读取结果，已有内容会保留。');}if(!r.ok)throw new Error(r.status===401?'登录已过期，请重新登录后继续。':b.error?.message||'操作未完成，请稍后再试。');return b;}
 function intentRefs(rows){
   const text=form.elements.brief.value;
   const angles=/后排/.test(text)?['rear_seats','cabin_space','cockpit']:/座舱|内饰/.test(text)?['cockpit','rear_seats']: /后备厢|后备箱/.test(text)?['trunk','rear_detail']:['front_three_quarter','rear_three_quarter','side','front','rear'];
   const colors=new Set(rows.filter(r=>r.color&&text.includes(r.color)).map(r=>r.color));
   const ranked=rows.filter(r=>!colors.size||!r.color||colors.has(r.color)).sort((a,b)=>{const rank=x=>angles.includes(x.angle)?angles.indexOf(x.angle):99;return Number(colors.has(b.color))-Number(colors.has(a.color))||rank(a)-rank(b);});
   const unique=ranked.filter((r,i)=>ranked.findIndex(other=>other.angle===r.angle)===i);
   return unique.slice(0,2).map(r=>r.id);
 }
 function drawRefs(container,rows,checked){container.replaceChildren();rows.forEach(r=>{const label=el('label'),box=el('input');box.type='checkbox';box.value=r.id;box.checked=checked.includes(r.id);const img=el('img');img.src='/api/vehicle-references/'+encodeURIComponent(r.id)+'/image?dealer='+encodeURIComponent(boot.dealer);img.alt=r.label;img.loading='lazy';label.append(box,img,el('span',r.label));container.append(label);box.addEventListener('change',()=>{refsTouched=true;if(container.querySelectorAll(':checked').length>3){box.checked=false;feedback.textContent='最多选择 3 张参考图。';}});});}
 function renderRefs(){drawRefs(root.querySelector('[data-studio-refs]'),packRefs(),intentRefs(packRefs()));}
 form.elements.pack.addEventListener('change',()=>{refsTouched=false;renderRefs();});form.elements.brief.addEventListener('blur',()=>{if(!current&&!refsTouched)renderRefs();});renderRefs();
 if(!boot.copy_ready){form.elements.mode.options[0].textContent='完整图文（文案暂不可用）';form.elements.mode.options[0].disabled=true;form.elements.mode.value='images';}
 if(!packs.length||!boot.image_ready){root.querySelector('[data-studio-start]').disabled=true;feedback.textContent=!packs.length?'先在车型资料中上传参考图片，再开始创作。':'生图服务暂不可用，已有创作记录仍可查看。';}
 function token(payload){const signature=JSON.stringify(payload),name='creation-pending:'+boot.dealer;try{const old=JSON.parse(sessionStorage.getItem(name)||'null');if(old?.signature===signature)return old.key;const key=crypto.randomUUID();sessionStorage.setItem(name,JSON.stringify({signature,key}));return key;}catch{return crypto.randomUUID();}}
 function clearToken(){try{sessionStorage.removeItem('creation-pending:'+boot.dealer);}catch{}}
 async function action(fn){if(requesting)return;requesting=true;feedback.textContent='';try{await fn();}catch(e){feedback.textContent=e.message;if(dialog.open){let note=dialog.querySelector('[data-dialog-error]');if(!note){note=el('p');note.dataset.dialogError='';note.setAttribute('role','alert');dialog.querySelector('[data-studio-dialog-body]').append(note);}note.textContent=e.message;}else feedback.scrollIntoView({block:'center',behavior:'smooth'});}finally{requesting=false;}}
 async function history(){try{const b=await api('/api/creations');const list=root.querySelector('[data-studio-history]');list.replaceChildren();b.creations.forEach(c=>{const button=el('button',c.brief.slice(0,45));button.type='button';button.addEventListener('click',()=>{if(dirty&&!confirm('尚未保存的文字修改会丢失，继续打开其他创作？'))return;open(c.id);});list.append(button);});if(!b.creations.length)list.append(el('p','还没有创作记录','small muted'));}catch{}}
 async function open(id){current=id;data=null;dirty=false;hydrated=null;fingerprint='';const url=new URL(location.href);url.searchParams.set('id',id);window.history.replaceState(null,'',url);await refresh();root.querySelector('[data-studio-progress]').scrollIntoView({block:'start',behavior:'smooth'});}
 function controls(){const busy=active();form.querySelectorAll('textarea,select,input,button').forEach(n=>n.disabled=!!current);form.elements.account.disabled=!!busy;root.querySelector('[data-studio-start]').hidden=!!current;root.querySelector('[data-studio-save]').disabled=!!busy;root.querySelector('[data-studio-save-copy]').disabled=!!busy;title.disabled=!!busy;body.disabled=!!busy;}
 function button(label,fn){const b=el('button',label,'btn btn-ghost btn-sm');b.type='button';b.addEventListener('click',()=>action(fn));return b;}
 function render(){const c=data.creation,busy=active(),job=data.jobs.at(-1);root.querySelector('[data-studio-empty]').hidden=true;result.hidden=false;
 if(hydrated!==c.id){form.elements.brief.value=c.brief;form.elements.mode.value=c.mode;form.elements.count.value=String(c.image_count);form.elements.pack.value=JSON.stringify([c.brand,c.model,c.model_year]);form.elements.account.value=c.account_id||'';drawRefs(root.querySelector('[data-studio-refs]'),packRefs(),data.jobs[0]?.reference_ids||[]);hydrated=c.id;}
 if(!dirty){title.value=c.title;body.value=c.body;}
 controls();const progress=root.querySelector('[data-studio-progress]');progress.hidden=false;const bar=progress.querySelector('progress');if(busy&&job.completed===0)bar.removeAttribute('value');else bar.value=busy?Math.round(job.completed/Math.max(1,JSON.parse(job.slots).length)*100):job.state==='succeeded'?100:Math.round(job.completed/Math.max(1,JSON.parse(job.slots).length)*100);
 root.querySelector('[data-studio-phase]').textContent=(job?.phase||'已保存')+(job?.error?' · '+job.error:busy?' · 可以离开页面，稍后继续查看':'');
 root.querySelector('[data-studio-copy-note]').textContent=c.copy_state==='failed'?'文案未能完成安全核查，可以自行填写；图片已保留。':c.mode==='images'?'图片已自动保存。需要转为图文草稿时，在这里补充标题和正文。':'可调整文案，保存为草稿后仍需核查事实与人工审核。';
 const retry=root.querySelector('[data-studio-retry-copy]');retry.hidden=c.copy_state!=='failed';retry.disabled=!!busy;
 const link=root.querySelector('[data-studio-post]');link.hidden=!c.post_id;if(c.post_id)link.href='/content/posts/'+encodeURIComponent(c.post_id)+'?dealer='+encodeURIComponent(boot.dealer);
 const sig=JSON.stringify([data.selected,data.versions.map(v=>v.id),!!busy,c.cover_slot]);if(sig===fingerprint)return;fingerprint=sig;images.replaceChildren();
 for(let slot=0;slot<c.image_count;slot++){
  const section=el('article',undefined,'studio-image'),version=data.versions.find(v=>v.id===data.selected[slot]);
  if(version){const zoom=button('',()=>{showVersions(slot);});const img=el('img');img.src=imageUrl(version.id);img.alt='第 '+(slot+1)+' 张 AI 场景示意';zoom.setAttribute('aria-label','查看第'+(slot+1)+'张图片与版本');zoom.append(img);section.append(zoom);}else section.append(el('div',busy?'正在准备第 '+(slot+1)+' 张':'第 '+(slot+1)+' 张尚未完成','studio-image-placeholder'));
  section.append(el('p','第 '+(slot+1)+' 张'+(c.cover_slot===slot?' · 封面':'')+' · AI 场景示意','small'));
  const actions=el('div',undefined,'row');const regen=button(version?'重新生成':'生成这张',()=>showRegenerate(slot));regen.disabled=!!busy;actions.append(regen);
  if(version){const compare=button('查看版本',()=>showVersions(slot));actions.append(compare);const cover=button('设为封面',async()=>{await api('/api/creations/'+current,'PATCH',{revision:c.revision,cover_slot:slot});await refresh();});cover.disabled=!!busy||c.cover_slot===slot;actions.append(cover);}
  section.append(actions);images.append(section);
 }
 }
 function showVersions(slot){const out=dialog.querySelector('[data-studio-dialog-body]');out.replaceChildren();dialog.querySelector('[data-studio-dialog-title]').textContent='第 '+(slot+1)+' 张 · 版本对比';const grid=el('div',undefined,'studio-versions');
 data.versions.filter(v=>v.slot===slot).forEach((v,i)=>{const item=el('section'),img=el('img');img.src=imageUrl(v.id);img.alt='版本 '+(i+1);const download=el('a','下载图片','link');download.href=imageUrl(v.id);download.download='创作图片-'+(slot+1)+'-版本'+(i+1)+'.png';item.append(img,el('p','版本 '+(i+1)+' · '+v.prompt),download);const use=button(data.selected[slot]===v.id?'当前版本':'使用此版本',async()=>{await api('/api/creations/'+current,'PATCH',{revision:data.creation.revision,version_id:v.id});dialog.close();await refresh();});use.disabled=!!active()||data.selected[slot]===v.id;item.append(use);grid.append(item);});out.append(grid);dialog.showModal();
 }
 function showRegenerate(slot){const out=dialog.querySelector('[data-studio-dialog-body]');out.replaceChildren();dialog.querySelector('[data-studio-dialog-title]').textContent='重新生成第 '+(slot+1)+' 张';const f=el('form',undefined,'stack'),label=el('label','这张图想怎么改？'),prompt=el('textarea');prompt.rows=4;prompt.required=true;prompt.minLength=3;prompt.maxLength=1500;prompt.value=data.versions.filter(v=>v.slot===slot).at(-1)?.prompt||data.creation.brief;label.append(prompt);f.append(label);const field=el('fieldset',undefined,'studio-refs');field.append(el('legend','参考图 · 可更换同车型、同年款的图片'));const choices=el('div');field.append(choices);drawRefs(choices,packRefs(),data.jobs.at(-1)?.reference_ids||[]);f.append(field,el('p','会生成一个新版本，原图保留。每次重新生成都会调用生图服务。','small muted'));const submit=el('button','生成新版本','btn btn-ink');submit.type='submit';f.append(submit);f.addEventListener('submit',e=>{e.preventDefault();action(async()=>{const reference_ids=[...choices.querySelectorAll(':checked')].map(n=>n.value);if(!reference_ids.length)throw new Error('请选择参考图');const payload={slot,prompt:prompt.value,reference_ids};submit.disabled=true;try{await api('/api/creations/'+current+'/regenerate','POST',{...payload,request_key:token({id:current,...payload})});clearToken();dialog.close();await refresh();}finally{submit.disabled=false;}});});out.append(f);dialog.showModal();}
 async function refresh(){if(!current||polling)return;polling=true;try{const id=current,b=await api('/api/creations/'+id);if(id!==current)return;data=b;render();}catch(e){feedback.textContent=e.message;}finally{polling=false;}}
 title.addEventListener('input',()=>dirty=true);body.addEventListener('input',()=>dirty=true);
 async function saveCopy(){if(!data)return;await api('/api/creations/'+current,'PATCH',{revision:data.creation.revision,title:title.value,body:body.value});dirty=false;await refresh();}
 root.querySelector('[data-studio-retry-copy]').addEventListener('click',()=>action(async()=>{await api('/api/creations/'+current+'/retry-copy','POST',{request_key:token({id:current,retry:'copy'})});clearToken();await refresh();}));
 root.querySelector('[data-studio-save-copy]').addEventListener('click',()=>action(async()=>{await saveCopy();feedback.textContent='文字修改已保存。';}));
 root.querySelector('[data-studio-save]').addEventListener('click',()=>action(async()=>{if(!form.elements.account.value)throw new Error('请先选择文案所属账号，再保存为草稿。');if(!title.value.trim()||!body.value.trim())throw new Error('请补充标题和正文，再保存为草稿。');if(dirty)await saveCopy();await api('/api/creations/'+current+'/save-draft','POST',{revision:data.creation.revision,account_id:form.elements.account.value});feedback.textContent='已保存为待审核草稿，未安排发布。';await refresh();}));
 form.addEventListener('submit',e=>{e.preventDefault();action(async()=>{const reference_ids=[...root.querySelector('[data-studio-refs]').querySelectorAll(':checked')].map(n=>n.value);if(!reference_ids.length)throw new Error('请选择参考图');if(form.elements.mode.value==='full'&&!form.elements.account.value)throw new Error('请选择文案所属账号');const payload={mode:form.elements.mode.value,brief:form.elements.brief.value,account_id:form.elements.account.value,image_count:Number(form.elements.count.value),reference_ids};const b=await api('/api/creations','POST',{...payload,request_key:token(payload)});clearToken();await open(b.id);await history();});});
 root.querySelector('[data-studio-new]').addEventListener('click',()=>{if(dirty&&!confirm('尚未保存的文字修改会丢失，继续新建？'))return;location.href='/content/create?dealer='+encodeURIComponent(boot.dealer);});
 root.querySelector('[data-studio-close]').addEventListener('click',()=>dialog.close());
 const timer=setInterval(()=>{if(!document.hidden&&current)refresh();},2000);window.addEventListener('pagehide',()=>clearInterval(timer),{once:true});
 history();const id=new URL(location.href).searchParams.get('id');if(id)open(id);
})();
`;
