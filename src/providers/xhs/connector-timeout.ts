/** Keep the child deadline inside the parent watchdog to allow startup/exit scheduling. */
export function connectorTimeoutArg(timeoutMs: number): string {
  const margin = Math.min(500, Math.floor(timeoutMs / 10));
  return `${timeoutMs - margin}ms`;
}
