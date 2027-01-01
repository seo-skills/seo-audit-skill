/**
 * What an audit says of an answer that is no page of the site, and how a
 * stored audit is known to have said it: the kind has no column of its own, and
 * a comparison has to know where a page is gone though its address answers 200.
 * Both are here, so that a changed sentence cannot be unknown to its reader.
 */
export interface NoPage {
  kind: 'redirect' | 'error-screen' | 'ownership-file' | 'feed' | 'sends-on' | 'sign-in';
  /** What a rule that asks for a page says in place of a finding */
  message: string;
}

interface Says {
  kind: NoPage['kind'];
  /** The sentence before and after what it names, and in place of what */
  before: string;
  after: string;
}

const SAYS = {
  redirect: { kind: 'redirect', before: 'Not judged: the URL answered ', after: ', a redirect, so its body is no page' },
  ownershipFile: { kind: 'ownership-file', before: 'This is the file that proves to Google who owns the site, not a page for readers', after: '' },
  feed: { kind: 'feed', before: 'Not judged: this is a feed or another XML file sent as text/html, not a page', after: '' },
  refresh: { kind: 'sends-on', before: 'This page only redirects, by an instant refresh to ', after: '; redirect-meta-refresh reports it' },
  script: { kind: 'sends-on', before: 'This page only redirects, by a script in an empty body; redirect-javascript reports it', after: '' },
  errorScreen: { kind: 'error-screen', before: 'Not judged: the page answered 200 but shows an error ("', after: '"), which technical-soft-404 reports' },
  signIn: { kind: 'sign-in', before: 'Not judged: this URL leads to a sign-in form (', after: '), which answered in place of the page' },
} as const satisfies Record<string, Says>;

/** @param names - What the answer shows or where it leads, for the sentences that say it */
export function noPageAs(says: keyof typeof SAYS, names: string | number = ''): NoPage {
  const { kind, before, after } = SAYS[says];
  return { kind, message: `${before}${names}${after}` };
}

/** Whether a check said this because the address answered with no page, and not for a reason of its own */
export const saysNoPage = (message: string): boolean => Object.values(SAYS).some(({ before, after }) => message.startsWith(before) && message.endsWith(after));
