/**
 * Links to a site's help center, told apart from those that ask for money.
 *
 * "Support" is both: `support.example.com` answers the customers of one site and
 * takes the donations of another. The host alone says nothing, so a link counts
 * by what it is called, and not where its name or its address asks a reader to
 * give, to join or to stand by the site.
 */
import type { CheerioAPI } from 'cheerio';
import type { AuditContext } from '../../types.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { registrableDomain } from '../../crawler/scope.js';
import { oncePerDocument } from '../../pages/page-document.js';
import { linkName } from '../a11y/visible-text.js';
import { readsAs } from '../local-phrases.js';
import { foldHref } from './fold-accents.js';

/** How a site names the host where it answers its customers: `help.example.com`, `destek.example.com` */
const HELP_HOST = /^(?:help|helpcent(?:er|re)|support|contact|destek|yardim|iletisim|hilfe|kontakt|ayuda|soporte|aide|ajuda|suporte|assistenza)$/i;

/** Words of a link that leads to a person who answers, read without accents; "İletişim Fakültesi" is a faculty */
const REACHES: readonly RegExp[] = [
  /(?<!\p{L})(?:contact(?:\s+(?:us|our|support|sales|form|the|customer)|$)|get\s+in\s+touch|reach\s+(?:out|us)|(?:submit|open|raise)\s+an?\s+(?:ticket|request)|support\s+(?:ticket|form|team))/iu,
  /(?<!\p{L})(?:bize\s+(?:ula[sş]|yaz)|[iı]let[iı][sş][iı]me\s+ge[cç]|[iı]let[iı][sş][iı]m$|destek\s+(?:talebi|ekib|birimi)|destekle\s+(?:g[oö]r[uü][sş]|[iı]let[iı][sş]|konu[sş]))/iu,
  /(?<!\p{L})(?:kontakt|contactez|nous\s+contacter|cont[aá]ct[ae](?:nos|r)|contacto|contatt[aio]|contato|fale\s+conosco|neem\s+contact|hubungi|kapcsolat|elaqe|əlaqə|peywendi|t[eê]kil[iî])(?!\p{L})/iu,
  /اتصل|تواصل|問い合わせ|контакт|связаться|επικοινων[ιί]α|კონტაქტ/iu,
];

/** Words of a link to a help center */
const HELPS: readonly RegExp[] = [
  /(?<!\p{L})(?:help|helpdesk|support|customer\s+(?:care|service)|faqs?|frequently\s+asked|knowledge\s*base)(?!\p{L})/iu,
  /(?<!\p{L})(?:dest[eé]k|yard[iı]m|m[uü][sş]ter[iı]\s+h[iı]zmetler[iı]|s[iı]k[cç]a\s+sorulan|b[iı]lg[iı]\s+bankas[iı])(?!\p{L})/iu,
  /(?<!\p{L})(?:hilfe\p{L}*|kundenservice|kundendienst|wissensdatenbank|aide|assistance|service\s+clients?|ayuda|soporte|atencion\s+al\s+cliente|aiuto|assistenza|supporto|servizio\s+clienti|ajuda|suporte|atendimento|hulp|helpcentrum|klantenservice|ondersteuning|hjalp\p{L}*|kundtjanst|segitseg|ugyfelszolgalat|bantuan|komek|alikari|pomoc)(?!\p{L})/iu,
  /مساعدة|الدعم|サポート|ヘルプ|помощь?(?!\p{L})|поддержк\p{L}*|допомога|помош|βο[ηή]θεια|დახმარება/iu,
];

/** Words that ask for money or for a member. "Support" does so before what is supported: "Support us", "Support our newsroom" */
const ASKS: readonly RegExp[] = [
  /(?<!\p{L})(?:donat(?:e|es|ion|ions|ing)|giv(?:e|ing)(?=\s*(?:$|now|today|back|to\b))|contribut(?:e|ion|ions)|sponsor\p{L}*|patrons?|patreon|supporters?|(?:become|be)\s+a\s+member|membership(?!\s+(?:support|help|services|questions))|(?:please\s+)?support(?:ing)?\s+(?:us|me|my|our|the|this|independent|free)|ways\s+to\s+(?:give|support))(?!\p{L})/iu,
  /(?<!\p{L})(?:ba[gğ][iı][sş]\p{L}*|destekle(?:y\p{L}*|mek)?(?!\p{L}|\s+(?:g[oö]r[uü][sş]|[iı]let[iı][sş]|konu[sş]))|destek\s+(?:ol|ver)\p{L}*|destek[cç][iı]\p{L}*|[uü]ye(?:\s+ol\p{L}*|l[iı]k(?!\p{L}*\s+(?:destek|yard[iı]m)))|katk[iı]da\s+bulun\p{L}*|sponsor\p{L}*)/iu,
  /(?<!\p{L})(?:spende\p{L}*|unterst[uü]tze\p{L}*|mitglied\p{L}*|forder(?:n|er|mitglied\p{L}*))(?!\p{L})/iu,
  /(?<!\p{L})(?:dons?|donner|soutenez|soutenir|adher(?:er|ez)|mecenat|donar|donacion(?:es)?|apoya(?:nos|r)?|hazte\s+soci[oa]|dona(?:zion[ei]|re|te)?|sostien\p{L}*|sostenere|doar|doac(?:ao|oes)|apoi(?:e|ar)|doneer\p{L}*|donatie\p{L}*|steun|word\s+lid|donera|stod\s+oss|adomany\p{L}*|tamogat\p{L}*|donasi|dukung|iane|destekley\p{L}*|bexs)(?!\p{L})/iu,
  /تبرع|ادعم|поддерж(?!к)|пожертв|寄付/iu,
];

