import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { agree, counted, every } from '../count.js';
import { linkHeaderLinks } from '../../pages/indexability.js';

/**
 * Font loading thresholds
 */
const THRESHOLDS = {
  maxFontFiles: 6, // Warn if more than 6 font files
};

interface GoogleFontsLink {
  href: string;
  hasDisplaySwap: boolean;
  /** Only icon fonts: no display value is asked of it */
  iconFont?: true;
}

const hasDisplay = (href: string): boolean => /[?&]display=(?:swap|optional|fallback|block)\b/.test(href);

/**
 * Whether a Google Fonts URL asks for nothing but Material Icons or Symbols.
 * An icon is a word in the page ("search") that its font draws as a picture.
 * With `swap` the word shows until the font is there, so the advice for text
 * fonts is wrong for these.
 */
function onlyIconFonts(href: string): boolean {
  const families = [...href.matchAll(/[?&](?:amp;)?family=([^&]+)/g)].flatMap((match) => match[1].split(/\||%7C/i));
  return families.length > 0 && families.every((family) => /^Material(?:\+|%20| )(?:Icons|Symbols)/i.test(family));
}

/** What the render says of fonts the HTML does not declare; undefined without a render's file list */
function loadedFonts(context: AuditContext): { files: string[]; googleWithoutDisplay: string[] } | undefined {
  if (!context.assets) return undefined;
  const ok = context.assets.filter((asset) => asset.statusCode >= 200 && asset.statusCode < 300);
  const inHtml = new Set<string>();
  context.$('link[href*="fonts.googleapis.com"]').each((_, el) => {
    inHtml.add((context.$(el).attr('href') ?? '').replace(/^(?:https?:)?\/\//, ''));
  });
  return {
    files: [...new Set(ok.filter((asset) => asset.resourceType === 'font').map((asset) => asset.url))],
    googleWithoutDisplay: ok
      .map((asset) => asset.url)
      .filter((url) => /^https?:\/\/fonts\.googleapis\.com\/(?:css|icon)/.test(url) && !hasDisplay(url) && !onlyIconFonts(url))
      // One the HTML links is judged from its tag
      .filter((url, index, all) => all.indexOf(url) === index && !inHtml.has(url.replace(/^https?:\/\//, ''))),
  };
}

interface FontAnalysis {
  preloadedFonts: string[];
  googleFontsLinks: GoogleFontsLink[];
  fontFacesWithDisplay: number;
  /** Those that wait with the text hidden: no font-display, or `auto`, which does the same */
  fontFacesWithoutDisplay: number;
  /** Of those, the ones that say `font-display: auto` */
  fontFacesWithAutoDisplay: number;
  /** Faces held in the CSS itself: no file is waited for, so they have no display to set */
  embeddedFontFaces: number;
  /** Fonts declared: a font split by unicode-range is one, however many files hold it */
  totalFontLinks: number;
  /** The files that hold them */
  fontFileCount: number;
  hasAnyOptimization: boolean;
}

/** What a face is one slice of, when it has a `unicode-range`: its family, weight and style */
function slicedFont(fontFace: string): string | null {
  const value = (name: string): string | undefined =>
    fontFace.match(new RegExp(`[{;\\s]${name}\\s*:\\s*([^;}]+)`, 'i'))?.[1].replace(/['"]/g, '').trim().toLowerCase();
  if (value('unicode-range') === undefined) return null;
  const weight = value('font-weight') ?? '400';
  const named: Record<string, string> = { normal: '400', bold: '700' };
  return [value('font-family'), named[weight] ?? weight, value('font-style') ?? 'normal'].join('|');
}

/** Whether a face names a file at all: a `local()` fallback with adjusted metrics, or one with no `src`, downloads nothing */
const hasAddress = (fontFace: string): boolean => /url\s*\(/i.test(fontFace);

/** Fonts the server names in a `Link: <…>; rel=preload; as=font` header, which the browser reads before the HTML */
const preloadedByHeader = (headers: AuditContext['headers']): string[] =>
  linkHeaderLinks(headers['link'])
    .filter(({ params }) => (params['rel'] ?? '').toLowerCase().split(/\s+/).includes('preload') && params['as']?.toLowerCase() === 'font')
    .map(({ target }) => target);

const fileName = (url: string): string => url.replace(/[?#].*$/, '').replace(/^.*\//, '');

/** Whether every address in a face's `src` is a `data:` URI: the font arrives with the CSS that declares it */
function isEmbedded(fontFace: string): boolean {
  const urls = [...fontFace.matchAll(/url\s*\(\s*['"]?\s*([^\s'")]+)/gi)].map((match) => match[1]);
  return urls.length > 0 && urls.every((url) => /^data:/i.test(url));
}

/**
 * Analyze font loading on the page
 */
function analyzeFontLoading({ $, headers }: AuditContext): FontAnalysis {
  const inHeader = preloadedByHeader(headers);
  const preloadedFonts: string[] = [...inHeader];
  const googleFontsLinks: GoogleFontsLink[] = [];
  let fontFacesWithDisplay = 0;
  let fontFacesWithoutDisplay = 0;
  let fontFacesWithAutoDisplay = 0;
  let embeddedFontFaces = 0;

  // Check for preloaded fonts
  $('link[rel="preload"][as="font"]').each((_, el) => {
    const href = $(el).attr('href');
    if (href && !preloadedFonts.includes(href)) {
      preloadedFonts.push(href);
    }
  });

  // Check Google Fonts stylesheets for a display value. A preconnect to the
  // same hosts loads no font and has no display to set
  $('link[rel="stylesheet"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (href.includes('fonts.googleapis.com') || href.includes('fonts.gstatic.com')) {
      googleFontsLinks.push({ href, hasDisplaySwap: hasDisplay(href), ...(onlyIconFonts(href) && { iconFont: true as const }) });
    }
  });

  // Check inline @font-face for font-display
  $('style').each((_, el) => {
    const content = $(el).html() || '';
    // Count @font-face declarations
    const fontFaceMatches = content.match(/@font-face\s*\{[^}]*\}/g) || [];
    for (const fontFace of fontFaceMatches) {
      if (!hasAddress(fontFace)) continue;
      if (isEmbedded(fontFace)) {
        embeddedFontFaces++;
      } else if (/font-display\s*:\s*(swap|optional|fallback|block)/i.test(fontFace)) {
        fontFacesWithDisplay++;
      } else {
        fontFacesWithoutDisplay++;
        if (/font-display\s*:\s*auto/i.test(fontFace)) fontFacesWithAutoDisplay++;
      }
    }
  });

  // Count font files (woff, woff2, ttf, otf, eot): one per @font-face, whose
  // `src` lists the same font in several formats and the browser takes the
  // first it can read. A file preloaded for a face is that face's file
  const faces = new Map<string, string[]>();
  // A browser fetches a face with a `unicode-range` only when the page uses a
  // character in it (MDN, "unicode-range"), so the slices of one font are not
  // that many fonts to load
  const slices = new Map<string, Set<string>>();
  const whole = new Set<string>();
  $('style').each((_, el) => {
    for (const fontFace of ($(el).html() || '').match(/@font-face\s*\{[^}]*\}/g) || []) {
      const files = [...fontFace.matchAll(/url\s*\(\s*['"]?([^'")]*\.(?:woff2?|ttf|otf|eot)[^'")]*)/gi)].map((match) => match[1].trim());
      const taken = files.find((file) => /\.woff2/i.test(file)) ?? files.find((file) => !/\.eot/i.test(file)) ?? files[0];
      if (!taken) continue;
      faces.set(taken, [...(faces.get(taken) ?? []), ...files]);
      const font = slicedFont(fontFace);
      if (font === null) whole.add(taken);
      else slices.set(font, (slices.get(font) ?? new Set()).add(taken));
    }
  });
  const inFaces = new Set([...faces.values()].flat());
  const linked = new Set<string>();
  $('link[rel="preload"][as="font"], link[href*=".woff"], link[href*=".woff2"], link[href*=".ttf"]').each((_, el) => {
    const href = $(el).attr('href')?.trim();
    if (href && !inFaces.has(href)) linked.add(href);
  });
  const named = new Set([...inFaces, ...linked].map(fileName));
  for (const href of inHeader) if (!named.has(fileName(href))) linked.add(href);
  // The weights of a variable font share its files, and those count once
  const seen = new Set(whole);
  let slicedFonts = 0;
  for (const files of slices.values()) {
    if ([...files].some((file) => !seen.has(file))) slicedFonts++;
    for (const file of files) seen.add(file);
  }
  const totalFontLinks = whole.size + slicedFonts + linked.size;
  const fontFileCount = faces.size + linked.size;

  const hasAnyOptimization =
    preloadedFonts.length > 0 ||
    googleFontsLinks.some((f) => f.hasDisplaySwap) ||
    fontFacesWithDisplay > 0;

  return {
    preloadedFonts,
    googleFontsLinks,
    fontFacesWithDisplay,
    fontFacesWithoutDisplay,
    fontFacesWithAutoDisplay,
    embeddedFontFaces,
    totalFontLinks,
    fontFileCount,
    hasAnyOptimization,
  };
}

/**
 * Rule: Check font loading best practices
 *
 * Poor font loading causes Flash of Invisible Text (FOIT) or
 * Flash of Unstyled Text (FOUT), impacting LCP and user experience.
 * Best practices:
 * - Use font-display: swap or optional in @font-face
 * - Preload critical fonts
 * - Add &display=swap to Google Fonts URLs (icon fonts excepted)
 *
 * More than 6 fonts warn. The slices of one font, split by `unicode-range`,
 * count as one. When that is all there is to say, the advice is about the
 * number, and names how many the render downloaded: a face the page does not
 * use costs its CSS and no download. A font embedded as a `data:` URI is not waited for, so its face
 * is asked for no `font-display`; what it weighs is `perf-page-weight`'s. Nor
 * is a face with no address, a `local()` fallback that keeps the layout still.
 *
 * Fonts declared in an external stylesheet are not in the HTML. A render lists
 * the files the page loaded, a Google Fonts stylesheet another one imports
 * included; without one, a page with external stylesheets and no font in its
 * HTML is not measured.
 */
export const fontLoadingRule = defineRule({
  id: 'perf-font-loading',
  name: 'Font Loading',
  description: 'Checks for font loading best practices (font-display, preload)',
  category: 'perf',
  weight: 15,
  run: (context: AuditContext) => {
    const { $ } = context;
    const analysis = analyzeFontLoading(context);

    const issues: string[] = [];
    let severity: 'pass' | 'warn' | 'fail' = 'pass';

    const loaded = loadedFonts(context);
    const imported = loaded?.googleWithoutDisplay ?? [];
    const importedIssue = `${counted(imported.length, 'Google Fonts stylesheet')} imported by another stylesheet or a script ${agree(imported.length, 'is', 'are')} missing display=swap: ${imported.slice(0, 3).join(', ')}`;

    // No fonts in the HTML
    if (
      analysis.googleFontsLinks.length === 0 &&
      analysis.fontFacesWithDisplay === 0 &&
      analysis.fontFacesWithoutDisplay === 0 &&
      analysis.preloadedFonts.length === 0 &&
      analysis.totalFontLinks === 0
    ) {
      const embedded = analysis.embeddedFontFaces;
      const none = {
        preloadedFonts: [],
        googleFontsLinks: [],
        fontFacesWithDisplay: 0,
        fontFacesWithoutDisplay: 0,
        ...(embedded > 0 && { embeddedFontFaces: embedded }),
      };
      if (imported.length > 0) {
        return warn('perf-font-loading', `Font loading could be improved: ${importedIssue}`, { ...none, importedWithoutDisplay: imported.slice(0, 5) });
      }
      if (loaded && loaded.files.length > 0) {
        return notMeasured(
          'perf-font-loading',
          `${counted(loaded.files.length, 'font file')} came from an external stylesheet; the render does not record the font-display of those`,
          { ...none, fontFiles: loaded.files.slice(0, 10) },
          'could-not-verify'
        );
      }
      const stylesheets = $('link[rel="stylesheet"][href]').length;
      if (!loaded && stylesheets > 0) {
        return notMeasured(
          'perf-font-loading',
          `${embedded > 0 ? `The HTML declares no font file, only ${counted(embedded, 'font')} embedded in its CSS` : 'The HTML declares no fonts'}; whether its ${counted(stylesheets, 'external stylesheet')} ${agree(stylesheets, 'loads', 'load')} any takes a browser render to see`,
          { ...none, externalStylesheets: stylesheets },
          'needs-render'
        );
      }
      if (embedded > 0) {
        return pass('perf-font-loading', `${every(embedded, 'font')} declared ${agree(embedded, 'is', 'are')} embedded in the CSS, so no text waits for a font file`, none);
      }
      return pass('perf-font-loading', 'No custom fonts detected', none);
    }

    if (imported.length > 0) {
      issues.push(importedIssue);
      severity = 'warn';
    }

    // Check Google Fonts without display=swap
    const googleFontsWithoutSwap = analysis.googleFontsLinks.filter((f) => !f.hasDisplaySwap && !f.iconFont);
    if (googleFontsWithoutSwap.length > 0) {
      issues.push(`${counted(googleFontsWithoutSwap.length, 'Google Fonts URL')} missing display=swap`);
      severity = 'warn';
    }

    // Check @font-face without font-display
    if (analysis.fontFacesWithoutDisplay > 0) {
      const auto = analysis.fontFacesWithAutoDisplay;
      const missing = analysis.fontFacesWithoutDisplay - auto;
      if (missing > 0) issues.push(`${counted(missing, '@font-face rule')} missing font-display`);
      if (auto > 0) issues.push(`${counted(auto, '@font-face rule')} set to font-display: auto, which hides the text until the font is there`);
      severity = 'warn';
    }

    // Check for font preloading
    if (analysis.preloadedFonts.length === 0 && analysis.totalFontLinks > 0) {
      issues.push('No fonts are preloaded');
      if (severity === 'pass') severity = 'warn';
    }

    // Check for too many font files
    const tooMany = analysis.totalFontLinks > THRESHOLDS.maxFontFiles;
    const onlyTooMany = tooMany && issues.length === 0;
    if (tooMany) {
      issues.push(
        analysis.fontFileCount > analysis.totalFontLinks
          ? `${analysis.totalFontLinks} fonts declared, in ${analysis.fontFileCount} files split by unicode-range (consider reducing)`
          : `${analysis.totalFontLinks} font files declared (consider reducing)`
      );
      if (severity === 'pass') severity = 'warn';
    }

    // Critical: no optimization at all
    if (!analysis.hasAnyOptimization && analysis.totalFontLinks > 0) {
      severity = 'fail';
    }

    const details = {
      preloadedFonts: analysis.preloadedFonts,
      googleFontsLinks: analysis.googleFontsLinks.slice(0, 5),
      fontFacesWithDisplay: analysis.fontFacesWithDisplay,
      fontFacesWithoutDisplay: analysis.fontFacesWithoutDisplay,
      ...(analysis.fontFacesWithAutoDisplay > 0 && { fontFacesWithAutoDisplay: analysis.fontFacesWithAutoDisplay }),
      ...(analysis.embeddedFontFaces > 0 && { embeddedFontFaces: analysis.embeddedFontFaces }),
      totalFontLinks: analysis.totalFontLinks,
      fontFileCount: analysis.fontFileCount,
      ...(tooMany && loaded && { downloadedFontFiles: loaded.files.length }),
      ...(onlyTooMany && {
        recommendation: `font-display and preload are in place; only the number of fonts is left. Remove the @font-face rules of families, weights and styles the site does not use. A browser downloads only the fonts a page uses${loaded ? ` (${loaded.files.length} on this one)` : ''}, so an unused rule costs the size of its CSS.`,
      }),
    };

    if (severity === 'fail') {
      return fail('perf-font-loading', `Font loading not optimized: ${issues.join('; ')}`, details);
    }

    if (severity === 'warn') {
      return warn('perf-font-loading', `Font loading could be improved: ${issues.join('; ')}`, details);
    }

    const optimizations: string[] = [];
    if (analysis.preloadedFonts.length > 0) optimizations.push(`${analysis.preloadedFonts.length} preloaded`);
    if (analysis.fontFacesWithDisplay > 0) optimizations.push(`font-display set`);
    if (analysis.googleFontsLinks.some((f) => f.hasDisplaySwap)) optimizations.push('display set on Google Fonts');
    if (optimizations.length === 0) optimizations.push('only icon fonts, which need no display value');

    // Without a render, fonts a stylesheet of the site declares are unknown: say so
    const unread = loaded ? 0 : new Set(
      $('link[rel="stylesheet"][href]').map((_, el) => $(el).attr('href')).get()
        .filter((href) => !analysis.googleFontsLinks.some((link) => link.href === href))
    ).size;
    if (unread > 0) {
      return pass(
        'perf-font-loading',
        `The fonts declared in the HTML load well (${optimizations.join(', ')}); ${counted(unread, 'other external stylesheet')} ${agree(unread, 'was', 'were')} not read for fonts`,
        { ...details, stylesheetsNotRead: unread }
      );
    }

    return pass(
      'perf-font-loading',
      `Font loading is optimized (${optimizations.join(', ')})`,
      details
    );
  },
});
