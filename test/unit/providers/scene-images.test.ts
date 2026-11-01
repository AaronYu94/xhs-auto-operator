import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createSceneImages } from '../../../src/providers/scene-images/index.ts';
it('sends reference bytes to image edits and persists real PNG bytes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'scene-test-'));
 try {
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1sAAAAASUVORK5CYII=','base64');
 const reference=join(dir,'ref.png');await writeFile(reference,bytes);
 const provider=createSceneImages(dir,{IMAGE_PROVIDER:'vercel',AI_GATEWAY_API_KEY:'secret'},(async(url,init)=>{
 assert.equal(url,'https://ai-gateway.vercel.sh/v1/images/edits');const body=init?.body as FormData;assert.equal(body.get('model'),'openai/gpt-image-2');assert.equal(body.getAll('image[]').length,1);
 return Response.json({data:[{b64_json:bytes.toString('base64')}]});
 }) as typeof fetch)!;
 const result=await provider.generate('reference-guided scene',[reference]);assert.deepEqual(await readFile(result.path),bytes);
 await assert.rejects(provider.generate('no reference',[]),/缺少/);
 const failed=createSceneImages(dir,{IMAGE_PROVIDER:'vercel',AI_GATEWAY_API_KEY:'secret'},(async()=>new Response('secret provider details',{status:402})) as typeof fetch)!;
 await assert.rejects(failed.generate('test',[reference]),e=>e instanceof Error && e.message.includes('402')&&!e.message.includes('secret'));
 }finally{await rm(dir,{recursive:true,force:true});}
});
it('remains disabled without configured image provider',()=>{assert.equal(createSceneImages('/tmp',{}),undefined);});
