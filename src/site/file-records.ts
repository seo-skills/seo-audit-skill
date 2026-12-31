/**
 * The files of a run as they are stored with its audit
 * (`storage/audits-db/file-store.ts`): what each page uses, and what came of
 * each file. The rules read `context.fileCheck` instead.
 */
import type { AuditContext, FileAnswer, FileCheck, FileKind, FileSource, PageFile } from '../types.js';
import { finalUrlOf, stripUserinfo } from '../crawler/url-filter.js';
import { NOT_ASKED } from './file-words.js';
import { pageFiles } from './page-files.js';
import { sameSite } from './resources.js';

/** One file as a page uses it */
export interface UsedFile {
  /** Without credentials */
  url: string;
  kind: FileKind;
  /** Where the page names it */
  source?: FileSource;
  /** On the audited site or a subdomain of it */
  own: boolean;
}

/** One distinct file, with what the run learned about it */
export interface StoredFile extends Omit<FileAnswer, 'contentType'> {
  /** What sort of image, script or stylesheet it is: `jpeg`, `js`, `css`; null when neither its answer nor its address says */
  format: string | null;
}

/** The files of an audit stored in one go */
export interface AuditFiles {
  /** By the page's position */
  pages: ReadonlyMap<number, UsedFile[]>;
  files: readonly StoredFile[];
  /** Files past {@link MAX_FOREIGN_FILES} */
  leftOut: number;
  /** Files a browser loaded past the rows it keeps of one page, once per page: their addresses are not known */
  uncounted?: number;
}

/**
 * Most files of other sites one audit lists that no HTML names. An advertising
 * tag asks for an address of its own on every page, and a crawl of thousands of
 * rendered pages would store them all. Those left out are counted.
 */
export const MAX_FOREIGN_FILES = 5000;

const BY_TYPE: ReadonlyArray<[pattern: RegExp, format: string]> = [
  [/^image\/(?:jpe?g|pjpeg)/, 'jpeg'],
  [/^image\/svg/, 'svg'],
  [/^image\/(?:x-icon|vnd\.microsoft\.icon)/, 'ico'],
  [/^image\/(png|gif|webp|avif|bmp|tiff|heic|jxl|apng)/, ''],
  [/javascript|ecmascript/, 'js'],
  [/^text\/css/, 'css'],
];
const BY_EXTENSION: Readonly<Record<string, string>> = {
  jpg: 'jpeg', jpeg: 'jpeg', png: 'png', gif: 'gif', webp: 'webp', avif: 'avif', svg: 'svg', ico: 'ico', bmp: 'bmp', tif: 'tiff', tiff: 'tiff',
  heic: 'heic', jxl: 'jxl', apng: 'apng', js: 'js', mjs: 'js', css: 'css',
};

/** A file's format: what its server says of one that loads, else its address */
export function formatOf({ url, check, contentType }: Pick<FileAnswer, 'url' | 'check' | 'contentType'>): string | null {
  const type = check === 'ok' ? (contentType ?? '').trim().toLowerCase() : '';
  for (const [pattern, format] of BY_TYPE) {
    const match = pattern.exec(type);
    if (match) return format || match[1]!;
  }
  const extension = /\.([a-z0-9]{2,5})$/i.exec(new URL(url).pathname)?.[1]?.toLowerCase();
  return (extension && BY_EXTENSION[extension]) ?? null;
}

const plain = (url: string): string => (url.includes('@') ? stripUserinfo(url) : url);

/** Notes the files of a run's pages as they are recorded, and names them once at its end */
export class FileRecords {
  /** Every file noted, by its address as asked, to its address as stored */
  private readonly used = new Map<string, PageFile>();
  private readonly leftOut = new Set<string>();
  private foreign = 0;
  private uncounted = 0;

  /** The files of one page */
  take(context: AuditContext): UsedFile[] {
    const site = finalUrlOf(context);
    this.uncounted += context.resourceLedger?.droppedFiles ?? 0;
    return pageFiles(context).flatMap((file) => {
      const own = sameSite(file.url, site);
      if (!this.used.has(file.url)) {
        if (file.rendered && !own) {
          if (this.foreign >= MAX_FOREIGN_FILES) {
            this.leftOut.add(file.url);
            return [];
          }
          this.foreign++;
        }
        this.used.set(file.url, file);
      }
      return [{ url: plain(file.url), kind: file.kind, ...(file.source && { source: file.source }), own }];
    });
  }

  /** What came of each, once nothing more is asked */
  settle(check: FileCheck | undefined): { files: StoredFile[]; leftOut: number; uncounted: number } {
    const files = [...this.used.values()].map(({ url }): StoredFile => {
      const known = check?.results.get(url);
      const { contentType, ...answer } = known ?? {
        check: 'not-checked' as const, status: null, bytes: null, transferBytes: null, contentType: null, redirectsTo: null, redirects: null, redirectStatus: null, reason: NOT_ASKED,
      };
      return { ...answer, url: plain(url), redirectsTo: answer.redirectsTo && plain(answer.redirectsTo), format: formatOf({ url, check: answer.check, contentType }) };
    });
    return { files, leftOut: this.leftOut.size, uncounted: this.uncounted };
  }
}
