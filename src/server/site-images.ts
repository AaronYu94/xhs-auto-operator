/**
 * Public-site screenshots captured from an offline, anonymized production snapshot.
 * Customer names, avatars, messages and account identity are removed before rendering.
 * Only these files are served; content hashes invalidate old captures after replacement.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const NAMES = ['workspace-current.webp', 'leads-current.webp', 'lead-detail-current.webp', 'content-current.webp', 'workspace-current-2x.webp', 'leads-current-2x.webp', 'content-current-2x.webp', 'g6-draft-scene.webp', 'g6-reference.webp', 'steer-display.woff2', 'hero-showcase.mp4', 'hero-video-poster.webp'] as const;
export type SiteImage = (typeof NAMES)[number];

const FILES = new Map<string, Buffer>(NAMES.map((n) => [n, readFileSync(new URL(`./site-images/${n}`, import.meta.url))]));

export const SITE_IMAGE_VERSION = createHash('sha256')
  .update(Buffer.concat([...FILES.values()]))
  .digest('hex')
  .slice(0, 10);

export function siteImage(name: string): Buffer | null {
  return FILES.get(name) ?? null;
}

export const siteImageUrl = (name: SiteImage): string => `/assets/site/${name}?v=${SITE_IMAGE_VERSION}`;
