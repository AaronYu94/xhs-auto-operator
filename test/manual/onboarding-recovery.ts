/** Local-only fault fixture. Never connects to production or social-platform accounts. */
import { createServer } from 'node:http';
import { ACCOUNT_ONBOARDING_JS } from '../../src/server/account-onboarding-js.ts';
import { CONSOLE_CSS } from '../../src/server/assets.ts';
const fixture = String.raw`
const mode=new URLSearchParams(location.search).get('mode')||'transient';
let gets=0,starts=0,submitted=false,notesChecks=0;
const result=(data,status=200)=>Promise.resolve(new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}}));
window.fetch=async(url,options={})=>{
 const method=options.method||'GET';
 if(url.endsWith('/profile-sync')){notesChecks++;return result({state:notesChecks<3?'running':'succeeded',message:notesChecks<3?'账号已绑定，正在后台读取笔记':'笔记已同步 · 7 篇'});}
 if(method==='DELETE')return result({});
 if(url.endsWith('/confirm')){submitted=true;throw new TypeError('Simulated lost response');}
 if(method==='POST'){starts++;return result({state:'scanning',phase:'scan'});}
 gets++;
 if(submitted)return result({state:'completed',account_id:'fixture-account'});
 if(mode==='outage')return result({error:{message:'simulated outage'}},503);
 if(mode==='redirect'&&gets<=2)return result({state:'scanning',phase:'continuing_session',site:'rednote'});
 if(mode==='expiry'&&starts===1)return result({error:{code:'login_expired'}},409);
 if(mode==='duplicate')return result({error:{code:'account_already_bound',details:{account_id:'fixture-existing',dealer_id:'fixture'}}},409);
 if(gets<=2)return result({error:{message:'simulated temporary failure'}},503);
 return result({state:'verified',site:mode==='redirect'?'rednote':'mainland',profile:{nickname:'流程演练账号（模拟）',red_id:'fixture-only'}});
};`;
createServer((_req,res)=>{res.setHeader('content-type','text/html; charset=utf-8');res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>登录故障演练（本地）</title><style>${CONSOLE_CSS}</style><body style="padding:48px"><h1>流程演练，不连接真实账号</h1><p>使用正式交互代码，模拟接口异常；不会创建真实账号。</p><nav><a href="?mode=transient">断线恢复及提交响应丢失</a> · <a href="?mode=redirect">站点跳转</a> · <a href="?mode=expiry">二维码过期</a> · <a href="?mode=outage">持续故障</a> · <a href="?mode=duplicate">重复账号</a></nav><p><button class="btn btn-primary" data-account-onboard="fixture" data-dealer-name="演练门店">开始演练</button></p><script>${fixture}</script><script>${ACCOUNT_ONBOARDING_JS}</script></body></html>`);}).listen(4197,'127.0.0.1',()=>console.log('Local fixture http://127.0.0.1:4197'));
