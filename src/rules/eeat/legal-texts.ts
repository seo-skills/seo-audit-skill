/** Whether a page for all legal texts holds the privacy policy or the terms, or links them. */
import type { AuditContext, LegalText } from '../../types.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isBotProtection } from '../../pages/bot-protection.js';
import { THIN_TEXT, isUnrenderedScriptShell } from '../../pages/script-shell.js';
import { bodyText } from '../content/utils/visible-text.js';
import { foldAccents, foldHref } from './fold-accents.js';

/**
 * Words either text is known by, read without accents. Meant to find too much
 * rather than too little: one of them anywhere on the page, and the page may
 * hold the text.
 */
const SPEAKS_OF: Record<LegalText, RegExp> = {
  privacy: new RegExp(
    [
      /privac|personal\s+(?:data|information)|data\s+protection|\bgdpr\b/,
      /datenschutz|privatsphare|personenbezogen|\bdsgvo\b/,
      /confidentialit|donnees\s+(?:a\s+caractere\s+)?personnel|vie\s+privee|\brgpd\b/,
      /datos\s+(?:de\s+caracter\s+)?personal|proteccion\s+de\s+(?:los\s+)?datos/,
      /dat[io]\s+personal|protezione\s+dei\s+dati|riservatezza/,
      /dados\s+pessoa|protecao\s+de\s+dados/,
      /persoonsgegevens|persoonlijke\s+gegevens|gegevensbescherming|\bavg\b/,
      /gizlilik|kisisel\s+veri|\bkvkk\b|ayd[iı]nlatma/,
    ]
      .map(({ source }) => source)
      .join('|'),
    'i'
  ),
  terms: new RegExp(
    [
      /\bterms\b|conditions/,
      /nutzungsbedingung|geschaftsbedingung|\bagb\b/,
      /\bcg[uv]\b/,
      /\btermin[io]|condicion|condizion|\btermos\b|condic(?:ao|oes)/,
      /voorwaarden/,
      /kosul|\bsart|sozlesme/,
    ]
      .map(({ source }) => source)
      .join('|'),
    'i'
  ),
};

/** The languages whose words are above. `ca`, `gl` and others are not guessed at */
const LANGUAGES: ReadonlySet<string> = new Set(['de', 'en', 'es', 'fr', 'it', 'nl', 'pt', 'tr']);

/** What such a page is called, in its title, its heading or its address: no other page is read for the texts */
const LEGAL_PAGE = /legal|recht|juridi|yasal|sozlesme/i;

const TEXTS: readonly LegalText[] = ['privacy', 'terms'];
// One list for each answer, as every page of a crawl keeps one
const LACKING: ReadonlyArray<readonly LegalText[]> = [[], ['privacy'], ['terms'], TEXTS];

/** See `SitePageInfo.lacksLegalTexts`. `mainText` is the page's main content */
export function lacksLegalTexts(context: AuditContext, mainText: string): readonly LegalText[] | undefined {
  const { $ } = context;
  if (!LEGAL_PAGE.test(foldHref(`${$('title').text()} ${$('h1').text()} ${finalUrlOf(context)}`))) return undefined;
  const language = ($('html').attr('lang') ?? '').trim().toLowerCase().split(/[-_]/)[0]!;
  if (!LANGUAGES.has(language) || isBotProtection(context) || isUnrenderedScriptShell(context)) return undefined;
  // A title with next to nothing under it: a script may bring the text
  if (mainText.length < THIN_TEXT) return undefined;
  // A frame may hold the text, and a file has a name of its own
  if ($('iframe[src], object[data], embed[src]').not('noscript *').length > 0) return undefined;
  const links = $('a[href]').toArray().map((el) => foldHref(`${$(el).attr('href') ?? ''} ${$(el).attr('title') ?? ''} ${$(el).attr('aria-label') ?? ''}`));
  const text = foldAccents([$('title').text(), bodyText($), ...links].join('\n'));
  return LACKING[TEXTS.reduce((sum, name, index) => sum + (SPEAKS_OF[name].test(text) ? 0 : 1 << index), 0)];
}
