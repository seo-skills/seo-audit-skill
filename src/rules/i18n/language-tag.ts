/**
 * Language tags, as `<html lang>` and hreflang carry them.
 *
 * Three rules each had their own pattern and each got BCP 47 wrong in a
 * different way (GitHub issue #14): `i18n-lang-attribute` warned on `es-419`,
 * `EN-US` and `de-CH-1996` and passed the malformed `es419`, and both
 * hreflang rules failed a script subtag (`zh-Hant`) or a lowercase region
 * (`en-gb`). Tags are case-insensitive (RFC 5646, section 2.1.1).
 */

/**
 * RFC 5646 section 2.1 well-formedness. The ABNF also allows a 4-letter or a
 * 5 to 8-letter primary subtag, but none is registered, so `english` is still
 * reported as the mistake it is.
 */
const LANGUAGE_TAG = new RegExp(
  '^(?:' +
    '[a-z]{2,3}(?:-[a-z]{3}){0,3}' + // language, then up to three extlang subtags
    '(?:-[a-z]{4})?' + // script (ISO 15924)
    '(?:-(?:[a-z]{2}|\\d{3}))?' + // region (ISO 3166-1 alpha-2 or UN M.49)
    '(?:-(?:[a-z\\d]{5,8}|\\d[a-z\\d]{3}))*' + // variants
    '(?:-[a-wy-z\\d](?:-[a-z\\d]{2,8})+)*' + // extensions
    '(?:-x(?:-[a-z\\d]{1,8})+)?' + // private use
    '|x(?:-[a-z\\d]{1,8})+' + // a private-use tag on its own
    '|en-gb-oed|i-(?:ami|bnn|default|enochian|hak|klingon|lux|mingo|navajo|pwn|tao|tay|tsu)|sgn-(?:be-fr|be-nl|ch-de)' + // irregular grandfathered tags
    ')$',
  'i'
);

/**
 * What Google reads as an hreflang code besides `x-default`: an ISO 639-1
 * language with an optional ISO 15924 script and an optional ISO 3166-1
 * alpha-2 region (`de`, `en-GB`, `zh-Hant`, `zh-Hans-US`), in any case.
 * Google documents no numeric region or variant there, so `es-419` and
 * `de-CH-1996` are valid `<html lang>` values but not hreflang codes.
 */
const HREFLANG_CODE = /^([a-z]{2})(?:-[a-z]{4})?(?:-[a-z]{2})?$/i;

/** Short enough to hold no sentence: a language, and a script or a region or both */
const NAMEABLE = /^(?:x-default|[a-z]{2,3}(?:-[a-z]{4})?(?:-(?:[a-z]{2}|\d{3}))?)$/i;

/**
 * A page's language code as advice may name it, or `instead` where it is some
 * other text: an agent acts on advice, so no free text of the site goes in it.
 */
export const nameable = (code: string | undefined, instead: string): string => (code !== undefined && NAMEABLE.test(code) ? code : instead);

const LANGUAGE_NAMES = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });

/**
 * Whether two letters name a language (ISO 639-1). Any two letters would let
 * a country code stand in for a language, as in `hreflang="GB"`, which the
 * old case-sensitive patterns rejected only because it was upper case.
 */
export function isTwoLetterLanguage(code: string): boolean {
  return LANGUAGE_NAMES.of(code.toLowerCase()) !== undefined;
}

/** The English name of a language code, `Basque` of `eu`; undefined for a code that names none */
export function languageName(code: string): string | undefined {
  try {
    return LANGUAGE_NAMES.of(code);
  } catch {
    return undefined;
  }
}

/** Languages with a code of their own that hreflang can only call `zh` */
const CHINESE = new Set(['cmn', 'yue']);

/** What a primary subtag calls its language, in lower case: `english` of `en`, `eng` and `english` */
const tongueOf = (primary: string): string => (CHINESE.has(primary) ? 'chinese' : (languageName(primary) ?? primary).toLowerCase());

/** Whether an `<html lang>` written in another way (`eng`, `english`, `deutsch`) means the language of an ISO 639-1 code */
export function meansLanguage(written: string, code: string): boolean {
  return tongueOf(written) === tongueOf(code) || new Intl.DisplayNames([code], { type: 'language' }).of(code)?.toLowerCase() === written;
}

let namesOfCodes: Set<string> | undefined;

/** Whether a tag names a language that ISO 639-1 has no code for (`gsw`), so no hreflang can match it */
export function hasNoHreflangCode(primary: string): boolean {
  if (primary.length !== 3 || languageName(primary) === undefined) return false;
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  namesOfCodes ??= new Set(letters.flatMap((a) => letters.map((b) => tongueOf(a + b))));
  return !namesOfCodes.has(tongueOf(primary));
}

