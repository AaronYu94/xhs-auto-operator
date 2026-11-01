import { it } from 'node:test';
import assert from 'node:assert/strict';
import { reviewPost } from '../../../src/skills/content/content-review/index.ts';
import { setupContent, setPublishPolicy } from './helpers.ts';
import {
  retryCreationCopy,
  startCreation,
  creation,
  regenerateCreation,
  editCreation,
  saveCreationDraft,
  recoverCreations,
  closeCreations,
  type ImageVersion,
  type CreationJob,
} from '../../../src/operator/content-creation.ts';
import { CREATION_JS } from '../../../src/server/creation-js.ts';
function setup() {
  const s = setupContent(),
    d = s.ctx.db.table('dealers').require(s.dealerId);
  for (const [id, model, year] of [
    ['r1', 'i3', 2026],
    ['r2', 'i3', 2025],
    ['r3', 'X3', 2026],
  ] as const)
    s.ctx.db.run(
      'INSERT INTO vehicle_reference_assets(id,group_id,brand,model,model_year,angle,kind,source_url,source_page,local_path,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      id,
      d.group_id,
      'BMW',
      model,
      year,
      'side',
      'official',
      'https://example.org/' + id,
      'https://example.org',
      '/refs/' + id + '.jpg',
      s.ctx.clock.iso(),
    );
  let calls = 0;
  s.ctx.sceneImages = {
    generate: async () => ({ path: '/data/post-media/' + ++calls + '.png', model: 'test' }),
  };
  const input = {
    mode: 'images' as const,
    brief: '周末海边出游',
    reference_ids: ['r1'],
    image_count: 2,
    request_key: 'test-create-001',
    account_id: s.acc('xhs-hz-official'),
  };
  return { ...s, input, calls: () => calls };
}
async function finished(s: ReturnType<typeof setup>, id: string) {
  for (let i = 0; i < 100; i++) {
    if (
      !s.ctx.db.get("SELECT id FROM creation_jobs WHERE creation_id=? AND state IN ('queued','running')", id)
    )
      return;
    await new Promise((r) => setTimeout(r, 2));
  }
  throw new Error('queue timeout');
}
it('deduplicates paid work, retains versions, saves only review-required drafts and rejects overwriting edited posts', async () => {
  const s = setup();
  try {
    const c = startCreation(s.ctx, s.dealerId, s.input);
    assert.equal(startCreation(s.ctx, s.dealerId, s.input).id, c.id);
    await finished(s, c.id);
    assert.equal(s.calls(), 2);
    const versions = s.ctx.db.all<ImageVersion>(
      'SELECT * FROM creation_image_versions WHERE creation_id=?',
      c.id,
    );
    assert.equal(versions.length, 2);
    regenerateCreation(
      s.ctx,
      creation(s.ctx, c.id, s.dealerId),
      0,
      '换成城市背景',
      ['r1'],
      'regen-request-1',
    );
    await finished(s, c.id);
    assert.equal(s.calls(), 3);
    assert.equal(s.ctx.db.all('SELECT * FROM creation_image_versions').length, 3);
    let latest = creation(s.ctx, c.id, s.dealerId);
    latest = editCreation(s.ctx, latest, {
      revision: latest.revision,
      version_id: versions[0]!.id,
      title: 'i3 周末灵感',
      body: '图片为 AI 场景示意。',
    });
    const postId = saveCreationDraft(s.ctx, latest, s.input.account_id, latest.revision);
    const post = s.ctx.db.table('posts').require(postId);
    assert.equal(post.approval_policy, 'REVIEW_REQUIRED');
    assert.equal(post.status, 'DRAFTED');
    assert.equal(post.scheduled_for, null);
    setPublishPolicy(s.ctx, s.dealerId, 'AUTO');
    const reviewed = reviewPost(s.ctx, postId);
    assert.equal(reviewed.approval_policy, 'REVIEW_REQUIRED');
    assert.notEqual(reviewed.status, 'SCHEDULED');
    s.ctx.db.table('posts').update(postId, { status: 'DRAFTED', updated_at: post.updated_at });
    assert.equal(post.images?.[0], versions[0]!.path);
    assert.equal(
      saveCreationDraft(s.ctx, creation(s.ctx, c.id, s.dealerId), s.input.account_id, latest.revision),
      postId,
    );
    s.ctx.db.table('posts').update(postId, { status: 'APPROVED' });
    assert.throws(
      () => saveCreationDraft(s.ctx, creation(s.ctx, c.id, s.dealerId), s.input.account_id, latest.revision),
      /未覆盖/,
    );
    assert.throws(
      () => editCreation(s.ctx, creation(s.ctx, c.id, s.dealerId), { revision: 999, title: 'overwrite' }),
      /已更新/,
    );
  } finally {
    closeCreations(s.ctx);
    s.ctx.db.close();
  }
});
it('keeps partial output and reference snapshots immutable; restart never retries an uncertain image charge', async () => {
  const s = setup();
  try {
    let resolve!: () => void;
    let calls = 0;
    s.ctx.sceneImages = {
      generate: async (_p, refs) => {
        calls++;
        if (calls === 1) {
          await new Promise<void>((r) => (resolve = r));
          assert.deepEqual(refs, ['/refs/r1.jpg']);
          return { path: '/images/first.png', model: 'test' };
        }
        throw new Error('provider secret details');
      },
    };
    const c = startCreation(s.ctx, s.dealerId, s.input);
    s.ctx.db.run("UPDATE vehicle_reference_assets SET local_path='/replaced.jpg' WHERE id='r1'");
    resolve();
    await finished(s, c.id);
    const job = s.ctx.db.get<CreationJob>('SELECT * FROM creation_jobs WHERE creation_id=?', c.id)!;
    assert.equal(job.state, 'failed');
    assert.equal(job.completed, 1);
    assert.ok(!job.error.includes('secret'));
    assert.equal(s.ctx.db.all('SELECT * FROM creation_image_versions').length, 1);
    s.ctx.db.run("UPDATE creation_jobs SET state='running' WHERE id=?", job.id);
    recoverCreations(s.ctx);
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(calls, 2);
    assert.equal(
      s.ctx.db.get<CreationJob>('SELECT * FROM creation_jobs WHERE id=?', job.id)?.state,
      'interrupted',
    );
  } finally {
    closeCreations(s.ctx);
    s.ctx.db.close();
  }
});
it('rejects mixed years/models, wrong dealer and invalid cross-creation version selection', async () => {
  const s = setup();
  try {
    assert.throws(
      () => startCreation(s.ctx, s.dealerId, { ...s.input, reference_ids: ['r1', 'r2'] }),
      /同一/,
    );
    assert.throws(
      () => startCreation(s.ctx, s.dealerId, { ...s.input, reference_ids: ['r1', 'r3'] }),
      /同一/,
    );
    assert.throws(() => creation(s.ctx, 'missing', s.dealerId), /找不到/);
    const c = startCreation(s.ctx, s.dealerId, s.input);
    await finished(s, c.id);
    assert.throws(() => creation(s.ctx, c.id, 'other-dealer'), /找不到/);
    assert.throws(
      () => editCreation(s.ctx, creation(s.ctx, c.id, s.dealerId), { revision: 0, version_id: 'unknown' }),
      /版本/,
    );
    assert.throws(() => regenerateCreation(s.ctx, c, 2, '无效位置', ['r1'], 'invalid-regen'), /位置/);
    new Function(CREATION_JS);
  } finally {
    closeCreations(s.ctx);
    s.ctx.db.close();
  }
});

