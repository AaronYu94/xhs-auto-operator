/** Recover only missing avatar metadata from already stored public content; no external calls or account changes. */
import {createAppContext} from '../src/app/context.ts';
import {xhsImageUrl} from '../src/server/api/media.ts';
const [dbPath,dealerId,mode]=process.argv.slice(2);
if(!dbPath||!dealerId)throw Error('Usage: node scripts/backfill-lead-avatars.ts DB DEALER [--apply]');
const ctx=createAppContext({dbPath});
try {
 ctx.db.table('dealers').require(dealerId);
 const updates:{id:string;url:string}[]=[];
 const leads=ctx.db.table('leads').findMany({dealer_id:dealerId});
 for(const lead of leads){
  if(lead.avatar_url?.trim())continue;
  const rows=ctx.db.all<{raw:string}>(`SELECT raw FROM public_comments WHERE author_platform_user_id=? UNION ALL SELECT raw FROM public_posts WHERE author_platform_user_id=?`,lead.platform_user_id,lead.platform_user_id);
  for(const row of rows){
   let raw;try{raw=JSON.parse(row.raw);}catch{continue;}
   const author=raw.userInfo??raw.user_info??raw.user??raw.author;
   if(!author)continue;
   const identity=author.userId??author.user_id??author.id;
   if(String(identity??'')!==lead.platform_user_id)continue;
   const url=xhsImageUrl(author.avatar??author.avatar_url??author.avatarUrl??author.image);
   if(url){updates.push({id:lead.id,url:url.href});break;}
  }
 }
 if(mode==='--apply')ctx.db.tx(()=>{for(const u of updates)ctx.db.run("UPDATE leads SET avatar_url=? WHERE id=? AND (avatar_url IS NULL OR trim(avatar_url)='')",u.url,u.id);ctx.audit.event({actor:'avatar-recovery',action:'lead.avatars_recovered',entity_type:'dealer',entity_id:dealerId,details:{count:updates.length}});});
 console.log(JSON.stringify({mode:mode==='--apply'?'applied':'preview',total:leads.length,existing:leads.filter(l=>l.avatar_url?.trim()).length,recoverable:updates.length}));
}finally{ctx.db.close();}
