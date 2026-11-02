import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { newId } from '../../core/ids.ts';
import { ValidationError, PolicyError } from '../../core/errors.ts';
import type { ReferenceAsset } from '../../skills/content/post-generation/visuals.ts';
import type { ServerRuntime } from '../runtime.ts';
import type { Router, RequestContext } from '../http.ts';
import { dealerFromQuery, requireRow } from './common.ts';
import { REFERENCE_ANGLES, referenceVersion, dealerCarries } from '../vehicle-reference-library.ts';
import { VEHICLE_REFERENCE_JS } from '../vehicle-reference-js.ts';
import { rasterType } from '../post-media.ts';

export function referenceImageType(bytes: Buffer): 'png'|'jpg' {
  const type=rasterType(bytes);
  if (!bytes.length || bytes.length>2*1024*1024 || !['png','jpg'].includes(type??'')) throw new ValidationError('image','请选择不超过 2 MB 的 PNG 或 JPEG 图片');
  if(type==='png') {
    if(bytes.length<45 || bytes.toString('ascii',12,16)!=='IHDR' || !bytes.subarray(-8,-4).equals(Buffer.from('IEND')))throw new ValidationError('image','图片文件不完整');
    const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
    if(!w||!h||w*h>64000000)throw new ValidationError('image','图片尺寸不合适，请使用正常尺寸的车型图片');
  } else if(bytes.at(-2)!==255 || bytes.at(-1)!==217) throw new ValidationError('image','图片文件不完整');
  return type as 'png'|'jpg';
}
export function registerVehicleReferenceRoutes(router: Router, runtime: ServerRuntime): void {
  const {ctx}=runtime;
  const scoped=(rc:RequestContext) => {
    const dealer=ctx.db.table('dealers').require(dealerFromQuery(rc,ctx));
    const asset=requireRow(ctx.db.get<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE id=? AND group_id=?',rc.params.id,dealer.group_id),'车型素材',rc.params.id);
    if(!dealerCarries(dealer, asset.brand))throw new ValidationError('brand','该素材不属于当前门店品牌');
    return asset;
  };
  const store=async(bytes:Buffer) => {
    const ext=referenceImageType(bytes), root=join(runtime.config.data_dir,'vehicle-reference','uploads');
    await mkdir(root,{recursive:true,mode:0o700});const path=join(root,randomUUID()+'.'+ext);
    await writeFile(path,bytes,{flag:'wx',mode:0o600});return path;
  };
  router.get('/assets/vehicle-references.js',()=>({body:VEHICLE_REFERENCE_JS,contentType:'text/javascript; charset=utf-8'}));
  router.get('/api/vehicle-references/:id/image',async rc=>{
    const asset=scoped(rc);
    try{return {body:await readFile(asset.local_path),contentType:asset.local_path.endsWith('.png')?'image/png':'image/jpeg'};}
    catch{return {status:404,text:'这张素材暂时无法读取，可上传替换图片'};}
  });
  router.post('/api/vehicle-references',async rc=>{
    const dealer=ctx.db.table('dealers').require(dealerFromQuery(rc,ctx));
    const brand=rc.query.get('brand')??'', input=(rc.query.get('model')??'').trim(), rawYear=rc.query.get('year')??'', angle=rc.query.get('angle')??'';
    if(!dealerCarries(dealer, brand))throw new ValidationError('brand','请选择当前门店的品牌');
    if(!input || input.length>60 || /[\x00-\x1f]/.test(input))throw new ValidationError('model','请填写正确的车型名称');
    if(!/^\d{4}$/.test(rawYear)||+rawYear<1990||+rawYear>2100)throw new ValidationError('year','请填写 1990–2100 之间的年款');
    if(!Object.hasOwn(REFERENCE_ANGLES,angle))throw new ValidationError('angle','请选择图片角度');
    const known=ctx.db.get<{model:string}>('SELECT model FROM vehicle_reference_assets WHERE group_id=? AND brand=? AND model=? COLLATE NOCASE LIMIT 1',dealer.group_id,brand,input);
    const model=known?.model??input;
    const path=await store(await rc.rawBody()),id=newId('ref');
    try {
      ctx.db.tx(()=>{
        ctx.db.run('INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,dealer.group_id,brand,model,+rawYear,angle,'uploaded','upload:'+id,'',path,ctx.clock.iso());
        ctx.audit.event({actor:rc.actor,action:'vehicle_reference.uploaded',entity_type:'vehicle_reference',entity_id:id,details:{dealer_id:dealer.id,model,year:+rawYear,angle}});
      });
      return {status:201,json:{id}};
    }catch(error){await unlink(path);throw error;}
  });
  router.post('/api/vehicle-references/:id/replace',async rc=>{
    const before=scoped(rc);
    if(rc.query.get('version')!==referenceVersion(before))throw new PolicyError('reference_changed','素材已更新，请刷新后查看最新图片');
    const path=await store(await rc.rawBody());
    try {
      ctx.db.tx(()=>{
        const current=scoped(rc);
        if(current.local_path!==before.local_path)throw new PolicyError('reference_changed','素材已更新，未覆盖其他人的修改');
        ctx.db.run("UPDATE vehicle_reference_assets SET local_path=?,kind='uploaded',source_url=?,source_page='',caption='',color='' WHERE id=?",path,'upload:'+randomUUID(),before.id);
        ctx.audit.event({actor:rc.actor,action:'vehicle_reference.replaced',entity_type:'vehicle_reference',entity_id:before.id,details:{previous:before,new_path:path}});
      });
      return {json:{id:before.id}};
    }catch(error){await unlink(path);throw error;}
  });
}
