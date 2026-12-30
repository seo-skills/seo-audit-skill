/**
 * `useState` whose value belongs to a step of the history: it survives leaving
 * the screen and coming back, and a new visit starts from `initial`. For what a
 * reader opened or expanded. What someone would share goes in the address
 * instead (`useAddress`).
 */

import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { entryName, readEntry, writeEntry } from './entry-store.js';

export function useEntryState<T>(name: string, initial: T): [T, (next: T | ((old: T) => T)) => void] {
  const { key, pathname } = useLocation();
  const type = useNavigationType();
  const entry = entryName(key, pathname);
  const read = (): T => {
    const values = readEntry(entry).values;
    return values && Object.hasOwn(values, name) ? (values[name] as T) : initial;
  };

  const [held, setHeld] = useState(() => ({ entry, pathname, value: read() }));
  let current = held;
  if (held.entry !== entry) {
    // A filter changed in place is the same visit under a new key; anything
    // else is another step, with a value of its own or none yet
    const same = type === 'REPLACE' && held.pathname === pathname;
    current = { entry, pathname, value: same ? held.value : read() };
    setHeld(current);
  }

  const { value } = current;
  useEffect(() => {
    const values = readEntry(entry).values;
    // Nothing opened is nothing to remember
    if (values?.[name] === value || (value === initial && !(values && Object.hasOwn(values, name)))) return;
    writeEntry(entry, { values: { ...values, [name]: value } });
  }, [entry, name, value, initial]);

  const set = useCallback(
    (next: T | ((old: T) => T)) =>
      setHeld((old) => ({ ...old, value: typeof next === 'function' ? (next as (old: T) => T)(old.value) : next })),
    []
  );
  return [value, set];
}
