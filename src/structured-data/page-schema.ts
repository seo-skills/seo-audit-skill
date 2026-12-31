/** A page's structured data, read once and held to schema.org and to Google's documentation */
import type { CheerioAPI } from 'cheerio';
import { checkGoogle } from './check-google.js';
import { checkVocabulary } from './check-vocabulary.js';
import type { SchemaEntry } from './model.js';
import { readStructuredData } from './read.js';
import { loadVocabulary } from './vocabulary.js';

const checked = new WeakMap<CheerioAPI, Promise<SchemaEntry[]>>();

/** The checks of one page all ask for it, so it is worked out once for a document */
export function checkedStructuredData($: CheerioAPI, page: { url: string; baseUrl: string }): Promise<SchemaEntry[]> {
  let entries = checked.get($);
  if (!entries) checked.set($, (entries = readAndCheck($, page)));
  return entries;
}

async function readAndCheck($: CheerioAPI, { url, baseUrl }: { url: string; baseUrl: string }): Promise<SchemaEntry[]> {
  const entries = readStructuredData($, baseUrl);
  if (!entries.some(({ kind }) => kind === 'item')) return entries;
  const vocabulary = await loadVocabulary();
  checkVocabulary(entries, vocabulary);
  // "The home page of a domain or subdomain": the front page of a folder has no site name of its own
  checkGoogle(entries, { vocabulary, isHomepage: URL.canParse(url) && new URL(url).pathname === '/' });
  return entries;
}
