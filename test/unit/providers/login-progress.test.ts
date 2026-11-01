import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { readLoginProgress } from '../../../src/providers/xhs/visible-login.ts';

it('accepts only known helper progress markers',()=>{
  const dir=mkdtempSync(join(tmpdir(),'login-progress-'));const p=join(dir,'qr.png');
  try{assert.equal(readLoginProgress(p),null);writeFileSync(p+'.progress','saving_session');assert.equal(readLoginProgress(p),'saving_session');writeFileSync(p+'.progress','arbitrary provider text');assert.equal(readLoginProgress(p),null);}finally{rmSync(dir,{recursive:true,force:true});}
});
it('reports observable platform states without treating disappearance of QR as login success',()=>{
  const source=readFileSync(new URL('../../../tools/xhs-visible-login/main.go',import.meta.url),'utf8');
  const script=/const loginProgressScript = `([\s\S]*?)`/.exec(source)![1];
  const node=(text:string,visible=true)=>({innerText:text,textContent:text,getClientRects:()=>visible?[{}]:[]});
  const classify=(login:any,security:any,links:any[]=[],hostname='www.xiaohongshu.com',rednote=false)=>runInNewContext('('+script+')(rednote)',{
    rednote,location:{hostname},URL,document:{querySelector:(s:string)=>s==='.login-container'?login:security,querySelectorAll:()=>links},
  });
  assert.equal(classify(node('请使用手机扫码'),null),'waiting_scan');
  assert.equal(classify(node('扫码成功，请在手机确认'),null),'waiting_confirmation');
  assert.equal(classify(null,null),'checking_session');
  assert.equal(classify(null,node('验证')),'security_check');
  assert.equal(classify(null,null,[{...node('我'),href:'https://www.xiaohongshu.com/user/profile/0123456789abcdef01234567'}]),'saving_session');
  assert.equal(classify(null,null,[],'www.rednote.com'),'unsupported_site');
  assert.equal(classify(node('请扫码'),null,[],'www.rednote.com',true),'waiting_scan');
});
