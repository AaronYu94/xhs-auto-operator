import { composeVisuals, visualProgress } from './visuals.ts';
import type { AppContext } from '../../../app/context.ts';
import type { Post } from '../../../core/types.ts';
import { PolicyError } from '../../../core/errors.ts';
import { resolveVehicle } from '../../operations/dealer-brain/queries.ts';

export async function composePostImages(ctx: AppContext, post: Post): Promise<string[]> {
  const generated = ctx.db.table('audit_events').findMany({entity_type:'post',entity_id:post.id},{orderBy:'created_at DESC, id DESC'}).find(e=>e.action==='post.images_generated');
  const owned = generated && JSON.stringify(generated.details.images) === JSON.stringify(post.images);
  if (post.video || (post.images?.length && !owned)) return post.images ?? [];
  if (!ctx.contentImages) return [];
  const visuals=await composeVisuals(ctx,post);
  if(visuals) return visuals.map(v=>v.path);
  const account = ctx.db.table('xhs_accounts').require(post.account_id);
  const dealer = ctx.db.table('dealers').require(post.dealer_id);
  const vehicle = post.model ? resolveVehicle(ctx, dealer.group_id, {model:post.model}) : null;
  const photos = [...new Set(vehicle && dealer.brands.includes(vehicle.brand) ? vehicle.images ?? [] : [])].filter(p=>/^https:\/\//.test(p)).slice(0,6);
  const cards = await ctx.contentImages.render({title:post.title,body:post.body,author:account.nickname});
  return [cards[0]!, ...photos, ...cards.slice(1)].slice(0,18);
}
const pending = new WeakMap<AppContext['db'],Map<string,Promise<Post>>>();
/** Add images to existing copy without rewriting it or approving publication. */
export function generatePostImages(ctx: AppContext, id: string, actor: string): Promise<Post> {
  let jobs=pending.get(ctx.db); if(!jobs){jobs=new Map();pending.set(ctx.db,jobs);}
  const prior=jobs.get(id); if(prior) return prior;
  const run=(async()=>{
    const post=ctx.db.table('posts').require(id);
    if (!['DRAFTED','CHANGES_REQUIRED','IN_REVIEW'].includes(post.status)) throw new PolicyError('invalid_post_status','只能为待审核的草稿补充图片');
    if (!post.title || !post.body) throw new PolicyError('missing_copy','请先生成内容');
    if (post.images?.length || post.video) return post;
    if (!ctx.contentImages) throw new PolicyError('image_service_unavailable','图片服务尚未就绪，已有内容已保留');
    const images=await composePostImages(ctx,post);
    return ctx.db.tx(()=>{
      const current=ctx.db.table('posts').require(id);
      if(current.updated_at!==post.updated_at || current.status!==post.status || current.images?.length) throw new PolicyError('post_changed','内容已发生变化，未覆盖已有修改');
      const updated=ctx.db.table('posts').update(id,{images,status:'DRAFTED',review:null});
      const job=ctx.db.get<{manifest:string}>('SELECT manifest FROM post_visual_jobs WHERE post_id=?',id);
      if(job) visualProgress(ctx,id,'succeeded','图文已保存，等待审核','',JSON.parse(job.manifest));
      ctx.audit.event({actor,action:'post.images_generated',entity_type:'post',entity_id:id,details:{count:images.length,images,method:job ? 'vehicle_reference_composition' : 'verified_copy_cards_and_stored_vehicle_photos',previous_status:post.status}});
      return updated;
    });
  })().finally(()=>jobs!.delete(id)); jobs.set(id,run); return run;
}
