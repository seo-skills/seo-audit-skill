/**
 * The misspelt scheme of an address meant as `http:` or `https:`, or null:
 * one letter missing, added or wrong (`ttps://`, `htps://`, `httpss://`), or
 * the scheme written twice (`httpshttps://`). Other schemes (`sms:`, `ftp:`,
 * `whatsapp:`) are two letters away or more.
 */
export function mistypedHttpScheme(href: string): string | null {
  const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(href)?.[1]?.toLowerCase();
  if (scheme === undefined || scheme === 'http' || scheme === 'https') return null;
  if (/^(?:https?){2,}$/.test(scheme)) return scheme;
  const near = ['http', 'https'].some((right) => {
    if (Math.abs(right.length - scheme.length) > 1) return false;
    let at = 0;
    while (at < right.length && right[at] === scheme[at]) at++;
    const [a, b] = [right.slice(at), scheme.slice(at)];
    return a.slice(1) === b.slice(1) || a.slice(1) === b || a === b.slice(1);
  });
  return near ? scheme : null;
}
