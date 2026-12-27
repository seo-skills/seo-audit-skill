/**
 * A request signal that fires on the caller's cancellation or the timeout,
 * whichever comes first. The timer is cleared by `dispose()`.
 */
export function requestSignal(
  timeout: number,
  signal?: AbortSignal
): { signal: AbortSignal; timedOut: () => boolean; dispose: () => void } {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);
  return {
    signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    timedOut: () => controller.signal.aborted,
    dispose: () => clearTimeout(timeoutId),
  };
}
