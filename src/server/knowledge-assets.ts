/** Local knowledge and conversation-context presentation; business rules remain in the skills. */
export const KNOWLEDGE_CSS = String.raw`
.kb{max-width:1320px}.kb h2{font-size:var(--st-fs-head);margin:0 0 12px}.kb p{line-height:1.65}.kb-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin:24px 0}.kb-heading p{margin:0}.kb-layout{display:grid;grid-template-columns:minmax(240px,320px) minmax(0,1fr);border-top:1px solid var(--st-line);border-bottom:1px solid var(--st-line);margin-top:16px}.kb-register{padding:20px 20px 24px 0;border-right:1px solid var(--st-line)}.kb-detail{padding:24px;min-width:0}.kb-filters{display:grid;gap:12px}.kb-row{display:grid;gap:7px;padding:16px 12px;border-bottom:1px solid var(--st-line);color:var(--st-text);text-decoration:none;overflow-wrap:anywhere}.kb-row:hover{background:var(--st-surface-2)}.kb-row[aria-current]{background:var(--st-sunken)}.kb-row small,.kb-row span{font-size:var(--st-fs-meta);color:var(--st-text-2)}.kb-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.kb-fields label,.kb-editor>label,.kb-preview label{display:flex;flex-direction:column;gap:7px;min-width:0}.kb-fields input,.kb-fields select{width:100%;min-width:0}.kb-meta{margin:20px 0}.kb-meta>div{display:grid;grid-template-columns:72px minmax(0,1fr);gap:12px;padding:8px 0}.kb-meta dt{color:var(--st-text-2)}.kb-meta dd{margin:0;overflow-wrap:anywhere}.kb-prose{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.85;max-width:75ch;padding:20px 0;border-block:1px solid var(--st-line)}.kb-actions{margin:20px 0;flex-wrap:wrap}.kb-section{border-top:1px solid var(--st-line);padding:16px 0}.kb-section summary{cursor:pointer;font-weight:600}.kb-section[open]>summary{margin-bottom:20px}.kb-history{padding-left:20px}.kb-history li{margin:12px 0}.kb-history span{display:block;color:var(--st-text-2);margin-top:6px}.kb-preview{padding:28px 0}.kb-search-result{margin-top:20px;overflow-wrap:anywhere}.kb-search-result blockquote{margin:12px 0;padding:12px 16px;border:1px solid var(--st-line);white-space:pre-wrap}.kb-search-result article{padding:16px 0;border-top:1px solid var(--st-line)}.kb-search-result[data-status=conflict] h3{color:var(--st-bad)}.kb-search-result[data-status=clarify] h3,.kb-search-result[data-status=missing] h3{color:var(--st-warn)}
.cv-memory{border-bottom:1px solid var(--st-line);padding:12px 20px;flex-shrink:0;max-height:42%;overflow:auto}.cv-memory>summary{cursor:pointer;font-weight:600;display:list-item}.cv-memory>summary span{font-weight:400;color:var(--st-text-2);margin-left:12px}.cv-memory-body{padding-top:16px}.cv-memory .kb-meta{margin:0 0 16px}.cv-memory h3{font-size:var(--st-fs-item);margin:20px 0 12px}.cv-memory p{line-height:1.65}.cv-question{padding:12px 0;border-top:1px solid var(--st-line)}.cv-question-head{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px}.cv-question p{margin:8px 0}.cv-question-status{color:var(--st-warn);font-size:var(--st-fs-meta)}.cv-memory blockquote{margin:8px 0;white-space:pre-wrap;overflow-wrap:anywhere}.cv-memory summary{cursor:pointer}.cv-memory .kb-prose{margin:0}.cv-handoff-form{display:grid;gap:10px;max-width:640px}.cv-handoff-form textarea{min-height:64px}.cv-history-entry{padding:12px 0;border-top:1px solid var(--st-line)}.cv-history-entry dl{margin:8px 0}.im-msg[id]:target{outline:2px solid var(--st-accent);outline-offset:-2px}
@media(max-width:900px){.kb-layout{grid-template-columns:minmax(200px,260px) minmax(0,1fr)}.kb-detail{padding:20px 16px}.kb-fields{grid-template-columns:1fr}.cv-memory{padding:12px 16px}.kb-heading{align-items:flex-start}}
@media(max-width:700px){.kb-layout{display:block}.kb-register{padding:16px 0;border-right:0;border-bottom:1px solid var(--st-line)}.kb-detail{padding:24px 0}.kb-list{max-height:280px;overflow:auto}.kb-filters{grid-template-columns:1fr 1fr}.kb-filters button{grid-column:1/-1}.kb-meta>div{grid-template-columns:1fr;gap:4px}.kb-heading{flex-wrap:wrap}.cv-memory{max-height:38%}}
`;
export const KNOWLEDGE_JS = String.raw`
(() => {
  const request = async (url, body) => {
    const r = await fetch(url, {method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','x-console-request':'1'},body:JSON.stringify(body)});
    const data = await r.json();
    if (!r.ok) throw new Error(data.error?.display_message || data.error?.message || '操作未完成，请刷新核对后重试');
    return data;
  };
  const node = (tag, text) => {const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
  const labels = {answered:'找到可引用资料',missing:'缺少可用资料',conflict:'资料存在冲突',clarify:'需补充适用信息'};
  const topics = {warranty:'官方质保',configuration:'官方配置',store_policy:'门店政策',storepolicy:'门店政策',business_hours:'营业时间',businesshours:'营业时间',service:'门店服务',delivery:'交付流程',appointment_process:'预约流程',appointmentprocess:'预约流程',charging:'充电说明'};
  const fields = {knowledge:'请补充对应问题的来源资料，并审核发布。',structured_facts:'价格、库存和可预约时间需要核对门店实时业务记录。',brand:'品牌',model:'车型',model_year:'年款',trim:'配置版本',region:'地区'};
  let transitionPending=false;
  document.addEventListener('change', async e => {
    if(e.target.matches?.('[data-confirm-ack]')){e.target.closest('[data-knowledge-confirm]').querySelector('[data-confirm-submit]').disabled=transitionPending||!e.target.checked;return;}
    const fileInput=e.target.closest('[data-knowledge-file]');if(!fileInput)return;
    const form=fileInput.form, feedback=form.querySelector('[data-import-feedback]'), file=fileInput.files[0];if(!file)return;
    try {
      if(!/\.(txt|md|markdown)$/i.test(file.name))throw new Error('请选择 .txt、.md 或 .markdown 文件。');
      if(file.size>300000)throw new Error('文件超过 300 KB，请缩小后再导入。');
      const content=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      if(content.length>100000)throw new Error('正文超过 100000 字，请拆分资料后导入。');
      if(content.includes('\u0000'))throw new Error('文件含有非文本内容，请导出为 UTF-8 文本。');
      form.elements.content.value=content;
      if(!form.elements.source_locator.value)form.elements.source_locator.value=file.name;
      feedback.textContent='已导入 '+file.name+'，请核对正文后保存草稿。';
    }catch(error){feedback.textContent=error.message;fileInput.value='';}
  });
  document.addEventListener('submit', async e => {
    const form=e.target.closest('[data-knowledge-save],[data-knowledge-search],[data-handoff-form]');if(!form)return;e.preventDefault();
    const feedback=form.querySelector('[data-knowledge-feedback]'), button=e.submitter||form.querySelector('button[type=submit]');
    const body={};
    for(const input of form.elements){if(!input.name||input.type==='file')continue;const value=input.value.trim();if(input.required&&!value){feedback.textContent='请填写必填项。';input.focus();return;}if(value)body[input.name]=['model_year','expected_version'].includes(input.name)?Number(value):input.value;else if(form.hasAttribute('data-knowledge-save')&&['model','model_year','trim','region','valid_from','valid_until'].includes(input.name))body[input.name]=null;}
    button.disabled=true;button.setAttribute('aria-busy','true');feedback.textContent='正在处理…';
    try{
      const data=await request(form.dataset.url,body);
      if(form.hasAttribute('data-knowledge-save')){location.href='/knowledge?dealer='+encodeURIComponent(form.dataset.dealer)+'&document='+encodeURIComponent(data.document.id);return;}
      if(form.hasAttribute('data-handoff-form')){location.reload();return;}
      const result=data.result, target=form.parentElement.querySelector('[data-knowledge-results]');target.replaceChildren();target.dataset.status=result.status;
      target.append(node('h3',labels[result.status]||result.status));
      if(result.status==='answered')for(const fact of result.facts)target.append(node('blockquote',fact.claim));
      if(result.missing.length)target.append(node('p',result.missing.map(x=>fields[x]||x).join('、')));
      if(result.conflicts.length)target.append(node('p','请核对并归档不再适用的来源，或修订适用范围。冲突主题：'+result.conflicts.map(x=>topics[x]||x).join('、')));
      for(const d of result.documents){const article=node('article'), link=node('a',d.title+' · v'+d.version);link.href='/knowledge?dealer='+encodeURIComponent(form.dataset.dealer)+'&document='+encodeURIComponent(d.id);article.append(link,node('p','来源：'+d.source+' · '+d.source_locator),node('p','适用：'+[d.brand,d.model,d.model_year,d.trim,d.region].filter(x=>x!=null).join(' · ')),node('blockquote',d.content));target.append(article);}
      feedback.textContent='试查完成';
    }catch(error){feedback.textContent=error.message;}finally{button.disabled=false;button.removeAttribute('aria-busy');}
  });
  let transitionButton=null;
  const closeConfirmation=()=>{
    if(transitionPending)return;
    const panel=document.querySelector('[data-knowledge-confirm]');if(!panel)return;
    panel.hidden=true;
    if(transitionButton){transitionButton.setAttribute('aria-expanded','false');transitionButton.focus();}
    transitionButton=null;
  };
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&transitionButton&&!transitionPending){e.preventDefault();closeConfirmation();}});
  document.addEventListener('click',async e=>{
    if(e.target.closest('[data-confirm-cancel]')){closeConfirmation();return;}
    const button=e.target.closest('[data-knowledge-transition]');
    const panel=document.querySelector('[data-knowledge-confirm]');if(!panel)return;
    const confirm=panel.querySelector('[data-confirm-submit]');
    if(button){
      if(transitionPending||button.disabled)return;
      if(transitionButton)transitionButton.setAttribute('aria-expanded','false');
      transitionButton=button;const publish=button.dataset.knowledgeTransition==='publish';
      panel.querySelector('[data-confirm-title]').textContent=publish?'审核并发布此版本':'归档此版本';
      panel.querySelector('[data-confirm-description]').textContent=publish?'发布后，此版本将用于回复，并替代先前已发布版本。':'归档后，此版本将不再用于回复。历史引用记录会保留。';
      panel.querySelector('[data-confirm-ack-label]').hidden=!publish;
      panel.querySelector('[data-confirm-ack]').checked=false;panel.querySelector('[data-confirm-ack]').disabled=false;
      confirm.textContent=publish?'确认审核并发布':'确认归档';confirm.disabled=publish;
      panel.querySelector('[data-knowledge-feedback]').textContent='';
      panel.hidden=false;button.setAttribute('aria-expanded','true');
      panel.querySelector(publish?'[data-confirm-ack]':'[data-confirm-cancel]').focus();return;
    }
    if(!e.target.closest('[data-confirm-submit]')||!transitionButton||transitionPending||confirm.disabled)return;
    if(transitionButton.dataset.knowledgeTransition==='publish'&&!panel.querySelector('[data-confirm-ack]').checked)return;
    const cancel=panel.querySelector('[data-confirm-cancel]'),feedback=panel.querySelector('[data-knowledge-feedback]');
    transitionPending=true;panel.querySelector('[data-confirm-ack]').disabled=true;confirm.disabled=true;cancel.disabled=true;transitionButton.disabled=true;confirm.setAttribute('aria-busy','true');feedback.textContent='正在处理…';
    try{await request(transitionButton.dataset.url,{});location.reload();}
    catch(error){transitionPending=false;feedback.textContent=error.message;const ack=panel.querySelector('[data-confirm-ack]');ack.disabled=false;confirm.disabled=transitionButton.dataset.knowledgeTransition==='publish'&&!ack.checked;cancel.disabled=false;transitionButton.disabled=false;confirm.removeAttribute('aria-busy');}
  });
})();
`;
