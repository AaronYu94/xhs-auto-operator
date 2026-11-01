# Steer — Shadcn Admin preview

Based on https://github.com/satnaing/shadcn-admin at `e16c87f213a5ba5e45964e9b67c792105ec74d26` (MIT; see LICENSE). Original UI components, mobile sidebar hook and theme styles are copied from upstream. Business views are adapted for Steer.

Run `npm install`, `npm run dev`. Production bundle: `npm run build`.

Read-only local snapshot from `../autonomous/snapshot-data.js`, copied to ignored `public/snapshot-data.js`. Do not publish that file. No business API, login credentials, sending or publishing is connected. Missing snapshots show an explicit error. The old HTML prototype remains unchanged.
