import type { Dispatcher } from 'undici';

/** Hand an error to a fetch handler as the network would */
export function deliverError(handler: Dispatcher.DispatchHandler, error: Error): boolean {
  if (typeof handler.onError === 'function') {
    handler.onError(error);
    return true;
  }
  if (typeof handler.onResponseError === 'function') {
    const controller = { abort() {}, pause() {}, resume() {}, aborted: false, paused: false, reason: null };
    handler.onResponseError(controller as unknown as Dispatcher.DispatchController, error);
    return true;
  }
  throw error;
}
