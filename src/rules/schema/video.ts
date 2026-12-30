import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail } from '../define-rule.js';
import { findItemsByType, getMissingFields, hasField } from './utils.js';
import { counted } from '../count.js';
import { baseUrlOf, finalUrlOf } from '../../crawler/url-filter.js';

/** The address of an http(s) URL without its fragment, or null */
function address(value: unknown, base: string): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim(), base);
    url.hash = '';
    return url.href;
  } catch {
    return null;
  }
}

/** Whether an address is a YouTube page to watch a video on, not the player that embeds it */
function isWatchPage(value: unknown): boolean {
  if (typeof value !== 'string' || !URL.canParse(value.trim())) return false;
  const { hostname, pathname } = new URL(value.trim());
  const host = hostname.replace(/^(www|m)\./, '');
  return (host === 'youtu.be' && pathname !== '/') || (host === 'youtube.com' && pathname === '/watch');
}

const REQUIRED = ['name', 'thumbnailUrl', 'uploadDate'];
/** A view count is optional: few sites can publish one, and nothing depends on it */
const RECOMMENDED = ['description', 'duration'];

/**
 * Rule: Video Schema
 *
 * Validates VideoObject schema for video rich results in search.
 */
export const structuredDataVideoRule = defineRule({
  id: 'schema-video',
  name: 'Video Schema',
  description: 'Validates VideoObject schema for video rich results',
  category: 'schema',
  weight: 10,
  run: (context: AuditContext) => {
    const videos = findItemsByType(context, 'VideoObject');

    if (videos.length === 0) {
      return pass('schema-video', 'No VideoObject schema found (not required)', {
        found: false,
      });
    }

    const issues: string[] = [];
    const warnings: string[] = [];

    for (const video of videos) {
      const missing = getMissingFields(video, REQUIRED);
      if (missing.length > 0) {
        issues.push(`VideoObject missing: ${missing.join(', ')}`);
      }

      // Validate thumbnailUrl is absolute
      if (hasField(video, 'thumbnailUrl')) {
        const thumb = video.data.thumbnailUrl;
        if (typeof thumb === 'string' && !thumb.startsWith('http')) {
          warnings.push('thumbnailUrl should be absolute URL');
        }
      }

      // Check duration format (ISO 8601)
      if (hasField(video, 'duration')) {
        const dur = video.data.duration;
        if (typeof dur === 'string' && !/^P\d*[\dT]/i.test(dur)) {
          warnings.push('duration should be ISO 8601 format (e.g., PT1M30S)');
        }
      }

      // Check uploadDate format
      if (hasField(video, 'uploadDate')) {
        const date = video.data.uploadDate;
        if (typeof date === 'string' && !/^\d{4}-\d{2}-\d{2}/.test(date)) {
          warnings.push('uploadDate should be ISO 8601 date format');
        }
      }

      // Google: contentUrl is the video file's own address, "Don't link to the
      // page where the video lives"
      if (address(video.data.contentUrl, baseUrlOf(context)) === address(finalUrlOf(context), finalUrlOf(context))) {
        warnings.push('contentUrl is the address of this page, not of the video file');
      }

      // The same page of Google's, on embedUrl: the address of a player for the video
      if (isWatchPage(video.data.embedUrl)) {
        warnings.push('embedUrl is the page to watch the video on, not its player (https://www.youtube.com/embed/VIDEO_ID)');
      }

      const missingRecommended = getMissingFields(video, RECOMMENDED);
      // Google (Video structured data): "If contentUrl isn't available, provide
      // embedUrl as an alternative"
      if (!hasField(video, 'contentUrl') && !hasField(video, 'embedUrl')) missingRecommended.push('contentUrl or embedUrl');
      if (missingRecommended.length > 0) {
        warnings.push(`consider adding ${missingRecommended.join(', ')}`);
      }
    }

    if (issues.length > 0) {
      return fail('schema-video', issues.join('; '), {
        videoCount: videos.length,
        issues,
        warnings,
      });
    }

    if (warnings.length > 0) {
      return warn('schema-video', `VideoObject: ${[...new Set(warnings)].join('; ')}`, {
        videoCount: videos.length,
        warnings,
      });
    }

    return pass('schema-video', `${counted(videos.length, 'VideoObject schema')} properly configured`, {
      videoCount: videos.length,
    });
  },
});
