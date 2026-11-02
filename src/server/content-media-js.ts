export const CONTENT_MEDIA_JS = String.raw`
(() => {
  document.querySelectorAll('[data-post-media]').forEach(root => {
    const id = root.dataset.postMedia;
    const values = root.querySelector('[data-media-values]');
    const grid = root.querySelector('[data-media-grid]');
    const feedback = root.querySelector('[data-media-feedback]');
    const upload = root.querySelector('[data-image-upload]');
    const cover = document.querySelector('[data-post-cover]');
    let busy = false;
    let manifest = [];
    let selected = null;
    const progress = root.querySelector('[data-visual-progress]');
    let polling = false;
    async function visualStatus() {
      if (polling || document.hidden) return;
      polling = true;
      try {
        const response = await fetch('/api/posts/'+encodeURIComponent(id)+'/visual-status');
        if (!response.ok) return;
        const {job} = await response.json();
        if (!job) return;
        const changed = JSON.stringify(manifest) !== JSON.stringify(job.manifest || []);
        manifest = job.manifest || [];
        const active = job.state === 'running' || job.state === 'ready';
        progress.hidden = !active && job.state !== 'failed';
        progress.querySelector('progress').hidden = !active;
        progress.querySelector('[data-visual-phase]').textContent = job.phase + (job.state === 'failed' && job.detail ? ' · '+job.detail : '');
        if (changed && !busy) render();
      } catch { /* Keep existing media visible through transient network failures. */ }
      finally { polling = false; }
    }
    visualStatus();
    const poll = setInterval(visualStatus, 2500);
    window.addEventListener('pagehide', () => clearInterval(poll), {once:true});
    const paths = () => values.value.split('\n').map(x => x.trim()).filter(Boolean);
    const persistedPaths = paths();
    const preview = (path) => {
      const name = path.split('/').pop();
      if (path.includes('/post-media/') && /^[a-f0-9-]{36}\.(png|jpg|webp)$/.test(name)) {
        const img = document.createElement('img'); img.src = '/api/posts/' + encodeURIComponent(id) + '/image/' + name; img.alt = '笔记图片';
        img.addEventListener('error', () => { const p = document.createElement('p'); p.textContent = '图片暂时无法预览'; img.replaceWith(p); }); return img;
      }
      if (/^https:\/\//.test(path)) { const img=document.createElement('img'); img.src='/media/vehicle-image?src='+encodeURIComponent(path); img.alt='车型素材'; img.addEventListener('error',()=>{const p=document.createElement('p');p.textContent='素材链接暂时不可读';img.replaceWith(p);}); return img; }
      const attachedIndex = persistedPaths.indexOf(path);
      if (attachedIndex >= 0) { const img=document.createElement('img');img.src='/api/posts/'+encodeURIComponent(id)+'/cover?index='+attachedIndex;img.alt='笔记图片';img.addEventListener('error',()=>{const note=document.createElement('p');note.textContent='图片暂时无法预览';img.replaceWith(note);});return img; }
      const p = document.createElement('div'); p.className = 'post-media-placeholder'; p.textContent = path ? '已保存素材 · 当前无法预览' : '添加图片后预览封面'; return p;
    };
    function render() {
      const list = paths(); grid.replaceChildren();
      if (cover) cover.replaceChildren(preview(list.includes(selected) ? selected : list[0] || ''));
      list.forEach((path, i) => {
        const figure = document.createElement('figure'); const inspect = document.createElement('button'); inspect.type = 'button'; inspect.className = 'post-media-inspect'; inspect.setAttribute('aria-label', '预览第'+(i+1)+'张图片'); inspect.append(preview(path)); inspect.addEventListener('click', () => { selected = path; render(); }); figure.append(inspect);
        const caption = document.createElement('figcaption'); const label = document.createElement('span'); const meta = manifest.find(item => item.path === path); label.textContent = (i === 0 ? '封面' : '第 ' + (i+1) + ' 张') + (meta ? ' · ' + (meta.kind === 'ai_scene' ? 'AI 场景示意' : meta.kind === 'uploaded' ? '用户素材' : '官网素材') : ''); caption.append(label);
        if (upload) [['前移', -1], ['后移', 1], ['移除', 0]].forEach(([name, delta]) => {
          const b = document.createElement('button'); b.type='button'; b.className='btn btn-ghost btn-sm'; b.textContent=name; b.setAttribute('aria-label', name + '第' + (i+1) + '张图片');
          b.disabled = busy || delta === -1 && i === 0 || delta === 1 && i === list.length-1;
          b.addEventListener('click', () => { const next=paths(); if(delta===0) next.splice(i,1); else [next[i],next[i+delta]]=[next[i+delta],next[i]]; values.value=next.join('\n'); render(); feedback.textContent='顺序已调整，点击保存后生效。'; }); caption.append(b);
        }); figure.append(caption); grid.append(figure);
      });
    }
    values.addEventListener('input', render); render();
    async function uploadFiles(files) {
      if(busy)return;
      files=Array.from(files || []);
      if (!files.length) return;
      if (files.length + paths().length > 18 || files.some(f => f.size > 2*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(f.type))) { feedback.textContent='请选择 PNG、JPEG 或 WebP；最多18张，每张不超过2 MB。'; upload.value=''; return; }
      busy=true;
      const controls = Array.from(root.querySelectorAll('input,textarea,button'));
      const prior = controls.map(el => el.disabled);
      controls.forEach(el => el.disabled=true);
      try {
        // Preserve any pending reorder/removal before appending new uploads.
        const saved = await fetch('/api/posts/'+encodeURIComponent(id)+'/images', {method:'POST',headers:{'content-type':'application/json','x-console-request':'1'},body:JSON.stringify({images:paths()})});
        if(!saved.ok) throw new Error('保存失败');
        for(const file of files) {
          feedback.textContent='正在上传 '+file.name+'…';
          const response = await fetch('/api/posts/'+encodeURIComponent(id)+'/upload-image',{method:'POST',headers:{'content-type':file.type,'x-console-request':'1'},body:file});
          if(!response.ok) throw new Error('上传失败');
          const result=await response.json(); values.value=result.post.images.join('\n'); render();
        }
        feedback.textContent='图片已上传并保存。';
      } catch { feedback.textContent='未能完成上传。已保存的图片保留，请检查登录和网络后重试。'; }
      finally { busy=false; controls.forEach((el,i) => el.disabled=prior[i]); upload.value=''; render(); }
    }
    upload?.addEventListener('change',()=>uploadFiles(upload.files));
    const drop=root.querySelector('[data-image-drop]');
    drop?.addEventListener('dragover',e=>{e.preventDefault();if(!busy)drop.classList.add('is-dragging');});
    drop?.addEventListener('dragleave',()=>drop.classList.remove('is-dragging'));
    drop?.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('is-dragging');uploadFiles(e.dataTransfer?.files);});
  });
})();
`;
