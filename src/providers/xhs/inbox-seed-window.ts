import { DM_READ_WINDOW_LANE_SIZE } from './dm-read.ts';

export interface InboxSeedCursor {
  activeAfter: string;
  backlogAfter: string;
  initialSince: string | null;
}

export interface InboxSeedStore {
  load(accountId: string, sender: string): InboxSeedCursor | undefined;
  save(accountId: string, sender: string, cursor: InboxSeedCursor): void;
  replaySince(accountId: string, sender: string, peer: string): string | undefined;
}

/** Keyset order is stable even when the peer at the cursor is removed. */
export function nextInboxSeedPeers(sorted: string[], after: string): string[] {
  const next = sorted.findIndex(peer => peer > after);
  const start = next === -1 ? 0 : next;
  return Array.from({ length: Math.min(sorted.length, DM_READ_WINDOW_LANE_SIZE) },
    (_, i) => sorted[(start + i) % sorted.length]);
}

export function attemptedInboxSeedCursor(previous: string, seeds: string[], attempted: Set<string>): string {
  for (const peer of seeds) {
    if (!attempted.has(peer)) break;
    previous = peer;
  }
  return previous;
}
