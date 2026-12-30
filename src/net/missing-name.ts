/**
 * Whether a host name really has no address.
 *
 * The system's lookup says ENOTFOUND for a name that does not exist, and on
 * macOS also when the DNS server failed to answer (SERVFAIL). Only the first
 * says anything about the site, so the DNS servers are asked directly.
 */
import { Resolver } from 'node:dns/promises';

/** What a DNS server answers for a name that does not exist, or has no address */
const NO_SUCH_NAME: ReadonlySet<string> = new Set(['ENOTFOUND', 'ENODATA']);

/** The name the system's own lookup did not find; undefined for any other error */
export function nameNotFound(error: unknown): string | undefined {
  const cause = (error as { cause?: { code?: string; syscall?: string; hostname?: string } })?.cause;
  return cause?.code === 'ENOTFOUND' && cause.syscall === 'getaddrinfo' ? cause.hostname : undefined;
}

/** True only when a DNS server says so: a server that fails, or does not answer, leaves it open */
export async function isMissingName(hostname: string): Promise<boolean> {
  try {
    await new Resolver({ timeout: 2000, tries: 2 }).resolve4(hostname);
    return false;
  } catch (error) {
    return NO_SUCH_NAME.has((error as { code?: string }).code ?? '');
  }
}
