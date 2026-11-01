import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runVisibleLoginHelper } from '../../../src/providers/xhs/visible-login.ts';

it('stops a real helper process group before acknowledging cancellation', { skip: process.platform === 'win32', timeout: 8000 }, async () => {
  const dir=mkdtempSync(join(tmpdir(),'login-cancel-'));const helper=join(dir,'helper.sh');
  writeFileSync(helper,'#!/bin/sh\nsleep 30\n');chmodSync(helper,0o755);
  const controller=new AbortController();const started=Date.now();
  const timer=setTimeout(()=>controller.abort(),100);
  try {
    const result=await runVisibleLoginHelper({helperPath:helper,cookiesPath:join(dir,'cookies.json'),timeoutMs:1000,signal:controller.signal});
    assert.equal(result.ok,false);assert.match(result.detail,/cancelled/);assert.ok(Date.now()-started<5000);
  } finally {clearTimeout(timer);controller.abort();rmSync(dir,{recursive:true,force:true});}
});
