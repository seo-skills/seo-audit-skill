/**
 * `/` puts the cursor in the address of a new audit, from any screen.
 *
 * It is left alone where it means something else: in a field, under a modifier,
 * in a menu, and while a page's panel is open, whose source viewer has a search
 * of its own on the same key.
 */

import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuditStore } from '../stores/audit-store.js';

/** State of a navigation to the run form that puts the cursor in its address */
export const TO_ADDRESS = { address: true } as const;

/** Focuses the address and selects what is in it, so typing replaces it; false when there is no form on the screen */
export function focusAddress(): boolean {
  const field = document.getElementById('audit-url');
  if (!(field instanceof HTMLInputElement)) return false;
  field.focus();
  field.select();
  return true;
}

export function Shortcuts() {
  const navigate = useNavigate();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable], [role=menu]') || document.querySelector('.page-panel')) return;
      // A run that is on has no form; its screen is left to its own link
      if (useAuditStore.getState().run.status === 'running') return;
      event.preventDefault();
      if (!focusAddress()) void navigate('/run', { state: TO_ADDRESS });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navigate]);
  return null;
}
