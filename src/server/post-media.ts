/** Uploaded raster assets are private to the console and served only when attached to a post. */
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { ValidationError } from '../core/errors.ts';
import { setPostImages, MAX_IMAGES } from '../skills/content/publishing/index.ts';
import type { Router, Reply } from './http.ts';
import type { ServerRuntime } from './runtime.ts';

export function rasterType(bytes: Buffer): 'png' | 'jpg' | 'webp' | null {
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'png';
  if (bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg';
  if (bytes.length >= 16 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}
export function registerPostMedia(router: Router, runtime: ServerRuntime): void {
  const root = join(runtime.config.data_dir, 'post-media');
  router.get('/api/posts/:id/cover', async (rc): Promise<Reply> => {
    const post = runtime.ctx.db.table('posts').require(rc.params.id);
    const rawIndex = rc.query?.get('index') ?? '0';
    if (!/^\d{1,2}$/.test(rawIndex)) return { status: 404, text: '图片不存在' };
    const path = post.images?.[Number(rawIndex)];
    if (!path) return { status: 404, text: '还没有封面' };
    if (/^https:\/\//.test(path)) return { status: 302, headers: { location: '/media/vehicle-image?src=' + encodeURIComponent(path) } };
    try {
      const bytes = await readFile(path);
      const type = rasterType(bytes);
      if (!type || bytes.length > 20 * 1024 * 1024) return { status: 404, text: '图片暂不可预览' };
      return { body: bytes, contentType: 'image/' + (type === 'jpg' ? 'jpeg' : type), headers: { 'cache-control': 'private, no-cache' } };
    } catch { return { status: 404, text: '图片暂不可预览' }; }
  });
  router.post('/api/posts/:id/upload-image', async (rc) => {
    const post = runtime.ctx.db.table('posts').require(rc.params.id);
    if (['PUBLISHED', 'REJECTED'].includes(post.status)) throw new ValidationError('post', '这篇笔记已结束审核，不能修改素材');
    if ((post.images ?? []).length >= MAX_IMAGES) throw new ValidationError('images', '最多上传18张图片');
    const bytes = await rc.rawBody();
    if (bytes.length > 2 * 1024 * 1024) throw new ValidationError('image', '单张图片不能超过2 MB');
    const ext = rasterType(bytes);
    if (!ext) throw new ValidationError('image', '请选择 PNG、JPEG 或 WebP 图片');
    await mkdir(root, { recursive: true, mode: 0o700 });
    const path = join(root, `${randomUUID()}.${ext}`);
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    try {
      const current = runtime.ctx.db.table('posts').require(post.id);
      const updated = setPostImages(runtime.ctx, post.id, [...(current.images ?? []), path], rc.actor);
      return { json: { post: updated } };
    } catch (error) { await unlink(path); throw error; }
  });
  router.get('/api/posts/:id/image/:name', async (rc) => {
    if (!/^[a-f0-9-]{36}\.(png|jpg|webp)$/.test(rc.params.name)) return { status: 404, text: '图片不存在' };
    const post = runtime.ctx.db.table('posts').require(rc.params.id);
    const path = join(root, rc.params.name);
    if (!(post.images ?? []).includes(path)) return { status: 404, text: '图片不存在' };
    try { return { body: await readFile(path), contentType: `image/${path.endsWith('.jpg') ? 'jpeg' : path.split('.').at(-1)}` }; }
    catch { return { status: 404, text: '图片不存在' }; }
  });
}
