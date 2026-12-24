export interface LatestLoadState {
  generation: number;
  pending: number;
}

export function createLatestLoadState(): LatestLoadState {
  return { generation: 0, pending: 0 };
}

interface LatestLoadHandlers<T> {
  onPending: (pending: number) => void;
  onValue: (value: T) => void;
  onError: (reason: unknown) => void;
  onSettled: () => void;
}

/** Commits only the newest request while tracking every in-flight request. */
export async function runLatestLoad<T>(
  state: LatestLoadState,
  request: () => Promise<T>,
  handlers: LatestLoadHandlers<T>,
): Promise<void> {
  const generation = ++state.generation;
  state.pending += 1;
  handlers.onPending(state.pending);
  try {
    const value = await request();
    if (generation === state.generation) handlers.onValue(value);
  } catch (reason) {
    if (generation === state.generation) handlers.onError(reason);
  } finally {
    state.pending -= 1;
    handlers.onPending(state.pending);
    if (generation === state.generation) handlers.onSettled();
  }
}

interface ResourceSamplerOptions<T> {
  intervalMs: number;
  sample: () => Promise<T>;
  onValue: (value: T) => void;
}

/** Starts polling without allowing a slow sample to overlap the next one. */
export function startResourceSampler<T>({ intervalMs, sample, onValue }: ResourceSamplerOptions<T>): () => void {
  let stopped = false;
  let inFlight = false;
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = true;
    void sample()
      .then((value) => { if (!stopped) onValue(value); })
      .catch(() => undefined)
      .finally(() => { inFlight = false; });
  };
  tick();
  const timer = window.setInterval(tick, intervalMs);
  return () => { stopped = true; window.clearInterval(timer); };
}
