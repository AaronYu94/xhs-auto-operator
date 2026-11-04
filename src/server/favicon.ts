import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Standalone exports of the existing Steer mark, usable before signing in. */
export const FAVICON_SVG = readFileSync(new URL('./brand-assets/favicon.svg', import.meta.url));
export const FAVICON_ICO = readFileSync(new URL('./brand-assets/favicon.ico', import.meta.url));
const version = createHash('sha256').update(FAVICON_SVG).update(FAVICON_ICO).digest('hex').slice(0, 10);
export const FAVICON_LINKS = `<link rel="icon" href="/favicon.ico?v=${version}" sizes="16x16 32x32 48x48 64x64"><link rel="icon" type="image/svg+xml" href="/favicon.svg?v=${version}" sizes="any">`;