/** An address that takes money or members */
const ASKING_ADDRESS = /\/(?:donat(?:e|ions?)|support[-_]?(?:us|me|our[^/]*)|supporters?|give|giving|members?(?:hip)?|become[^/]*|bagis\p{L}*|destek[-_]?ol|spenden?|dons?|faire-un-don|donar|apoya|dona|sostienici|doar|doneer|steun)(?:[-_/.?]|$)/iu;

/** One article of a help center: what it is about is no name for the center */
const ARTICLE = /\/(?:articles?|kb|docs?|questions?|view|document)\/[^/]+/i;

/** A longer text is a sentence or a card */
const MAX_WORDS = 10;

/** Whether a link asks a reader to give, to join or to stand by the site. `siteName` is the site's, as its domain writes it */
export function asksForSupport(text: string, href: string, siteName = ''): boolean {
  if (readsAs(text, ASKS) || ASKING_ADDRESS.test(foldHref(href).replace(/^(?:https?:)?\/\/[^/]*/i, ''))) return true;
  // "Support Example" on example.com; "Example Support" answers questions
  const [, named] = /^(?:please\s+)?support\s+(.+)$/i.exec(text.trim()) ?? [];
  return named !== undefined && siteName.length > 2 && named.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').startsWith(siteName);
}

const siteNameOf = (context: AuditContext): string => (registrableDomain(new URL(finalUrlOf(context)).hostname) ?? '').split('.')[0]!.replace(/[^\p{L}\p{N}]/gu, '');

const asking = oncePerDocument((): Map<string, ReadonlySet<string>> => new Map());

/** The addresses some link of the page asks for support with. A second link may call the same address "Support" alone */
export function addressesThatAsk(context: AuditContext): ReadonlySet<string> {
  const { $ } = context;
  const url = finalUrlOf(context);
  const known = asking($);
  let found = known.get(url);
  if (!found) known.set(url, (found = collectAsking($, baseUrlOf(context), siteNameOf(context))));
  return found;
}

const addressKey = (href: string, base: string): string | null => {
  if (!URL.canParse(href, base)) return null;
  const { host, pathname } = new URL(href, base);
  return `${host}${pathname.replace(/\/+$/, '')}`;
};

function collectAsking($: CheerioAPI, base: string, siteName: string): ReadonlySet<string> {
  const found = new Set<string>();
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    // `/about#donate` is one part of a page that has others
    if (href.includes('#')) continue;
    const key = addressKey(href, base);
    // The homepage is linked by every name
    if (key !== null && (key.includes('/') || HELP_HOST.test(key.split('.')[0]!))) {
      if (asksForSupport(linkName($, el).replace(/\s+/g, ' ').trim(), href, siteName)) found.add(key);
    }
  }
  return found;
}

/**
 * Whether a link asks for support by its name or its address, or, where its name
 * may mean either, another link of the page does so with the same address.
 * `isClear` says that the name cannot: "Contact us".
 */
export function isAskingLink(context: AuditContext, text: string, href: string, isClear: boolean): boolean {
  if (asksForSupport(text, href, siteNameOf(context))) return true;
  if (isClear) return false;
  const key = addressKey(href, baseUrlOf(context));
  return key !== null && addressesThatAsk(context).has(key);
}

/** Whether a link leads to the site's own help center on a host of its own and is called so. `leadsToAnotherSite` has said whose it is */
export function leadsToHelpCenter(context: AuditContext, text: string, href: string): boolean {
  const base = baseUrlOf(context);
  if (!URL.canParse(href, base)) return false;
  const { protocol, hostname, pathname } = new URL(href, base);
  if (!/^https?:$/.test(protocol) || hostname === registrableDomain(hostname) || !HELP_HOST.test(hostname.split('.')[0]!) || hostname === new URL(finalUrlOf(context)).hostname) return false;
  if (text === '' || text.split(/\s+/).length > MAX_WORDS) return false;
  return readsAs(text, REACHES) || (readsAs(text, HELPS) && !ARTICLE.test(pathname));
}
