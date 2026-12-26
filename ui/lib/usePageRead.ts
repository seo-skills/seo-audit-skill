/** A read about one page: what an earlier page answered is never given under the next one's name */

import { useAsync, type AsyncState } from './hooks.js';

/** `data` is undefined until this key's own answer is there; null is an answer. A null key reads nothing. */
export type PageRead<T> = Omit<AsyncState<T>, 'data'> & { data: T | null | undefined };

export function usePageRead<T>(key: string | null, load: () => Promise<T | null>): PageRead<T> {
  const read = useAsync(async () => (key === null ? null : { key, value: await load() }), [key]);
  const own = key !== null && read.data?.key === key;
  return { ...read, data: own ? read.data!.value : undefined, error: read.loading ? null : read.error, loading: read.loading || (key !== null && !own && !read.error) };
}
