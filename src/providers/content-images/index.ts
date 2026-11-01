/** Render verified copy as real PNG note cards. This is layout, not AI photography. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync, globSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile, readFile, rm, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
const exec = promisify(execFile);
export interface CardInput { title: string; body: string; author: string }
export interface ContentImages { render(input: CardInput): Promise<string[]>; attach?(files: string[]): Promise<string[]> }
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function cardDocuments(input: CardInput): string[] {
  const chunks: string[] = [];
  const lines = input.body.trim().split('\n').flatMap(line => {
    const chars = [...line]; const wrapped: string[] = [];
    while(chars.length) wrapped.push(chars.splice(0,21).join(''));
    return wrapped.length ? wrapped : [''];
  });
  while(lines.length) chunks.push(lines.splice(0,10).join('\n'));
  if (chunks.length > 11) throw new Error('正文过长，无法生成完整图卡；原文已保留');
  const pages = ['', ...chunks];
  return pages.map((body, i) => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>
*{box-sizing:border-box}html,body{margin:0;width:900px;height:1200px;overflow:hidden}body{background:#f5f2eb;color:#202721;font-family:'Noto Sans CJK SC','WenQuanYi Zen Hei','PingFang SC',sans-serif;padding:72px;display:flex;flex-direction:column}.top{font-size:22px;letter-spacing:3px;display:flex;justify-content:space-between;border-bottom:2px solid #202721;padding-bottom:22px}.content{flex:1;display:flex;flex-direction:column;justify-content:${i?'flex-start':'center'};padding-top:${i?'50':'0'}px}h1{font-size:${i?'38':'82'}px;line-height:1.35;font-weight:700;margin:0 0 36px;word-break:break-all;overflow-wrap:anywhere}.body{font-size:34px;line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere;margin:0}.accent{height:8px;width:72px;background:#897c50;margin-bottom:42px}.footer{font-size:23px;line-height:1.6;border-top:1px solid #c9c9bd;padding-top:22px;display:flex;justify-content:space-between;gap:24px}.author{max-width:620px}.index{white-space:nowrap}</style><body><div class="top"><span>用车 · 选车 · 日常</span><span>${String(i+1).padStart(2,'0')}</span></div><main class="content">${i?'':'<div class="accent"></div>'}<h1>${escape(input.title)}</h1>${i?`<p class="body">${escape(body)}</p>`:''}</main><footer class="footer"><span class="author">${escape(input.author)}</span><span class="index">${i+1} / ${pages.length}</span></footer></body></html>`);
}
export function createContentImages(dataDir: string): ContentImages {
  return { async attach(files) {
    const root=join(dataDir,'post-media');await mkdir(root,{recursive:true,mode:0o700});
    const out:string[]=[];
    for(const file of files){const ext=file.toLowerCase().endsWith('.png')?'png':'jpg';const path=join(root,randomUUID()+'.'+ext);await copyFile(file,path);out.push(path);}return out;
  }, async render(input) {
    const browser = [process.env.CONTENT_IMAGE_BROWSER, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ...globSync('/opt/xhs-mcp/cache/xiaohongshu-mcp/browser/*/chrome'), '/usr/bin/chromium', '/usr/bin/google-chrome'].find(p => p && existsSync(p));
    if (!browser) throw new Error('图片排版服务尚未就绪，正文和已有图片已保留');
    const root = join(dataDir, 'post-media'); await mkdir(root, {recursive:true,mode:0o700});
    const temp = await mkdtemp(join(root,'.render-')); const files: string[] = [];
    try {
      const pages = cardDocuments(input);
      for (const html of pages) {
        const path = join(root,randomUUID()+'.png');
        await writeFile(join(temp,'card.html'),html,{mode:0o600});
        await exec(browser,['--headless','--no-sandbox','--disable-gpu','--disable-background-networking','--hide-scrollbars','--no-first-run','--no-default-browser-check','--force-device-scale-factor=1','--window-size=900,1200','--user-data-dir='+join(temp,'profile'),'--screenshot='+path,pathToFileURL(join(temp,'card.html')).href],{timeout:30000,maxBuffer:1024*1024});
        files.push(path);
        const bytes=await readFile(path);
        if(bytes.length<24 || !bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new Error('图片生成失败，请稍后重试');
      }
      return files;
    } catch(error) { await Promise.all(files.map(p=>rm(p,{force:true}))); throw error; }
    finally { await rm(temp,{recursive:true,force:true}); }
  }};
}
