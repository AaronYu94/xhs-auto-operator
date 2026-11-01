/** Real image editing through the existing AI Gateway. No image is synthesized when disabled. */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
export interface SceneImages { generate(prompt: string, references: string[]): Promise<{path:string;model:string}> }
export function createSceneImages(dataDir: string, env: Record<string,string|undefined>, fetchImpl: typeof fetch = fetch): SceneImages | undefined {
  if (env.IMAGE_PROVIDER !== 'vercel' || !env.AI_GATEWAY_API_KEY) return undefined;
  const key=env.AI_GATEWAY_API_KEY, model=env.IMAGE_MODEL || 'openai/gpt-image-2';
  return {async generate(prompt,references) {
    if(!references.length) throw new Error('缺少对应车型参考图，未生成虚构车型');
    const form=new FormData();form.set('model',model);form.set('prompt',prompt);form.set('n','1');form.set('size','1024x1536');
    for(const file of references.slice(0,3)) {
      const bytes=await readFile(file);
      if(bytes.length>12*1024*1024) throw new Error('车型参考图过大');
      form.append('image[]',new Blob([bytes],{type:file.endsWith('.png')?'image/png':'image/jpeg'}),file.endsWith('.png')?'reference.png':'reference.jpg');
    }
    const response=await fetchImpl('https://ai-gateway.vercel.sh/v1/images/edits',{method:'POST',headers:{authorization:'Bearer '+key},body:form,signal:AbortSignal.timeout(240000)});
    if(!response.ok) throw new Error(`AI 生图服务暂不可用（${response.status}），已保留原文和素材`);
    const result=await response.json() as {data?:{b64_json?:string}[]};
    const encoded=result.data?.[0]?.b64_json;
    if(!encoded || encoded.length>40*1024*1024) throw new Error('生图服务未返回可用图片');
    const bytes=Buffer.from(encoded,'base64');
    const png=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
    const jpg=bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
    if(!png&&!jpg) throw new Error('生图服务返回的不是 PNG/JPEG');
    const root=join(dataDir,'post-media');await mkdir(root,{recursive:true,mode:0o700});
    const path=join(root,randomUUID()+(png?'.png':'.jpg'));await writeFile(path,bytes,{mode:0o600,flag:'wx'});
    return {path,model};
  }};
}
