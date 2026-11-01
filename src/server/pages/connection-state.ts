/** Presentation freshness only: this never authorizes an operation or replaces a live probe. */
export function isRecentCheck(checkedAt: string | null | undefined, nowMs: number): boolean {
  if (!checkedAt) return false;
  const elapsed = nowMs - Date.parse(checkedAt);
  return Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= 15 * 60 * 1000;
}
