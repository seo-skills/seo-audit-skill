/**
 * Which files a page uses: the images, scripts and stylesheets its HTML names,
 * and, when a browser loaded it, those its scripts and styles asked for.
 */
import type { CheerioAPI } from 'cheerio';
import type { AssetInfo, AuditContext, FileKind, PageFile } from '../types.js';
import { inTemplate } from '../crawler/image-source.js';
import { imageTarget } from './image-checks.js';

/** The URL to request for a file, without its fragment; null for one that is not http(s) */
export const fileTarget = imageTarget;

/** A `type` a browser runs as a script: none, `module`, or a JavaScript type (HTML Standard, "the script element") */
const RUNS = /^(?:module|(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\d\.\d)?|text\/(?:jscript|livescript))$/i;

/** The scripts and stylesheets a document names, in its order. A block a consent tool holds back (`type="text/plain"`) is not loaded */
export function linkedFiles($: CheerioAPI, baseUrl: string): PageFile[] {
  const found = new Map<string, PageFile>();
  for (const element of $('script[src], link[rel][href]').toArray()) {
    const $el = $(element);
    const script = element.tagName === 'script';
    const type = ($el.attr('type') ?? '').split(';')[0]!.trim();
    if (script ? type !== '' && !RUNS.test(type) : type !== '' && type.toLowerCase() !== 'text/css') continue;
    if (!script && !$el.attr('rel')!.toLowerCase().split(/\s+/).includes('stylesheet')) continue;
    const address = ($el.attr(script ? 'src' : 'href') ?? '').trim();
    if (address === '' || !URL.canParse(address, baseUrl) || inTemplate(element)) continue;
    const url = fileTarget(new URL(address, baseUrl).href);
    if (url && !found.has(url)) found.set(url, { url, kind: script ? 'script' : 'style' });
  }
  return [...found.values()];
}

const ASSET_KINDS: Readonly<Record<string, FileKind>> = { image: 'image', script: 'script', stylesheet: 'style' };

/** The address a browser asked for, before any redirect; null for a kind of file that is not listed */
export function askedFile(asset: AssetInfo): PageFile | null {
  const kind = ASSET_KINDS[asset.resourceType];
  const url = kind && fileTarget(asset.redirectChain[0]?.url ?? asset.url);
  return url ? { url, kind: kind!, rendered: true } : null;
}

/** Every file a page uses, each once. A page read without a browser has the ones its HTML names */
export function pageFiles(context: Pick<AuditContext, 'images' | 'files' | 'assets'>): PageFile[] {
  const found = new Map<string, PageFile>();
  const add = (file: PageFile | null) => {
    if (file && !found.has(file.url)) found.set(file.url, file);
  };
  for (const { src, loaded } of context.images ?? []) {
    for (const address of [src, ...(loaded ?? [])]) {
      const url = fileTarget(address);
      add(url === null ? null : { url, kind: 'image' });
    }
  }
  for (const file of context.files ?? []) add(file);
  for (const asset of context.assets ?? []) add(askedFile(asset));
  return [...found.values()];
}
