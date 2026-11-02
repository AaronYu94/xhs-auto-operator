import { it } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { CONTACT_RESULTS_JS } from '../../../src/server/contact-results-assets.ts';

it('batch click snapshots selection, refuses concurrent submissions, and restores controls on failure',async()=>{
 const handlers:Record<string,(event:unknown)=>Promise<void>>={};
 const box={checked:true,disabled:false,value:'lead-a',dataset:{revision:'2'}};
 const button={disabled:false,dataset:{contactAction:'assign'}};
 const sales={value:'张销售',disabled:false,focus(){}};
 const feedback={textContent:'',dataset:{}},count={textContent:''};
 const root={dataset:{dealer:'dealer-a'},querySelectorAll:(s:string)=>s==='[data-contact-select]'?[box]:[button],querySelector:(s:string)=>s==='[data-contact-all]'?null:s==='[data-contact-salesperson]'?sales:s==='.cr-feedback'?feedback:count,addEventListener:(name:string,fn:typeof handlers[string])=>handlers[name]=fn};
 const requests:unknown[]=[];let reject!:(error:Error)=>void;
 runInNewContext(CONTACT_RESULTS_JS,{document:{querySelector:()=>root},fetch:(_url:string,options:{body:string})=>{requests.push(JSON.parse(options.body));return new Promise((_resolve,fail)=>reject=fail);},location:{reload(){throw new Error('must not reload on failure');}}});
 const event={target:{closest:(s:string)=>s==='[data-contact-action]'?button:null}};
 const pending=handlers.click(event);assert.equal(box.disabled,true);assert.equal(sales.disabled,true);await handlers.click(event);assert.equal(requests.length,1);
 box.checked=false;reject(new Error('结果未知，请刷新'));await pending;
 assert.deepEqual(requests[0],{dealer_id:'dealer-a',action:'assign',items:[{id:'lead-a',revision:2}],salesperson:'张销售'});
 assert.equal(box.disabled,false);assert.equal(sales.disabled,false);assert.match(feedback.textContent,/刷新/);assert.equal(button.disabled,true);
});
