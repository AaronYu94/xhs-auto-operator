import {it} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync('tools/rednote-compat/identity.go','utf8');
const basic=/const identityBasicScript = `([\s\S]*?)`/.exec(source)![1];
it('extracts basic identity without a notes store and rejects a different profile/origin',()=>{
 const expected='https://www.rednote.com/user/profile/5a5ad21f4eacab4fe4b19852';
 const read=(href:string)=>runInNewContext(`(${basic})(expected)`,{URL,expected,location:{href},window:{__INITIAL_STATE__:{user:{userPageData:{value:{basicInfo:{nickname:'Zero notes',redId:'123'}}}}}}});
 assert.equal(JSON.parse(read(expected+'?tab=note')).userBasicInfo.nickname,'Zero notes');
 assert.equal(read(expected.replace('www.rednote.com','evil.test')),'');assert.equal(read(expected+'/different'),'');
});

it('handles hydrated plain userPageData as well as ref-wrapped data',()=>{
 const expected='https://www.rednote.com/user/profile/5a5ad21f4eacab4fe4b19852?xsec_source=pc_user';
 const profile={basicInfo:{nickname:'Hydrated',redId:'123'}};
 for(const value of [profile,{value:profile},{_value:profile}]){
  const data=runInNewContext(`(${basic})(expected)`,{URL,expected,location:{href:expected},window:{__INITIAL_STATE__:{user:{userPageData:value}}}});
  assert.equal(JSON.parse(data).userBasicInfo.nickname,'Hydrated');
 }
});
