/**
 * Login agent: the console asks for a login window through a shared directory, the agent (running as the instances'
 * user) opens it with that instance's cookies and own dirs, and the result comes back the same way. A request for a
 * directory that does not exist opens nothing; a window that died with the agent is reported, not waited on forever.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { agentQrPath, requestAgentLogin, requestAgentCancel, runLoginAgent } from '../../../src/providers/xhs/login-agent.ts';
import type { VisibleLoginRequest, VisibleLoginRunner } from '../../../src/providers/xhs/visible-login.ts';

function dirs() {
  const root = mkdtempSync(join(tmpdir(), 'xhs-login-agent-'));
  const spool = join(root, 'spool');
  const data = join(root, 'xhs-mcp');
  mkdirSync(spool);
  mkdirSync(join(data, 'slot1'), { recursive: true });
  return { spool, data };
}

describe('login agent', () => {
  it('opens the window with the instance’s own session and dirs, and hands the result back', async () => {
    const { spool, data } = dirs();
    const runs: VisibleLoginRequest[] = [];
    const run: VisibleLoginRunner = async (req) => {
      runs.push(req);
      writeFileSync(req.qrPath!, 'png'); // the console can show it while the window waits
      return { ok: true, detail: 'LOGIN_OK: logged in; 18 cookies saved' };
    };
    const stop = new AbortController();
    const agent = runLoginAgent({ spoolDir: spool, dataDir: data, helperPath: '/opt/h', timeoutMs: 60_000, wrapper: ['xvfb-run', '-a'], env: { XDG_CACHE_HOME: '/opt/cache' }, pollMs: 5, run, signal: stop.signal });
    const expectedPlatformUserId = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const outcome = await requestAgentLogin({ spoolDir: spool, instance: 'slot1', timeoutMs: 60_000, pollMs: 5, expectedPlatformUserId });
    stop.abort();
    await agent;
    assert.deepEqual(outcome, { ok: true, detail: 'LOGIN_OK: logged in; 18 cookies saved' });
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.cookiesPath, join(data, 'slot1', 'cookies.json'));
    assert.equal(runs[0]!.expectedPlatformUserId, expectedPlatformUserId);
    assert.equal(runs[0]!.qrPath, agentQrPath(spool, 'slot1'));
    assert.deepEqual(runs[0]!.wrapper, ['xvfb-run', '-a']);
    assert.deepEqual(runs[0]!.env, { XDG_CACHE_HOME: '/opt/cache', HOME: join(data, 'slot1'), XDG_CONFIG_HOME: join(data, 'slot1', 'config'), TMPDIR: join(data, 'slot1', 'tmp') });
    for (const leftover of ['slot1.request', 'slot1.running', 'slot1.result']) assert.ok(!existsSync(join(spool, leftover)), leftover);
  });

  it('opens nothing for an instance directory that does not exist, or a name that is not one', async () => {
    const { spool, data } = dirs();
    let runs = 0;
    const stop = new AbortController();
    writeFileSync(join(spool, '..evil.request'), '');
    const agent = runLoginAgent({ spoolDir: spool, dataDir: data, helperPath: '/opt/h', timeoutMs: 1000, pollMs: 5, run: async () => ({ ok: true, detail: (runs++, 'x') }), signal: stop.signal });
    const outcome = await requestAgentLogin({ spoolDir: spool, instance: 'slot9', timeoutMs: 1000, pollMs: 5 });
    stop.abort();
    await agent;
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /no state directory for instance slot9/);
    assert.equal(runs, 0);
    assert.ok(!existsSync(join(spool, '..evil.request')), 'a request that names no instance is dropped');
  });

  it('a window left open by an agent that died is reported as failed when the agent comes back', async () => {
    const { spool, data } = dirs();
    writeFileSync(join(spool, 'slot1.running'), '');
    const stop = new AbortController();
    stop.abort();
    await runLoginAgent({ priorHelpersStopped: true, spoolDir: spool, dataDir: data, helperPath: '/opt/h', timeoutMs: 1000, run: async () => ({ ok: true, detail: '' }), signal: stop.signal });
    assert.equal(JSON.parse(readFileSync(join(spool, 'slot1.result'), 'utf8')).ok, false);
    assert.ok(!existsSync(join(spool, 'slot1.running')));
  });

  it('without an agent the console says so instead of waiting for the whole login', async () => {
    const { spool } = dirs();
    const outcome = await requestAgentLogin({ spoolDir: spool, instance: 'slot1', timeoutMs: 60_000, pickupMs: 20, pollMs: 5 });
    assert.equal(outcome.ok, false);
    assert.match(outcome.detail, /did not pick the request up/);
    assert.ok(!existsSync(join(spool, 'slot1.request')), 'the request is withdrawn, so a later agent does not open a stale window');
  });
});

it('acknowledges cancellation only after the active helper stops and permits a fresh request', async()=>{
 const {spool,data}=dirs();const stop=new AbortController();let starts=0;let finished=false;
 const run:VisibleLoginRunner=async req=>{starts++;if(starts>1)return {ok:true,detail:'new login'};await new Promise<void>(resolve=>{req.signal!.addEventListener('abort',()=>setTimeout(()=>{finished=true;resolve();},30),{once:true});});return {ok:false,detail:'cancelled'};};
 const agent=runLoginAgent({spoolDir:spool,dataDir:data,helperPath:'/opt/h',timeoutMs:1000,pollMs:5,run,signal:stop.signal});
 const first=requestAgentLogin({spoolDir:spool,instance:'slot1',timeoutMs:1000,pollMs:5});
 while(starts===0)await new Promise(r=>setTimeout(r,5));
 const cancelled=await requestAgentCancel(spool,'slot1',1000);assert.equal(cancelled.ok,true);assert.equal(finished,true);assert.equal((await first).ok,false);
 assert.equal((await requestAgentLogin({spoolDir:spool,instance:'slot1',timeoutMs:1000,pollMs:5})).ok,true);
 stop.abort();await agent;
});

it('does not acknowledge an orphan helper after an unmanaged agent restart',async()=>{
 const {spool,data}=dirs();writeFileSync(join(spool,'slot1.running'),'');
 const stop=new AbortController();const agent=runLoginAgent({spoolDir:spool,dataDir:data,helperPath:'/opt/h',timeoutMs:1000,pollMs:5,signal:stop.signal});
 const outcome=await requestAgentCancel(spool,'slot1',150,true);assert.equal(outcome.ok,false);assert.equal(existsSync(join(spool,'slot1.running')),true);
 stop.abort();await agent;
});

it('publishes verified site metadata without copying cookies into the console spool',async()=>{
 const {spool,data}=dirs();const stop=new AbortController();
 const agent=runLoginAgent({spoolDir:spool,dataDir:data,helperPath:'/unused',timeoutMs:1000,pollMs:5,signal:stop.signal,run:async req=>{
  writeFileSync(req.cookiesPath+'.site','rednote');writeFileSync(req.cookiesPath,'private-session');
  return {ok:true,detail:'LOGIN_OK'};
 }});
 const result=await requestAgentLogin({spoolDir:spool,instance:'slot1',timeoutMs:1000,pollMs:5});stop.abort();await agent;
 assert.equal(result.ok,true);assert.equal(readFileSync(join(spool,'slot1.site'),'utf8'),'rednote');
 assert.equal(existsSync(join(spool,'cookies.json')),false);
});
