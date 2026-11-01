/* Shared native-control behavior. All writes remain in the current mock DOM. */
(()=>{
 let nextId=0;
 const fields='input:not([type=search]),textarea,select';
 function enhance(){
  document.querySelectorAll('form').forEach(form=>{
   form.querySelectorAll(fields).forEach(field=>{
    if(!field.id)field.id='mock-field-'+(++nextId);
    if(!field.hasAttribute('maxlength')&&field.matches('input:not([readonly]),textarea'))field.maxLength=field.tagName==='TEXTAREA'?2000:120;
   });
  });
  document.querySelectorAll('.table-scroll').forEach(el=>{el.tabIndex=0;el.setAttribute('role','region');el.setAttribute('aria-label','数据表格，可横向滚动')});
  const toast=document.getElementById('toast');if(toast)toast.setAttribute('aria-atomic','true');
 }
 function clearError(field){
  field.setCustomValidity('');field.removeAttribute('aria-invalid');
  const id=field.id+'-error';document.getElementById(id)?.remove();
  const descriptions=(field.getAttribute('aria-describedby')||'').split(' ').filter(x=>x&&x!==id);
  if(descriptions.length)field.setAttribute('aria-describedby',descriptions.join(' '));else field.removeAttribute('aria-describedby');
 }
 function showError(field){
  if(!field.hasAttribute('aria-label')&&field.labels?.length){const label=[...field.labels[0].childNodes].filter(node=>node.nodeType===3).map(node=>node.textContent).join('').trim();if(label)field.setAttribute('aria-label',label)}
  const id=field.id+'-error';let error=document.getElementById(id);
  if(!error){error=document.createElement('span');error.id=id;error.className='field-error';field.insertAdjacentElement('afterend',error)}
  error.textContent=field.validity.valueMissing||!field.value.trim()?'请填写此项，不能只输入空格。':field.validationMessage;
  field.setAttribute('aria-invalid','true');
  field.setAttribute('aria-describedby',[...(new Set((field.getAttribute('aria-describedby')||'').split(' ').filter(Boolean).concat(id)))].join(' '));
 }
 function validateWhitespace(form){enhance();form.querySelectorAll('[required]').forEach(field=>{
  if(field.matches('input,textarea')&&!field.value.trim())field.setCustomValidity('请填写此项，不能只输入空格。');
 });}
 document.addEventListener('invalid',e=>{if(e.target.matches(fields)){e.preventDefault();enhance();showError(e.target);const form=e.target.form;setTimeout(()=>form?.querySelector(':invalid')?.focus())}},true);
 document.addEventListener('input',e=>{if(e.target.matches(fields))clearError(e.target)});
 document.addEventListener('change',e=>{if(e.target.matches(fields))clearError(e.target);setTimeout(enhance)});
 document.addEventListener('submit',e=>{
  validateWhitespace(e.target);
  if(!e.target.checkValidity()){e.preventDefault();e.stopImmediatePropagation();e.target.querySelector(':invalid')?.focus();return}
  const submitter=e.submitter;
  // Synchronous mock saves complete immediately; block reentry during this event only.
  if(e.target.dataset.submitting){e.preventDefault();e.stopImmediatePropagation();return}
  e.target.dataset.submitting='true';
  setTimeout(()=>{delete e.target.dataset.submitting;enhance();
   if(document.activeElement===document.body){
    const replacement=submitter?.dataset.action?document.querySelector('[data-action="'+submitter.dataset.action+'"]'):null;
    replacement?.focus({preventScroll:true});
   }
  });
 },true);
 document.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(button?.form&&(button.type==='submit'||button.dataset.action==='approve-post'))validateWhitespace(button.form);
  const action=button?.dataset.action,index=button?.dataset.index;
  const attribute=button?.hasAttribute('data-pause')?'data-pause':null;
  setTimeout(()=>{enhance();
   if(button&&!button.isConnected&&document.activeElement===document.body){
    let replacement=action?[...document.querySelectorAll('[data-action]')].find(el=>el.dataset.action===action&&el.dataset.index===index):attribute?document.querySelector('['+attribute+']'):null;
    if(!replacement&&['close-post','close-vehicle'].includes(action)){const opener=action==='close-post'?'post':'vehicle';replacement=document.querySelector('[data-action="'+opener+'"][data-index="'+button.dataset.returnIndex+'"]')}
    if(!replacement&&['archive','close-post','close-vehicle'].includes(action))replacement=document.querySelector('.tabs [aria-pressed=true]');
    if(!replacement&&button.hasAttribute('data-keep'))replacement=document.querySelector('[data-remove]');
    if(!replacement&&button.hasAttribute('data-confirm-remove'))replacement=document.querySelector('#close-detail');
    replacement?.focus({preventScroll:true});
   }
  });
 },true);
 document.addEventListener('keydown',e=>{
  const button=e.target.closest('.tabs>button,.settings-nav>button,.people>button');
  if(!button||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
  const group=button.parentElement,items=[...group.querySelectorAll(':scope>button:not(:disabled)')];
  const vertical=group.matches('.settings-nav,.people');
  if(!vertical&&['ArrowUp','ArrowDown'].includes(e.key))return;
  const i=items.indexOf(button),n=e.key==='Home'?0:e.key==='End'?items.length-1:(i+(['ArrowRight','ArrowDown'].includes(e.key)?1:-1)+items.length)%items.length;
  e.preventDefault();items[n].click();
  const selector=group.matches('.tabs')?'.tabs':group.matches('.people')?'.people':'.settings-nav';
  document.querySelector(selector)?.querySelectorAll(':scope>button')[n]?.focus();
 });
 enhance();
})();
