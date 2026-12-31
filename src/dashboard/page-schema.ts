/**
 * The structured data of one stored page as a tree, held to schema.org and to
 * Google's documentation. One read for every surface: `seomator schema`, the
 * dashboard's API, the desktop app and the MCP server. Nothing of it is
 * stored: it is worked out from the HTML the audit kept, so an audit made
 * before a vocabulary was updated is read with the new one.
 */
import { documentBaseUrl } from '../crawler/fetcher.js';
import { missingHtml, readStoredPage, spellings, type PageDocument } from '../diff/stored.js';
import { parseHtml } from '../pages/parse-html.js';
import { csvRecord, CSV_BOM, type CsvDelimiter } from '../shared/csv.js';
import { getPageByUrl } from '../storage/audits-db/pages.js';
import type { AuditsDatabase } from '../storage/audits-db/index.js';
import type { HtmlRemovalReason } from '../storage/html-store.js';
import { GOOGLE_READ_ON } from '../structured-data/google-features.js';
import { countIssues, issueRows, itemsIn, type IssueCounts, type SchemaEntry } from '../structured-data/model.js';
import { checkedStructuredData } from '../structured-data/page-schema.js';
import { MAX_ITEMS } from '../structured-data/read.js';
import { loadVocabulary } from '../structured-data/vocabulary.js';

/** `GET /api/audits/:id/page/structured-data`, the desktop app's `db:page-schema`, and `seomator schema --format json` */
export interface PageSchemaDto {
  auditId: string;
  url: string;
  document: PageDocument;
  /** False when the HTML is not there; `message` says why. Not the same as a page without structured data. */
  stored: boolean;
  message: string | null;
  removed: HtmlRemovalReason | null;
  /** What the page was held to. The license asks for the name of the vocabulary's authors to be shown. */
  checkedAgainst: { vocabulary: string; released: string; license: string; googleReadOn: string };
  /** Top-level pieces of data: as many as `entries`, and as `structured.total` of the page's contents */
  total: number;
  /** One for each issue in `entries` that is not a note */
  counts: IssueCounts;
  /** Set when the page has more items than are read: the entries are the first ones */
  cutAt: number | null;
  entries: SchemaEntry[];
}

const MAX_SOURCE = 20_000;
/** Longest text value handed on; a description is shown by its start */
const MAX_TEXT = 1000;

/** Null when there is no such audit */
export async function getPageSchema(db: AuditsDatabase, auditId: string, url: string, document: PageDocument = 'source'): Promise<PageSchemaDto | null> {
  const audit = db.getAudit(auditId);
  if (!audit) return null;
  const vocabulary = await loadVocabulary();
  const answer = (rest: Pick<PageSchemaDto, 'url' | 'stored' | 'message' | 'removed'>, entries: SchemaEntry[]): PageSchemaDto => {
    let items = 0;
    for (const entry of entries) if (entry.kind === 'item') for (const _ of itemsIn(entry.item)) items++;
    return {
      auditId,
      document,
      ...rest,
      checkedAgainst: { vocabulary: `schema.org ${vocabulary.version}`, released: vocabulary.released, license: vocabulary.license, googleReadOn: GOOGLE_READ_ON },
      total: entries.length,
      counts: countIssues(entries),
      cutAt: items >= MAX_ITEMS ? MAX_ITEMS : null,
      entries: entries.map(shortened),
    };
  };

  const stored = readStoredPage(db, auditId, url, document);
  if (!stored) return answer({ url, stored: false, message: missingHtml(db, auditId, url, document), removed: db.html.status(auditId).removedReason }, []);
  const finalUrl = spellings(url).map((form) => getPageByUrl(db.getDb(), audit.id, form)).find(Boolean)?.finalUrl ?? stored.url;
  const $ = parseHtml(stored.html);
  return answer({ url: stored.url, stored: true, message: null, removed: null }, await checkedStructuredData($, { url: finalUrl, baseUrl: documentBaseUrl($, finalUrl) }));
}

/** A page can hold a megabyte in one property. The tree is made for this answer alone, so it is cut in place. */
function shortened(entry: SchemaEntry): SchemaEntry {
  if (entry.kind === 'item') {
    for (const item of itemsIn(entry.item)) {
      for (const { values } of item.fields) for (const value of values) if (value.kind === 'text' && typeof value.text === 'string' && value.text.length > MAX_TEXT) value.text = `${value.text.slice(0, MAX_TEXT)}…`;
    }
  }
  return entry.source === null ? entry : { ...entry, source: entry.source.slice(0, MAX_SOURCE) };
}

/** Every issue as a row, notes among them */
export function* pageSchemaCsv({ entries }: PageSchemaDto, delimiter: CsvDelimiter): Generator<string> {
  yield CSV_BOM + csvRecord(['Place', 'Format', 'Type', 'Field', 'Level', 'Source', 'Problem', 'Google result', 'Documentation'], delimiter);
  for (const row of issueRows(entries)) {
    yield csvRecord([row.place, row.format, row.type, row.field, row.level, row.source ?? 'JSON', row.message, row.result, row.documentation], delimiter);
  }
}