it('copy-only retry does not charge for another image and respects manually edited copy', async () => {
  const s = setup();
  try {
    let failed = true;
    s.ctx.creationLlm = {
      name: 'test',
      status: () => ({ provider: 'test', status: 'AVAILABLE', model: 'test', reason: '' }),
      completeText: async () => ({ ok: false, reason: 'unused' }),
      completeJson: async <T>() =>
        failed
          ? { ok: false, reason: 'private provider error' }
          : {
              ok: true,
              data: { title: 'i3 周末想象', body: '图片为 AI 场景示意，不代表真实出游记录。' } as T,
              model: 'test',
            },
    };
    const c = startCreation(s.ctx, s.dealerId, { ...s.input, mode: 'full', image_count: 3 });
    await finished(s, c.id);
    assert.equal(s.calls(), 3);
    assert.equal(creation(s.ctx, c.id, s.dealerId).copy_state, 'failed');
    failed = false;
    retryCreationCopy(s.ctx, creation(s.ctx, c.id, s.dealerId), 'retry-copy-request');
    await finished(s, c.id);
    assert.equal(s.calls(), 3);
    const updated = creation(s.ctx, c.id, s.dealerId);
    assert.equal(updated.copy_state, 'ready');
    assert.equal(updated.title, 'i3 周末想象');
    assert.throws(() => retryCreationCopy(s.ctx, updated, 'retry-copy-again'), /未覆盖/);
  } finally {
    closeCreations(s.ctx);
    s.ctx.db.close();
  }
});
