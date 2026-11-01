export const VEHICLE_REFERENCE_JS = String.raw`
(() => {
 const root=document.querySelector('[data-reference-library]'); if(!root)return;
 const status=root.querySelector('[data-reference-status]'), progress=root.querySelector('progress');
 const upload=root.querySelector('[data-reference-upload]');
 upload.elements.image.addEventListener('change',()=>{root.querySelector('[data-reference-filename]').textContent=upload.elements.image.files[0]?.name||'尚未选择图片';});
 const storageKey='reference-result:'+root.dataset.dealer;
 try { status.textContent=sessionStorage.getItem(storageKey)||'';sessionStorage.removeItem(storageKey); if(status.textContent)setTimeout(()=>{status.textContent="";},6000); } catch {}
 root.querySelector('[data-reference-add]').addEventListener('click',()=>{root.querySelector('details').open=true;upload.elements.model.focus();});
 const dialog=root.querySelector('dialog');
 root.querySelectorAll('[data-reference-preview]').forEach(button=>button.addEventListener('click',()=>{
   dialog.querySelector('img').src=button.dataset.referencePreview;
   dialog.querySelector('[data-reference-caption]').textContent=button.dataset.caption;
   dialog.showModal();
 }));
 dialog.querySelector('[data-reference-close]').addEventListener('click',()=>dialog.close());
 const filters=['model','year','angle'].map(k=>root.querySelector('[data-reference-'+k+']'));
 const groups=[...root.querySelectorAll('[data-reference-group]')];
 function loadVisible(group){if(!group.open)return;group.querySelectorAll('figure:not([hidden]) img[data-reference-src]').forEach(img=>{img.src=img.dataset.referenceSrc;delete img.dataset.referenceSrc;});}
 groups.forEach(group=>group.addEventListener('toggle',()=>loadVisible(group)));
 function filterReferences(){
   const [model,year,angle]=filters.map(el=>el?.value||'');let shown=0;
   groups.forEach(group=>{
     const matching=[];group.querySelectorAll('figure').forEach(figure=>{figure.hidden=!!angle&&figure.dataset.referenceAngleItem!==angle||!!year&&figure.dataset.year!==year;if(!figure.hidden)matching.push(figure);});
     group.hidden=!!model&&group.dataset.model!==model||matching.length===0;
     group.querySelectorAll('[data-reference-year-group]').forEach(section=>{section.hidden=!section.querySelector('figure:not([hidden])');});
     if(!group.hidden){
       shown+=matching.length;
       const preview=matching[0].querySelector('[data-reference-preview]'),cover=group.querySelector('[data-reference-cover]');
       cover.src=preview.dataset.referencePreview;cover.alt=preview.querySelector('img').alt;
       group.querySelector('[data-reference-count]').textContent=matching.length+' 张素材 · '+new Set(matching.map(f=>f.dataset.referenceAngleItem)).size+' 个角度';
       loadVisible(group);
     }
   });root.querySelector('[data-reference-empty]').hidden=shown>0;
 }
 filters.forEach(el=>el?.addEventListener('change',filterReferences));
 let busy=false;
 async function send(file,url) {
   if(busy)return;
   if(!file || file.size>2*1024*1024 || !['image/png','image/jpeg'].includes(file.type)){status.textContent='请选择不超过 2 MB 的 PNG 或 JPEG 图片。';return;}
   busy=true;const controls=[...root.querySelectorAll('input,select,button')];const previous=controls.map(e=>e.disabled);controls.forEach(e=>e.disabled=true);
   progress.hidden=false;progress.max=100;progress.value=0;status.textContent='正在上传图片…';
   try {
     await new Promise((resolve,reject)=>{
       const request=new XMLHttpRequest();request.open('POST',url);request.setRequestHeader('content-type',file.type);request.setRequestHeader('x-console-request','1');request.timeout=45000;
       request.upload.onprogress=e=>{if(e.lengthComputable)progress.value=Math.round(e.loaded/e.total*100);};
       request.upload.onload=()=>{progress.removeAttribute('value');status.textContent='正在保存素材…';};
       request.onerror=request.ontimeout=()=>reject(new Error('暂时无法确认保存结果。请刷新素材库查看，原有图片不会被删除。'));
       request.onload=()=>{if(request.status>=200&&request.status<300)resolve();else{let message='图片未保存，请稍后重试。';try{message=JSON.parse(request.responseText).error?.message||message;}catch{}reject(new Error(message));}};
       request.send(file);
     });
     const message='素材已保存，后续生成会自动选用；已有草稿保持不变。';status.textContent=message;
     try{sessionStorage.setItem(storageKey,message);}catch{}
     location.reload();
   }catch(error){status.textContent=error.message;}
   finally{busy=false;progress.hidden=true;controls.forEach((e,i)=>e.disabled=previous[i]);}
 }
 upload.addEventListener('submit',event=>{
   event.preventDefault();if(!upload.reportValidity())return;
   const params=new URLSearchParams({dealer:root.dataset.dealer,brand:upload.elements.brand.value,model:upload.elements.model.value.trim(),year:upload.elements.year.value,angle:upload.elements.angle.value});
   send(upload.elements.image.files[0],'/api/vehicle-references?'+params);
 });
 root.querySelectorAll('[data-reference-replace]').forEach(input=>input.addEventListener('change',()=>{
   if(!input.files.length)return;
   send(input.files[0],'/api/vehicle-references/'+encodeURIComponent(input.dataset.referenceReplace)+'/replace?'+new URLSearchParams({dealer:root.dataset.dealer,version:input.dataset.version}));
 }));
})();
`;
