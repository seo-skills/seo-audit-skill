/** What the link and image checks are doing, in the words every surface shows. No imports but types: the browser bundle reads it too. */
import type { HostWait, PacedTime } from '../types/url-requests.js';
import type { CheckKind, LinkCheckProgress } from './check-progress.js';

const NAMES: Record<CheckKind, string> = { 'own-links': 'own links', 'external-links': 'external links', images: 'images', files: 'scripts and stylesheets' };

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

/** `about 2 h 40 min`: a rough time, so in whole minutes, and past an hour in tens */
export function aboutTime(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return 'less than a minute';
  if (minutes < 60) return `about ${minutes} min`;
  const tens = Math.round(minutes / 10) * 10;
  return `about ${Math.floor(tens / 60)} h${tens % 60 ? ` ${tens % 60} min` : ''}`;
}

/** What the links and images left will take, and what ends them sooner */
export const timeWords = ({ ms, limited }: PacedTime): string =>
  `the site's links and images take ${aboutTime(ms)} at this pace${limited ? ', up to the time limit' : '; --max-duration <s> gives them at most as long as the pages'}`;

export function givenUpWords({ host, reason, status }: LinkCheckProgress['givenUp'][number]): string {
  return `${host} ${reason === 'refused' ? `kept refusing requests (HTTP ${status})` : 'did not answer'}: its other links and images are not verified`;
}
