/**
 * The viewer's view and settings, kept in the screen's address so a link and
 * a reload open the same thing: `view` (text or html), `document=rendered`,
 * `q`, `raw=1`.
 */
import { useAddress, type AddressChange } from '../../lib/useAddress.js';
import type { SourceSettings, SourceView } from './PageSource.js';

export interface SourceAddress {
  view: SourceView;
  settings: SourceSettings;
}

/** @param usual What the screen shows when its address does not say */
export function readSourceAddress(params: URLSearchParams, usual: 'text' | 'html'): SourceAddress {
  const as = params.get('view') === 'text' || params.get('view') === 'html' ? (params.get('view') as 'text' | 'html') : usual;
  const rendered = params.get('document') === 'rendered';
  return {
    view: rendered ? 'rendered' : as,
    settings: { raw: params.get('raw') === '1', query: params.get('q') ?? '', renderedAs: rendered ? as : 'html' },
  };
}

export function writeSourceAddress({ view, settings }: SourceAddress, usual: 'text' | 'html'): AddressChange {
  const as = view === 'rendered' ? settings.renderedAs : view;
  return { view: as === usual ? null : as, document: view === 'rendered' ? 'rendered' : null, q: settings.query, raw: settings.raw ? '1' : null };
}

export function useSourceAddress(usual: 'text' | 'html'): SourceAddress & { set: (next: Partial<SourceAddress>) => void; params: URLSearchParams } {
  const [params, setParams] = useAddress();
  const now = readSourceAddress(params, usual);
  return { ...now, params, set: (next) => setParams(writeSourceAddress({ ...now, ...next }, usual)) };
}

/** The same settings for another screen's address, as a query to put after its own */
export function sourceQuery(state: SourceAddress, usual: 'text' | 'html'): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(writeSourceAddress(state, usual))) if (value) query.set(key, value as string);
  const text = query.toString();
  return text && `&${text}`;
}
