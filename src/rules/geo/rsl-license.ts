import type { AuditContext } from '../../types.js';
import { defineRule, notMeasured, pass, warn } from '../define-rule.js';
import { brokeDown, looksLikeHtml, probeOnce } from './probe.js';
import { noRulesWords, robotsTxtUrlOf } from '../../crawler/robots.js';

function licenseUrls(robots: string, pageUrl: string): string[] {
  const urls: string[] = [];
  for (const raw of robots.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim();
    const match = /^license:\s*(\S+)/i.exec(line);
    if (!match) continue;
    try {
      urls.push(new URL(match[1], pageUrl).href);
    } catch {
      urls.push(match[1]);
    }
  }
  return urls;
}

function looksLikeLicense(body: string): boolean {
  return /rsl|license|permits|prohibitions|usage/i.test(body);
}

/**
 * Rule: robots.txt License target
 *
 * Absence of a License line, or of robots.txt, is fine. A line whose target does not resolve,
 * or resolves to HTML, is a broken declaration; one whose server broke down or gave no answer is not judged.
 */
export const rslLicenseRule = defineRule({
  id: 'geo-rsl-license',
  name: 'Robots License Target',
  description: 'Checks that a robots.txt License URL resolves to a license document',
  category: 'geo',
  weight: 4,
  run: async (context: AuditContext) => {
    const absent = context.robotsTxtStatus === 'absent';
    const content = absent ? '' : context.robotsTxtContent;
    if (content === undefined) {
      return notMeasured(
        'geo-rsl-license',
        'robots.txt could not be read, so a License directive cannot be checked',
        undefined,
        'could-not-verify'
      );
    }

    const urls = licenseUrls(content, robotsTxtUrlOf(context));
    if (urls.length === 0) {
      return pass('geo-rsl-license', absent ? `${noRulesWords(context.robotsTxt?.status)}, so no License directive` : 'robots.txt has no License directive', { urls: [] });
    }

    const broken: string[] = [];
    const open: string[] = [];
    for (const url of urls) {
      const result = await probeOnce(context, url, {});
      if (result && brokeDown(result.status)) open.push(`${url} (HTTP ${result.status})`);
      else if (!result && URL.canParse(url) && /^https?:/i.test(url)) open.push(`${url} (no answer)`);
      else if (!result || result.status !== 200 || looksLikeHtml(result) || !looksLikeLicense(result.body)) {
        broken.push(url);
      }
    }

    if (broken.length === 0 && open.length > 0) {
      return notMeasured('geo-rsl-license', `Whether the License target resolves is not known: ${open.join(', ')}`, { urls }, 'could-not-verify');
    }
    if (broken.length === 0) {
      return pass('geo-rsl-license', 'License target resolves', { urls });
    }

    return warn('geo-rsl-license', `License target did not resolve as a license document: ${broken.join(', ')}`, {
      urls,
      broken,
      recommendation: 'Point License: at a document that returns 200 and describes the license, not an HTML page.',
    });
  },
});
