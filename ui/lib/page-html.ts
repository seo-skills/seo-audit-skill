/** Why a page's HTML is not there, as a reader of the dashboard needs it said: no option names, no ids */
import { plainMessage } from '../components/source/model.js';
import type { PageDetailDto } from '../../electron/shared/ipc-types.js';

export function htmlGone({ removed, message }: Pick<PageDetailDto['html'], 'removed' | 'message'>): string {
  if (removed === 'newer-crawls') return "This audit's HTML is no longer stored: only a site's latest crawls keep theirs, and newer ones took its place.";
  if (removed === 'size-limit') return "This audit's HTML is no longer stored: the space set aside for page HTML was full, and the oldest went first.";
  return message ? plainMessage(message) : 'The HTML of this page is not stored.';
}
