/** One preview/edit/confirmation flow used by workspace, operations and Rovi. */
export const GOAL_PREVIEW_JS = `(() => {
  const form=document.querySelector('form[data-goal-preview]');if(!form)return;
  const input=form.elements.text,dealer=form.elements.dealer_id.value,result=form.querySelector('[data-goal-preview-result]');
  let preview=null,busy=false,version=0,additions=[];
  const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text)n.textContent=text;if(cls)n.className=cls;return n;};
  const error=message=>{const n=el('p',message,'form-error');n.setAttribute('role','alert');result.append(n);};
  const button=(text,action)=>{const b=el('button',text,'btn btn-secondary btn-sm');b.type='button';b.addEventListener('click',action);return b;};
  const invalidate=()=>{preview=null;additions=[];version++;result.replaceChildren();};
  input.addEventListener('input',invalidate);
  const draft=new URLSearchParams(location.search).get('draft');if(draft){input.value=draft;input.focus();const url=new URL(location.href);url.searchParams.delete('draft');history.replaceState(null,'',url);}
  const call=async(url,body)=>{const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json','x-console-request':'1'},credentials:'same-origin',body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw new Error((d.error?.display_message||d.error?.message||'请求未完成，请重试').replace(/^[A-Za-z_.0-9]+: /,''));return d;};
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy)return;busy=true;invalidate();const current=version,text=input.value;const submit=form.querySelector('[type=submit]');submit.disabled=true;result.textContent='正在检查范围…';
    try{const data=await call('/api/goals/preview',{dealer_id:dealer,text});if(current!==version)return;preview=data;render();}
    catch(e){result.replaceChildren();error(e.message);}
    finally{busy=false;submit.disabled=false;}
  });
  function render(){
    result.replaceChildren();additions=[];
    if(preview.summary)result.append(el('h3','确认搜索范围：'+preview.summary,'section-title'));
    for(const w of preview.warnings||[])result.append(el('p',w.message,w.blocking?'form-error':'small muted'));
    if(!preview.can_confirm){result.append(button('返回修改目标',()=>{input.focus();input.select();}));return;}
    result.append(el('p','建议用词（取消勾选可移除）','small'));
    const list=el('div');list.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;max-height:320px;overflow:auto;padding:8px 0';
    preview.queries.forEach(q=>{const label=el('label');label.style.cssText='display:flex;gap:8px;align-items:start;font-size:13px';const c=el('input');c.type='checkbox';c.checked=true;c.value=q.key;c.dataset.queryKey='';label.append(c,el('span',q.text));list.append(label);});result.append(list);
    const edits=el('div');edits.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin:16px 0';
    const base=el('select');base.setAttribute('aria-label','添加用词的基础词');for(const q of preview.queries){const o=el('option',q.text);o.value=q.key;base.append(o);}
    const suffix=el('select');suffix.setAttribute('aria-label','补充购车问题');for(const s of preview.addition_suffixes){const o=el('option',s);o.value=s;suffix.append(o);}
    const added=el('div');
    edits.append(base,suffix,button('添加搜索词',()=>{const a={base_key:base.value,suffix:suffix.value};if(additions.some(x=>x.base_key===a.base_key&&x.suffix===a.suffix))return;additions.push(a);const row=el('p',preview.queries.find(q=>q.key===a.base_key).text+' '+a.suffix);row.append(button('移除',()=>{additions=additions.filter(x=>x!==a);row.remove();}));added.append(row);}));
    result.append(el('p','添加用词：选择基础词，再补充一个购车问题，保持已确认的范围。','small muted'),edits,added);
    const actions=el('div');actions.style.cssText='display:flex;flex-wrap:wrap;gap:8px;margin-top:16px';
    actions.append(button('返回修改目标',()=>{invalidate();input.focus();input.select();}));
    const confirm=button('确认范围并启动',async()=>{
      if(busy||!preview)return;
      const keys=[...list.querySelectorAll('input:checked')].map(c=>c.value);if(!keys.length&&!additions.length){error('至少保留一个搜索词');return;}
      busy=true;const controls=[...form.querySelectorAll('button,input,select')];controls.forEach(b=>b.disabled=true);
      try{const data=await call('/api/goals',{dealer_id:dealer,text:input.value,confirmation:{fingerprint:preview.fingerprint,selected_keys:keys,additions}});preview=null;result.replaceChildren(el('h3','本次寻客任务已启动'));const run=el('a','查看本次任务','btn btn-primary');run.href='/system/runs/'+encodeURIComponent(data.run.id)+'?dealer='+encodeURIComponent(dealer);const leads=el('a','查看本次线索','btn btn-secondary');leads.href='/leads?'+new URLSearchParams({dealer,workflow_run_id:data.run.id});result.append(run,leads);result.scrollIntoView({behavior:'smooth',block:'center'});}
      catch(e){error(e.message);actions.querySelectorAll('button').forEach(b=>b.disabled=false);}
      finally{busy=false;controls.forEach(b=>b.disabled=false);}
    });confirm.className='btn btn-primary';actions.append(confirm);result.append(actions);
  }
})();`;
