import { it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRuntime } from '../../../src/app/bootstrap.ts';
import { loadConfig } from '../../../src/app/config.ts';
import { startServer } from '../../../src/server/app.ts';
it('creation APIs and images require login and all mutations retain CSRF protection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-auth-'));
  const runtime = await createRuntime(
    loadConfig({
      APP_ENV: 'test',
      DATABASE_PATH: ':memory:',
      DATA_DIR: dir,
      CONSOLE_PASSWORD: 'test-password',
      SESSION_SECRET: 'test-studio-secret-with-more-than-32-characters',
      SCHEDULER_ENABLED: 'false',
      LOG_LEVEL: 'silent',
    }),
  );
  const server = await startServer(runtime, { host: '127.0.0.1', port: 0 });
  try {
    for (const path of [
      '/api/creations?dealer=unknown',
      '/api/creations/missing/images/missing?dealer=unknown',
    ])
      assert.equal((await fetch(server.url + path)).status, 401);
    assert.equal(
      (
        await fetch(server.url + '/api/creations', {
          method: 'POST',
          headers: { 'x-console-request': '1', 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      401,
    );
    const login = await fetch(server.url + '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-console-request': '1' },
      body: new URLSearchParams({ name: '测试', password: 'test-password', next: '/' }).toString(),
    });
    const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
    assert.equal(
      (
        await fetch(server.url + '/api/creations', {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json' },
          body: '{}',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await fetch(server.url + '/api/creations', {
          method: 'POST',
          headers: { cookie, 'content-type': 'application/json', 'x-console-request': '1' },
          body: '{}',
        })
      ).status,
      422,
    );
  } finally {
    await server.close();
    await runtime.close();
    await rm(dir, { recursive: true, force: true });
  }
});
