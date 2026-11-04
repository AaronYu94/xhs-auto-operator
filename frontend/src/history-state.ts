/** The API already paged history; only current work has a compact client limit. */
export function visibleRunRows<T>(activity: T[], history: boolean) {
  return history ? activity : activity.slice(0, 4);
}

export interface HistorySnapshot<T> {
  data: T | null;
  error: boolean;
}

interface HistoryPollingOptions<T> {
  load: (signal: AbortSignal) => Promise<T>;
  update: (snapshot: HistorySnapshot<T>) => void;
  visible: () => boolean;
  intervalMs?: number;
}

/** One reader per dealer/query. Only its latest request may publish a snapshot. */
export function pollHistory<T>({ load, update, visible, intervalMs = 8000 }: HistoryPollingOptions<T>) {
  let current: AbortController | null = null;
  let stopped = false;
  let data: T | null = null;

  const invalidate = () => {
    const previous = current;
    current = null;
    previous?.abort();
  };

  const refresh = async (replace = false) => {
    if (replace) invalidate();
    if (stopped || current || !visible()) return;
    const request = new AbortController();
    current = request;
    try {
      const next = await load(request.signal);
      if (current === request) {
        data = next;
        update({ data, error: false });
      }
    } catch {
      if (current === request) update({ data, error: true });
    } finally {
      if (current === request) current = null;
    }
  };

  const onVisibility = () => {
    if (visible()) void refresh();
    else invalidate();
  };
  const timer = setInterval(() => void refresh(), intervalMs);
  void refresh();

  return {
    refresh,
    onVisibility,
    stop() {
      stopped = true;
      clearInterval(timer);
      invalidate();
    },
  };
}

/** Preserve a user's surviving control; recover only when an update drops focus. */
export function restoreHistoryFocus<T>(
  previous: T | null,
  current: T | null,
  body: T,
  fallback: () => T | null,
  focus: (target: T) => void,
) {
  if (previous && previous !== body && (current === body || current === null)) {
    const target = fallback();
    if (target) focus(target);
  }
}
