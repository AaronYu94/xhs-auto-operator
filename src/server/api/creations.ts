import { readFile } from 'node:fs/promises';
import { v } from '../../core/validate.ts';
import type { Router } from '../http.ts';
import type { ServerRuntime } from '../runtime.ts';
import { dealerFromQuery, readBody } from './common.ts';
import {
  creation,
  retryCreationCopy,
  startCreation,
  regenerateCreation,
  editCreation,
  saveCreationDraft,
  type CreationJob,
  type ImageVersion,
} from '../../operator/content-creation.ts';
import { creationPage } from '../pages/creation.ts';
import { serverOptions } from '../runtime.ts';
import { CREATION_JS } from '../creation-js.ts';
const key = v.string({ min: 8, max: 100 });
const refs = v.array(v.string({ min: 1, max: 100 }), { min: 1, max: 3 });
const createInput = v.object({
  mode: v.literal(['full', 'images'] as const),
  brief: v.string({ min: 3, max: 1500 }),
  account_id: v.optional(v.string({ max: 100 })),
  image_count: v.number({ int: true, min: 1, max: 3 }),
  reference_ids: refs,
  request_key: key,
});
export function registerCreationRoutes(router: Router, runtime: ServerRuntime): void {
  const { ctx } = runtime;
  router.get('/content/create', (rc) =>
    creationPage({ runtime, options: serverOptions(runtime.config) }, rc),
  );
  router.get('/assets/creation.js', () => ({
    body: CREATION_JS,
    contentType: 'text/javascript; charset=utf-8',
  }));
  router.get('/api/creations', (rc) => ({
    json: {
      creations: ctx.db.all(
        'SELECT id,brief,mode,created_at FROM content_creations WHERE dealer_id=? ORDER BY created_at DESC LIMIT 30',
        dealerFromQuery(rc, ctx),
      ),
    },
  }));
  router.post('/api/creations', async (rc) => {
    const input = await readBody(rc, createInput);
    return { status: 202, json: { id: startCreation(ctx, dealerFromQuery(rc, ctx), input).id } };
  });
  router.get('/api/creations/:id', (rc) => {
    const c = creation(ctx, rc.params.id, dealerFromQuery(rc, ctx));
    const versions = ctx.db
      .all<ImageVersion>(
        'SELECT * FROM creation_image_versions WHERE creation_id=? ORDER BY created_at,id',
        c.id,
      )
      .map(({ path, model, ...safe }) => safe);
    const jobs = ctx.db
      .all<CreationJob>('SELECT * FROM creation_jobs WHERE creation_id=? ORDER BY created_at,id', c.id)
      .map(({ reference_snapshot, ...job }) => ({
        ...job,
        reference_ids: JSON.parse(reference_snapshot).map((a: { id: string }) => a.id),
      }));
    return { json: { creation: c, versions, jobs, selected: JSON.parse(c.selected) } };
  });
  router.get('/api/creations/:id/images/:version', async (rc) => {
    const c = creation(ctx, rc.params.id, dealerFromQuery(rc, ctx));
    const img = ctx.db.get<ImageVersion>(
      'SELECT * FROM creation_image_versions WHERE id=? AND creation_id=?',
      rc.params.version,
      c.id,
    );
    if (!img) return { status: 404, text: '图片不存在' };
    try {
      return {
        body: await readFile(img.path),
        contentType: img.path.endsWith('.png') ? 'image/png' : 'image/jpeg',
      };
    } catch {
      return { status: 404, text: '图片暂时无法读取' };
    }
  });
  router.post('/api/creations/:id/regenerate', async (rc) => {
    const input = await readBody(
      rc,
      v.object({
        slot: v.number({ int: true, min: 0, max: 2 }),
        prompt: v.string({ min: 3, max: 1500 }),
        reference_ids: refs,
        request_key: key,
      }),
    );
    const c = creation(ctx, rc.params.id, dealerFromQuery(rc, ctx));
    regenerateCreation(ctx, c, input.slot, input.prompt, input.reference_ids, input.request_key);
    return { status: 202, json: { id: c.id } };
  });
  router.post('/api/creations/:id/retry-copy', async (rc) => {
    const input = await readBody(rc, v.object({ request_key: key }));
    const c = creation(ctx, rc.params.id, dealerFromQuery(rc, ctx));
    retryCreationCopy(ctx, c, input.request_key);
    return { status: 202, json: { id: c.id } };
  });
  router.patch('/api/creations/:id', async (rc) => {
    const input = await readBody(
      rc,
      v.object({
        revision: v.number({ int: true, min: 0 }),
        title: v.optional(v.string({ max: 80 })),
        body: v.optional(v.string({ max: 3000 })),
        version_id: v.optional(v.string({ max: 100 })),
        cover_slot: v.optional(v.number({ int: true, min: 0, max: 2 })),
      }),
    );
    return {
      json: { creation: editCreation(ctx, creation(ctx, rc.params.id, dealerFromQuery(rc, ctx)), input) },
    };
  });
  router.post('/api/creations/:id/save-draft', async (rc) => {
    const input = await readBody(
      rc,
      v.object({ account_id: v.string({ min: 1, max: 100 }), revision: v.number({ int: true, min: 0 }) }),
    );
    return {
      json: {
        post_id: saveCreationDraft(
          ctx,
          creation(ctx, rc.params.id, dealerFromQuery(rc, ctx)),
          input.account_id,
          input.revision,
        ),
      },
    };
  });
}
