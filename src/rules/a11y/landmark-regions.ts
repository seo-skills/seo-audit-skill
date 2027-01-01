import type { AuditContext } from '../../types.js';
import { inTemplate } from '../../crawler/image-source.js';
import { withStreamedParts } from '../../pages/streamed.js';
import { isInvisible, isOffPage } from './visible-text.js';
import { finalUrlOf } from '../../crawler/url-filter.js';
import { isAccountFormUrl, isSignInUrl } from '../visitor-url.js';
import { countedUnder, defineRule, pass, warn, notMeasured } from '../define-rule.js';
import { isPagePart, PAGE_PART } from '../../pages/page-part.js';

interface LandmarkInfo {
  /** Landmark type */
  type: string;
  /** Count of this landmark type */
  count: number;
  /** Whether it has an accessible name */
  hasLabel?: boolean;
}

/** Where a <header> or <footer> stops being the page's (HTML Accessibility API Mappings) */
const SECTIONING =
  'main, article, aside, nav, section, [role="main"], [role="article"], [role="complementary"], [role="navigation"], [role="region"]';

const PAGE_REGIONS = [
  { type: 'banner', tag: 'header', role: 'banner', name: 'banner/header' },
  { type: 'contentinfo', tag: 'footer', role: 'contentinfo', name: 'contentinfo/footer' },
] as const;

/** `<main>`, or `<div role="main">` */
function describe(element: ReturnType<AuditContext['$']>): string {
  const role = element.attr('role');
  return `<${element.prop('tagName')?.toLowerCase()}${role ? ` role="${role}"` : ''}>`;
}

/** The navigation before the content, which is the site's top bar where no `<header>` is around it */
function topBar($: AuditContext['$']): string {
  const nav = $('nav, [role="navigation"]').first();
  if (nav.length === 0 || nav.closest('main, [role="main"], footer').length > 0) return '';
  const name = nav.attr('id') ? `id="${nav.attr('id')}"` : nav.attr('class')?.trim() ? `class="${nav.attr('class')!.trim().split(/\s+/)[0]}"` : '';
  return name ? `<${nav.prop('tagName')?.toLowerCase()} ${name}>` : '';
}

/**
 * Rule: Landmark Regions
 *
 * Checks for proper landmark regions that help screen reader users navigate.
 *
 * Essential landmarks:
 * - <main> or role="main" - Primary content
 * - <nav> or role="navigation" - Navigation
 * - <header> or role="banner" - Page header (outside main, article, aside, nav and section)
 * - <footer> or role="contentinfo" - Page footer (outside main, article, aside, nav and section)
 *
 * Additional landmarks:
 * - <aside> or role="complementary" - Related content
 * - <form> or role="form" - Forms (with accessible name)
 * - <section> or role="region" - Sections (with accessible name)
 */
