/**
 * A newer version, or a withdrawn one, in the CLI's own words. Quiet: nothing
 * is there until the update check has found something to do.
 */
import { useEffect, useState } from 'react';
import { getReads } from '../lib/api-client.js';

export function UpdateLine({ className = '' }: { className?: string }) {
  const [message, setMessage] = useState<string>();
  useEffect(() => {
    let gone = false;
    getReads()
      .getUpdateStatus()
      .then((status) => {
        if (!gone) setMessage(status?.message);
      })
      // Not worth a word: the CLI says it as well
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, []);
  if (!message) return null;
  return (
    <p title={message} className={`update-line text-xs ${className}`} style={{ color: 'var(--color-text-secondary)' }}>
      {message}
    </p>
  );
}
