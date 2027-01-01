import { advisedAddress } from '../../shared/advised-address.js';
import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn } from '../define-rule.js';
import { pageStatus } from '../../site/groups.js';
import { knownRedirect } from '../known-redirect.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';
import { counted } from '../count.js';
import { comparableUrl } from '../crawl/comparable-url.js';
import { judgeRobotsTargets, TARGET_AGENT } from '../../crawler/robots.js';
import { isXDefault, nameable } from './language-tag.js';

type Redirecting = { hreflang: string; href: string; statusCode?: number; finalUrl?: string; leadsTo?: string; blocked?: true };

/** What to do about each kind of redirect: the address a redirect ends at is not always the one to write */
function advice(httpCount: number, redirecting: Redirecting[]): string {
  const elsewhere = redirecting.filter(({ leadsTo }) => leadsTo !== undefined);
  const blocked = redirecting.filter((entry) => entry.leadsTo === undefined && entry.blocked);
  const parts: string[] = [];
  if (elsewhere.length > 0) {
    const [{ hreflang, leadsTo }] = elsewhere as [Redirecting];
    parts.push(
      `Do not write the final address where a version leads to another one (${nameable(hreflang, 'one')} leads to the ${nameable(leadsTo, 'other')} version): the set would lose a language. If the site sends visitors on by their country or language, let each version answer at its own address; if a version is gone, remove its annotation.`
    );
  }
  if (blocked.length > 0) {
    parts.push(`${advisedAddress(blocked[0].finalUrl)} is disallowed by robots.txt, so do not write it in the set either: let the address in the set answer without a redirect.`);
  }
  if (httpCount > 0 || redirecting.length > elsewhere.length + blocked.length) {
    parts.push(`Update ${parts.length > 0 ? 'the other' : 'hreflang'} URLs to point at the final HTTPS destination to avoid redirect chains`);
  }
  return parts.join(' ');
}

export const hreflangToRedirectRule = defineRule({
  id: 'i18n-hreflang-to-redirect',
  name: 'Hreflang to Redirect',
  description: 'Checks if hreflang URLs may trigger redirects (HTTP on an HTTPS site, or a redirect this run saw)',
  category: 'i18n',
  weight: 8,
  run: async (context: AuditContext) => {
    const { $ } = context;
    // The protocol the page was served over, after redirects
    const url = finalUrlOf(context);

    const hreflangElements = $('link[rel="alternate"][hreflang]');
    if (hreflangElements.length === 0) {
      return pass('i18n-hreflang-to-redirect', 'No hreflang tags found', {
        count: 0,
      });
    }

    let currentUrl: URL;
    try {
      currentUrl = new URL(url);
    } catch {
      return pass('i18n-hreflang-to-redirect', 'Cannot parse current URL for comparison', {
        url,
      });
    }

    const isCurrentHttps = currentUrl.protocol === 'https:';

    const httpUrls: Array<{ hreflang: string; href: string }> = [];
    const annotations: Array<{ hreflang: string; href: string }> = [];

    hreflangElements.each((_, el) => {
      const $el = $(el);
      const hreflang = $el.attr('hreflang') || '';
      const href = ($el.attr('href') || '').trim();

      if (!href) return;

      annotations.push({ hreflang, href });

      if (isCurrentHttps && href.startsWith('http://')) {
        httpUrls.push({ hreflang, href });
      }
    });

    const pages = context.site?.pages;
    const redirectingUrls: Redirecting[] = [];
    const codesByAddress = new Map<string, string[]>();
    let targetsAnswered = 0;

    for (const { hreflang, href } of annotations) {
      if (isXDefault(hreflang) || !URL.canParse(href, baseUrlOf(context))) continue;
      const address = comparableUrl(new URL(href, baseUrlOf(context)).href);
      codesByAddress.set(address, [...(codesByAddress.get(address) ?? []), hreflang.toLowerCase()]);
    }

    for (const { hreflang, href } of annotations) {
      let absolute: string;
      try {
        absolute = new URL(href, baseUrlOf(context)).href;
      } catch {
        continue;
      }
      // A target is rarely a page of the crawl under this exact URL; what the
      // crawl's fetches and link checks saw it answer counts as well
      const redirect = await knownRedirect(context, absolute);
      const info = pages?.get(context.site!.normalize(absolute));
      const status = info ? pageStatus(info) : null;
      if (redirect !== undefined || status !== null) targetsAnswered++;
      if (redirect) {
        // x-default may well lead to a version: it stands for a page that picks one
        const versions = isXDefault(hreflang) ? [] : (codesByAddress.get(comparableUrl(redirect.finalUrl)) ?? []);
        const leadsTo = versions.includes(hreflang.toLowerCase()) ? undefined : versions[0];
        const robots = judgeRobotsTargets(context, [redirect.finalUrl], TARGET_AGENT);
        redirectingUrls.push({
          hreflang,
          href: absolute,
          ...(redirect.status !== undefined && { statusCode: redirect.status }),
          finalUrl: redirect.finalUrl,
          ...(leadsTo !== undefined && { leadsTo }),
          ...(robots.kind === 'judged' && robots.blocked.length > 0 && { blocked: true as const }),
        });
      } else if (status !== null && status >= 300 && status < 400) {
        redirectingUrls.push({ hreflang, href: absolute, statusCode: status });
      }
    }

    if (httpUrls.length === 0 && redirectingUrls.length === 0) {
      if (!isCurrentHttps) {
        return pass(
          'i18n-hreflang-to-redirect',
          pages
            ? 'No hreflang target redirected during the crawl'
            : 'Current page is HTTP; protocol mismatch check not applicable',
          {
            currentProtocol: 'http:',
            count: hreflangElements.length,
            targetsAnswered,
          }
        );
      }

      return pass(
        'i18n-hreflang-to-redirect',
        targetsAnswered > 0
          ? `All hreflang URLs use HTTPS, and none of the ${targetsAnswered} this run has an answer from redirects`
          : 'All hreflang URLs use the same protocol as the current page',
        {
          count: hreflangElements.length,
          targetsAnswered,
          currentProtocol: 'https:',
        }
      );
    }

    const issues: string[] = [];
    if (httpUrls.length > 0) {
      issues.push(`${httpUrls.length} of ${counted(hreflangElements.length, 'hreflang URL')} ${httpUrls.length === 1 ? 'uses' : 'use'} HTTP on an HTTPS site`);
    }
    if (redirectingUrls.length > 0) {
      issues.push(`${redirectingUrls.length} of the ${counted(targetsAnswered, 'hreflang URL')} this run has an answer from ${redirectingUrls.length === 1 ? 'redirects' : 'redirect'}`);
    }

    return warn(
      'i18n-hreflang-to-redirect',
      issues.join(', and '),
      {
        totalHreflang: hreflangElements.length,
        httpCount: httpUrls.length,
        httpUrls: httpUrls.slice(0, 10),
        targetsAnswered,
        redirectCount: redirectingUrls.length,
        redirectingUrls: redirectingUrls.slice(0, 10),
        recommendation: advice(httpUrls.length, redirectingUrls),
      }
    );
  },
});
