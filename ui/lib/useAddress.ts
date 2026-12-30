/** Screen settings kept in the address, so a view can be shared, reloaded and come back to */

import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';

export type AddressChange = Record<string, string | readonly string[] | null | undefined>;

/** The address's parameters, and a way to change some of them; empty ones are taken out */
export function useAddress(): [URLSearchParams, (next: AddressChange) => void] {
  const [params, setParams] = useSearchParams();
  const change = useCallback(
    (next: AddressChange) =>
      setParams(
        (old) => {
          const updated = new URLSearchParams(old);
          for (const [key, value] of Object.entries(next)) {
            updated.delete(key);
            for (const one of Array.isArray(value) ? value : [value]) if (one) updated.append(key, one as string);
          }
          return updated;
        },
        { replace: true, preventScrollReset: true }
      ),
    [setParams]
  );
  return [params, change];
}