export const landmarkRegionsRule = defineRule({
  id: 'a11y-landmark-regions',
  name: 'Landmark Regions',
  description: 'Checks for proper landmark regions (main, nav, header, footer)',
  category: 'a11y',
  weight: 6,
  run: (context: AuditContext) => {
    if (isPagePart(context)) return notMeasured('a11y-landmark-regions', PAGE_PART, undefined, 'not-applicable');
    const $ = withStreamedParts(context.$);

    const landmarks: Record<string, LandmarkInfo> = {};
    const missing: string[] = [];
    // A sign-in, registration or lost-password page is often its form alone, without the site's menu, header and footer
    const url = finalUrlOf(context);
    const formAlone = isSignInUrl(url) || (isAccountFormUrl(url) && $('form').length > 0);
    const warnings: string[] = [];
    let unlabelledNavs = 0;

    // Check for main landmark
    const mainElements = $('main, [role="main"]').filter((_, el) => !inTemplate(el));
    if (mainElements.length === 0) {
      missing.push('main');
    } else {
      landmarks.main = { type: 'main', count: mainElements.length };
      if (mainElements.length > 1) {
        warnings.push('Multiple <main> landmarks found (should be only one)');
      }
    }

    // Check for navigation landmark
    const navElements = $('nav, [role="navigation"]');
    if (navElements.length === 0) {
      if (!formAlone) missing.push('navigation');
    } else {
      landmarks.navigation = { type: 'navigation', count: navElements.length };
      // Multiple navs are okay, but should have labels
      // Only the ones a screen reader lists: not hidden ones, and not `<nav role="dialog">`
      const listed = navElements.filter(
        (_, el) => ['', 'navigation'].includes(($(el).attr('role') ?? '').trim().toLowerCase()) && $(el).closest('[aria-hidden="true"]').length === 0 && !isOffPage($, el) && !isInvisible($, el)
      );
      if (listed.length > 1) {
        let labelled = 0;
        listed.each((_, el) => {
          const $el = $(el);
          if (
            $el.attr('aria-label') ||
            $el.attr('aria-labelledby') ||
            $el.attr('title')
          ) {
            labelled++;
          }
        });
        unlabelledNavs = listed.length - labelled;
        if (unlabelledNavs > 0) {
          warnings.push(
            `${listed.length} nav landmarks found; ${unlabelledNavs} lack labels`
          );
        }
      }
    }

    // A <header> or <footer> inside one of these belongs to that part, not to the page
    const misplaced: string[] = [];
    /** Which of the two are the page's own put in the wrong place, and whether a <header> found is the content's */
    const toMove: string[] = [];
    let contentHeader = false;
    for (const { type, tag, role, name } of PAGE_REGIONS) {
      const own = $(`${tag}:not([role]), [role="${role}"]`).filter((_, el) => $(el).attr('role') !== undefined || $(el).parents(SECTIONING).length === 0);
      if (own.length > 0) {
        landmarks[type] = { type, count: own.length };
        continue;
      }
      const inside = $(`${tag}:not([role])`).first().closest(SECTIONING);
      if (formAlone && inside.length === 0) continue;
      missing.push(name);
      if (inside.length === 0) continue;
      misplaced.push(`the <${tag}> is inside ${describe(inside)}, so it is not the page's own`);
      // The heading of the text is where it belongs: it is the site's bar that lacks an element
      const first = $(`${tag}:not([role])`).first();
      const headsSection = inside.is('section') && first.find('h2, h3').length > 0 && topBar($) !== '';
      const isContent = inside.is('article') || first.find('h1').length > 0 || headsSection;
      if (!isContent) toMove.push(tag);
      else if (tag === 'header') contentHeader = true;
    }

    // Check for complementary (aside) - optional
    const asideElements = $('aside, [role="complementary"]');
    if (asideElements.length > 0) {
      landmarks.complementary = { type: 'complementary', count: asideElements.length };
    }

    // Check for search landmark - optional but recommended
    const searchElements = $('[role="search"]');
    if (searchElements.length > 0) {
      landmarks.search = { type: 'search', count: searchElements.length };
    }

    // Determine result
    if (missing.length === 0 && warnings.length === 0) {
      return pass('a11y-landmark-regions', formAlone && !(landmarks.navigation && landmarks.banner && landmarks.contentinfo) ? 'The sign-in or account form page has <main>; a menu, a header and a footer are not asked of it' : 'All essential landmark regions present', {
        landmarks,
        recommendation: 'Consider adding role="search" to search forms',
      });
    }

    // The number of <main> elements is a11y-main-landmark's; it alone costs nothing here
    const mainOnly = [...missing, ...warnings].every((problem) => /^(?:main$|Multiple <main>)/.test(problem));
    if (mainOnly) {
      return countedUnder(
        'a11y-landmark-regions',
        'a11y-main-landmark',
        missing.length > 0 ? 'Missing essential landmark: <main>' : 'More than one <main> landmark',
        { missing, landmarks, warnings }
      );
    }

    if (missing.includes('main')) {
      // Missing main is more serious; alone it is counted above, so another is missing too, or the menus have no labels
      const others = missing.filter((name) => name !== 'main');
      return warn(
        'a11y-landmark-regions',
        `Missing essential landmark: <main>${others.length > 0 ? `. Also missing: ${others.join(', ')}` : ''}`,
        {
          missing,
          landmarks,
          warnings,
          recommendation: `Add <main> landmark to wrap primary content${others.length > 0 ? `; the page also lacks ${others.join(', ')}` : ', and give each <nav> its own aria-label'}`,
        }
      );
    }

    // Other missing landmarks are informational; with none missing, the
    // warn comes from the landmark warnings, which the message must name.
    const problems = [
      ...(missing.length > 0 ? [`missing: ${missing.join(', ')}`] : []),
      ...misplaced,
      ...warnings,
    ];
    return warn(
      'a11y-landmark-regions',
      `Landmark issues: ${problems.join('; ')}`,
      {
        missing,
        landmarks,
        warnings,
        ...(contentHeader && topBar($) && { topBar: topBar($) }),
        recommendation: [
          ...(missing.length > toMove.length + Number(contentHeader) ? ['Add landmark regions for better screen reader navigation'] : []),
          ...(toMove.length > 0 ? [`Move the page's ${toMove.join(' and ')} out of the element ${toMove.length > 1 ? 'they are' : 'it is'} in, beside <main>`] : []),
          ...(contentHeader ? ["Leave the content's own <header> where it is, and put the site's top bar in a <header> beside <main>"] : []),
          ...(unlabelledNavs > 0 ? ['Give each <nav> its own aria-label, so a screen reader can tell them apart'] : []),
          ...(mainElements.length > 1 ? ['Keep one <main> element'] : []),
        ].join('. '),
      }
    );
  },
});
