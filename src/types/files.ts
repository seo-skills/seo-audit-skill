/**
 * The files a run's pages use (images, scripts, stylesheets), and what came of
 * each.
 */
import type { FilesNotAsked } from '../site/file-words.js';

export type FileKind = 'image' | 'script' | 'style';

/**
 * Where a page names a file: an `<img>`, a size in `srcset` or `<picture>`, a
 * video's poster, an image button, an `<image>` or `<use>` in an `<svg>`, the
 * content for visitors without scripts, a `<script>` or a `<link>`. `browser`:
 * nowhere in its HTML, a script or a style asked for it.
 */
export type FileSource = 'img' | 'srcset' | 'poster' | 'input' | 'svg' | 'noscript' | 'script' | 'link' | 'browser';

/** A file a page uses, under the address the page asks for: http(s), without its fragment */
export interface PageFile {
  url: string;
  kind: FileKind;
  /** Where the page names it */
  source?: FileSource;
  /** Why this run does not ask for it, though the page names it; absent for one that is asked */
  unasked?: string;
  /** Only a browser saw the page ask for it: its address is not in the HTML */
  rendered?: true;
}

/**
 * `broken`: a visitor does not get it (404, 410, 5xx, no such host, a
 * redirect loop a browser met; for an image a 400 too, as `images-broken` reads it). `unverified`: it
 * was asked for, and no answer said whether it loads: the server refused this
 * client, told it to come back later, was silent, or did not finish the body.
 * `not-checked`: nobody asked for it.
 */
export type FileVerdict = 'ok' | 'broken' | 'unverified' | 'not-checked';

/** What the run learned about one file. A number it did not learn is null, never 0 */
export interface FileAnswer {
  /** As asked, the same as {@link PageFile.url} */
  url: string;
  check: FileVerdict;
  /** After its redirects; null when there was no answer */
  status: number | null;
  /**
   * The file's size. Of a script or stylesheet, and of anything a browser
   * loaded, the size after decompression.
   */
  bytes: number | null;
  /** The file is larger than `bytes`: reading stopped there, and the server states no size */
  bytesAtLeast?: true;
  /** Bytes the server sends for it, compressed when it compresses */
  transferBytes: number | null;
  contentType: string | null;
  /** Where its redirects end; null without any */
  redirectsTo: string | null;
  /** How many redirects: 0 for none, null when it redirects and the count is not known */
  redirects: number | null;
  /** What the address itself answered when it redirects: 301, 302, … */
  redirectStatus: number | null;
  /** Why it is broken, unverified or not checked, in words */
  reason: string | null;
}

/** Every file of the run, each asked once at most */
export interface FileCheck {
  /** File URL (no fragment) to what came of it */
  results: ReadonlyMap<string, FileAnswer>;
  /** How many of them no request was made for, by what held it back */
  notAsked?: FilesNotAsked;
}
