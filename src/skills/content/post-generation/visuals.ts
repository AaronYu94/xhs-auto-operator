import type { AppContext } from '../../../app/context.ts';
import type { Post } from '../../../core/types.ts';
export interface ReferenceAsset {id:string;group_id:string;brand:string;model:string;model_year:number;angle:string;kind:string;source_url:string;source_page:string;local_path:string;created_at?:string;caption?:string;color?:string}
export interface VisualItem {path:string;kind:'official'|'uploaded'|'ai_scene';label:string;source?:string;reference_ids?:string[];model?:string}
export function visualPlan(ctx: AppContext, post: Post): {mode:'official'|'ai_scene'|'cards';assets:ReferenceAsset[];topic:string} {
  const dealer=ctx.db.table('dealers').require(post.dealer_id);
  const all=ctx.db.all<ReferenceAsset>('SELECT * FROM vehicle_reference_assets WHERE group_id=? ORDER BY model_year DESC, id',dealer.group_id).filter(a=>dealer.brands.some(b=>b.toLowerCase()===a.brand.toLowerCase()));
  const text=[post.model,post.title,post.angle].filter(Boolean).join(' ');
  // Keep P7 distinct from P7+, and accept short model codes such as M03 for MONA M03.
  const models=[...new Set(all.filter(a=>{
    const names=[a.model];const short=a.model.trim().split(/\s+/).at(-1)!;
    if(short!==a.model && /^[A-Z]+\d+[A-Z+]*$/i.test(short))names.push(short);
    return names.some(name=>new RegExp('(^|[^A-Za-z0-9])'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?![A-Za-z0-9+])','i').test(text));
  }).map(a=>a.model))];
  if(models.length!==1) return {mode:'cards',assets:[],topic:'通用内容'};
  let assets=all.filter(a=>a.model===models[0]);
  const explicitYear=text.match(/20\d{2}/)?.[0];
  if(explicitYear) assets=assets.filter(a=>a.model_year===Number(explicitYear));
  else {const years=[...new Set(assets.map(a=>a.model_year))];if(years.length!==1)throw new Error('存在多个年款的素材，尚未确定本篇车型年款');}
  if(!assets.length)throw new Error('缺少对应年款素材，未使用其他年款图片替代');
  const requestedColors=new Set(assets.filter(a=>a.color && text.includes(a.color)).map(a=>a.color));
  if(requestedColors.size)assets=assets.filter(a=>!a.color || requestedColors.has(a.color));
  const scene=post.pillar==='local_life'||/海边|露营|出游|旅行|通勤场景/.test(text);
  const interior=/座舱|内饰|后排|空间|乘坐|座椅/.test(text);
  const priorities=!scene && /后排/.test(text)?['rear_seats','cabin_space','cockpit']:!scene && /后备厢|后备箱|尾箱/.test(text)?['trunk','rear_detail','rear']:!scene && /轮毂|轮胎/.test(text)?['wheels','side','front_three_quarter']:interior&&!scene?['cockpit','rear_seats','cabin_space']:['front_three_quarter','front','rear_three_quarter','rear_three_quarter_right','side','right_side','rear','front_detail','rear_detail','wheels','trunk','detail'];
  assets=assets.filter(a=>priorities.includes(a.angle)).sort((a,b)=>Number(requestedColors.has(b.color))-Number(requestedColors.has(a.color)) || priorities.indexOf(a.angle)-priorities.indexOf(b.angle) || Number(b.kind==='uploaded')-Number(a.kind==='uploaded') || (b.created_at??'').localeCompare(a.created_at??''));
  const unique=assets.filter((a,i)=>assets.findIndex(b=>b.angle===a.angle)===i);
  return {mode:scene?'ai_scene':'official',assets:unique.slice(0,4),topic:interior?'座舱与乘坐':scene?'出行场景':'外观与细节'};
}
export function visualProgress(ctx:AppContext,id:string,state:string,phase:string,detail='',manifest:VisualItem[]=[]):void {
  ctx.db.run('INSERT INTO post_visual_jobs(post_id,state,phase,detail,manifest,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET state=excluded.state,phase=excluded.phase,detail=excluded.detail,manifest=excluded.manifest,updated_at=excluded.updated_at',id,state,phase,detail,JSON.stringify(manifest),ctx.clock.iso());
}
export async function composeVisuals(ctx:AppContext,post:Post):Promise<VisualItem[]|null> {
  const plan=visualPlan(ctx,post);
  if(plan.mode==='cards')return null;
  if(!plan.assets.length)throw new Error('对应车型素材正在准备，未使用其他车型替代');
  visualProgress(ctx,post.id,'running','选择车型与角度');
  try {
    if (!ctx.contentImages?.attach) throw new Error('车型素材存储尚未就绪');
    const paths=await ctx.contentImages.attach(plan.assets.map(a=>a.local_path));
    const items:VisualItem[]=paths.map((path,i)=>({path,kind:plan.assets[i]!.kind==='official'?'official':'uploaded',label:plan.assets[i]!.angle,source:plan.assets[i]!.source_page,reference_ids:[plan.assets[i]!.id]}));
    if(plan.mode==='ai_scene') {
      if(!ctx.sceneImages)throw new Error('AI 生图服务尚未连接；已找到车型参考素材，未用文字图卡冒充场景图');
      visualProgress(ctx,post.id,'running','根据车型参考图生成场景','车型比例、灯组与轮毂保持一致');
      const a=plan.assets[0]!;
      const result=await ctx.sceneImages.generate(`Create one editorial automotive photograph, portrait composition. Subject: ${a.model_year} ${a.brand} ${a.model}. Use the supplied vehicle reference images as the exact vehicle identity. The first reference is authoritative for paint and trim; secondary views clarify geometry only: preserve body geometry, lights, windows, wheels, paint and trim. Do not mix model years or invent features. Topic for composition only: ${post.title}. Scene brief: ${post.angle || post.body.slice(0,300)}. Show the entire car, parked safely in a plausible setting. No people. No fictitious dealership, owner testimonial, prices, specifications or claims. Natural light, restrained color grading, real material textures. Add small legible Chinese text bottom right exactly "AI 场景示意". No other text. Do not copy webpage layout.`,plan.assets.slice(0,2).map(a=>a.local_path));
      items.unshift({path:result.path,kind:'ai_scene',label:'AI 场景示意',model:result.model,reference_ids:plan.assets.slice(0,2).map(a=>a.id)});
    }
    visualProgress(ctx,post.id,'ready','图片已生成，等待绑定','',items);
    return items;
  }catch(error){visualProgress(ctx,post.id,'failed','配图未完成',error instanceof Error?error.message:'图片服务暂不可用');throw error;}
}
