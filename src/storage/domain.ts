/**
 * Which site an audit belongs to.
 *
 * A site is a host with its port, as a browser's origin has it, and without
 * the scheme: `example.com` for both http and https on their own ports,
 * `localhost:3000` and `localhost:4000` for two sites on one machine. Every
 * comparison, history and trend groups stored audits by this name.
 */
export function domainOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
