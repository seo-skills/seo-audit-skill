/** What the link and image checks are doing, in the words every surface shows. No imports but types: the browser bundle reads it too. */
import type { HostWait } from '../types/url-requests.js';
import type { CheckKind, LinkCheckProgress } from './check-progress.js';

const NAMES: Record<CheckKind, string> = { 'own-links': 'own links', 'external-links': 'external links', images: 'images' };

/** `own links 120 of 926, images 88 of 310` */
export function checkCounts({ parts }: Pick<LinkCheckProgress, 'parts'>): string {
  return parts.map(({ kind, checked, total }) => `${NAMES[kind]} ${checked} of ${total}`).join(', ');
}

/** Why a host is waited for, without a number that counts down */
export function waitReason(wait: Omit<HostWait, 'until'>): string {
  switch (wait.reason) {
    case 'rate-limited':
      return `${wait.host} asked to slow down (HTTP ${wait.status})`;
    case 'no-answer':
      return `${wait.host} does not answer (${wait.unanswered} ${wait.unanswered === 1 ? 'link' : 'links'} so far)`;
    case 'pace':
      return `${wait.host} is asked once every ${Math.round((wait.gapMs ?? 0) / 100) / 10} s`;
  }
}

export function givenUpWords({ host, reason, status }: LinkCheckProgress['givenUp'][number]): string {
  return `${host} ${reason === 'refused' ? `kept refusing requests (HTTP ${status})` : 'did not answer'}: its other links and images are not verified`;
}