/** A well-formed BCP 47 tag whose two-letter primary language, if it has one, exists */
export function isLanguageTag(tag: string): boolean {
  if (!LANGUAGE_TAG.test(tag)) return false;
  const primary = tag.slice(0, tag.indexOf('-') === -1 ? tag.length : tag.indexOf('-'));
  return primary.length !== 2 || isTwoLetterLanguage(primary);
}

/** The hreflang fallback value, in any case */
export function isXDefault(value: string): boolean {
  return value.toLowerCase() === 'x-default';
}

/** An hreflang value Google reads: `x-default`, or a language with an optional script and region */
export function isHreflangCode(value: string): boolean {
  if (isXDefault(value)) return true;
  const match = HREFLANG_CODE.exec(value);
  return match !== null && isTwoLetterLanguage(match[1]!);
}

/**
 * The 249 officially assigned ISO 3166-1 alpha-2 country codes, plus `XK`.
 *
 * Google reads the region of an hreflang code as an ISO 3166-1 alpha-2 code
 * (Google Search Central, "Tell Google about localized versions of your
 * page"). `Intl.DisplayNames` cannot be the test: it also names reserved and
 * withdrawn codes such as `UK`, `EU` and `SU`. `XK` sits in the private-use
 * block, but Kosovo is widely written that way (CLDR uses it), so it passes.
 */
const COUNTRY_CODES = new Set(
  (
    'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
    'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET ' +
    'FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ' +
    'ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ ' +
    'LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
    'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
    'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ ' +
    'UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK'
  ).split(' ')
);

/** Whether two letters are a country's ISO 3166-1 code, in any case */
export const isCountryCode = (code: string): boolean => COUNTRY_CODES.has(code.toUpperCase());

/** Codes people write for a country whose ISO code is a different one */
const MISTAKEN_FOR: Record<string, string> = {
  UK: 'GB', // the United Kingdom is GB; UK is only reserved
  EL: 'GR', // EL is the EU's own abbreviation for Greece
};

/** Reserved codes that name a group of countries, so no single country can replace them */
const GROUPINGS = new Set(['EU', 'EZ', 'UN']);

/** Whether two letters can stand for a place: a country, or a group of them such as `eu` */
export const isRegionCode = (code: string): boolean => isCountryCode(code) || GROUPINGS.has(code.toUpperCase());

/** ISO 3166-1 keeps AA, QM to QZ, XA to XZ and ZZ for private use */
function isPrivateUse(region: string): boolean {
  return region === 'AA' || region === 'ZZ' || /^Q[M-Z]$/.test(region) || /^X[A-Z]$/.test(region);
}

/** An hreflang code's two-letter region subtag, as written */
const HREFLANG_REGION = /^[a-z]{2}(?:-[a-z]{4})?-([a-z]{2})$/i;

/** Why an hreflang code's region names no country */
export interface HreflangRegionIssue {
  /** The region subtag as written */
  region: string;
  /** The country code the author most likely meant (`UK` → `GB`) */
  likely?: string;
  /** A group of countries (`EU`): the fix is to drop the region */
  grouping?: true;
  /** A code kept for private use (`AA`, `QM`–`QZ`, `XA`–`XZ`, `ZZ`) */
  privateUse?: true;
}

/**
 * What is wrong with the region of an hreflang code, or null when there is
 * nothing to report: the region is an assigned country code (in any case),
 * the code has no region, or the value is not an hreflang code at all, which
 * `isHreflangCode` and the rules that call it already report.
 */
export function hreflangRegionIssue(value: string): HreflangRegionIssue | null {
  if (isXDefault(value) || !isHreflangCode(value)) return null;
  const written = HREFLANG_REGION.exec(value)?.[1];
  if (written === undefined) return null;
  const region = written.toUpperCase();
  if (COUNTRY_CODES.has(region)) return null;
  if (MISTAKEN_FOR[region]) return { region: written, likely: MISTAKEN_FOR[region] };
  if (GROUPINGS.has(region)) return { region: written, grouping: true };
  if (isPrivateUse(region)) return { region: written, privateUse: true };
  return { region: written };
}

/**
 * The language of an hreflang code in lower case: `en` of `en-gb`. One URL may carry several codes of
 * one language. Google, "Tell Google about localized versions of your page", on
 * the catch-all `en` page beside `en-IE`, `en-CA` and `en-AU`: "It can be one of
 * the specific pages, if you choose." It allows no such thing for two languages,
 * which one page cannot both be written in. `nb` is what `no` stands for.
 */
function languageOf(code: string): string {
  const language = code.split('-')[0]!;
  return language === 'nb' ? 'no' : language;
}

/** Whether hreflang codes in lower case name more than one language */
export const severalLanguages = (codes: Iterable<string>) => new Set([...codes].map(languageOf)).size > 1;
