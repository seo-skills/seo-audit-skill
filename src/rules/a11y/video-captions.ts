import type { AuditContext } from '../../types.js';
import { defineRule, pass, warn, fail, notMeasured } from '../define-rule.js';
import { agree, counted } from '../count.js';

interface VideoIssue {
  /** Video identifier */
  video: string;
  /** Issue description */
  issue: string;
  /** Video source if available */
  src?: string;
}

/**
 * Rule: Video Captions
 *
 * Checks that each video offers a caption track or a transcript for deaf/hard of hearing users.
 *
 * Valid caption sources:
 * - <track kind="captions"> element
 * - <track kind="subtitles"> element
 * - Embedded captions in video file
 * - Link to transcript near video
 *
 * This rule checks:
 * - Native HTML5 <video> elements
 * - YouTube/Vimeo embeds (iframe)
 * - Other video embeds
 */
export const videoCaptionsRule = defineRule({
  id: 'a11y-video-captions',
  name: 'Video Captions',
  description: 'Checks that each video offers a caption track or a transcript',
  category: 'a11y',
  weight: 8,
  run: (context: AuditContext) => {
    const { $ } = context;

    const issues: VideoIssue[] = [];
    const validVideos: string[] = [];
    let silentVideos = 0;
    let embeds = 0;

    // Check HTML5 video elements
    $('video').each((index, el) => {
      const $video = $(el);
      const videoId = $video.attr('id') || `video-${index + 1}`;
      const src = $video.attr('src') || $video.find('source').first().attr('src') || 'unknown';

      // A muted clip that plays by itself has no sound to caption, and a
      // visitor without controls cannot turn any on (WCAG 2.2 SC 1.2.2 asks
      // for captions on the audio of a video)
      if ($video.attr('muted') !== undefined && $video.attr('controls') === undefined) {
        silentVideos++;
        return;
      }

      // Check for track elements
      const $tracks = $video.find('track');
      const hasCaptions = $tracks.filter(
        (_, track) =>
          $(track).attr('kind') === 'captions' || $(track).attr('kind') === 'subtitles'
      ).length > 0;

      if (hasCaptions) {
        validVideos.push(videoId);
        return;
      }

      // Check for track with default (might be captions)
      const hasDefaultTrack = $tracks.length > 0;
      if (hasDefaultTrack) {
        validVideos.push(videoId);
        return;
      }

      // Check for nearby transcript link
      const $parent = $video.parent();
      const nearbyTranscript =
        $parent.find('a[href*="transcript"]').length > 0 ||
        $parent.text().toLowerCase().includes('transcript');

      if (nearbyTranscript) {
        validVideos.push(videoId);
        return;
      }

      issues.push({
        video: videoId,
        issue: 'No captions track or transcript found',
        src: src.slice(0, 50),
      });
    });

    // Check iframe video embeds (YouTube, Vimeo, etc.)
    $('iframe').each((index, el) => {
      const $iframe = $(el);
      const src = $iframe.attr('src') || '';

      // Check if this is a video embed
      const isYouTube = /youtube\.com|youtu\.be/i.test(src);
      const isVimeo = /vimeo\.com/i.test(src);
      const isVideo = isYouTube || isVimeo || /video|player/i.test(src);

      if (!isVideo) {
        return;
      }

      // Whether an embed has captions is set on the video platform; YouTube
      // also makes its own. The page's HTML cannot tell.
      embeds++;
    });

    // Check for audio elements (transcripts needed)
    $('audio').each((index, el) => {
      const $audio = $(el);
      const audioId = $audio.attr('id') || `audio-${index + 1}`;

      // Check for nearby transcript
      const $parent = $audio.parent();
      const hasTranscript =
        $parent.find('a[href*="transcript"]').length > 0 ||
        $parent.text().toLowerCase().includes('transcript');

      if (!hasTranscript) {
        issues.push({
          video: `Audio: ${audioId}`,
          issue: 'Audio element without transcript link',
        });
      }
    });

    const totalMedia = issues.length + validVideos.length;

    if (totalMedia === 0 && embeds > 0) {
      return notMeasured(
        'a11y-video-captions',
        `${counted(embeds, 'embedded player')}: whether ${agree(embeds, 'the video has', 'the videos have')} captions is set on the video platform`,
        { embeds, silentVideos },
        'could-not-verify'
      );
    }

    if (totalMedia === 0) {
      return pass('a11y-video-captions', silentVideos > 0 ? `${counted(silentVideos, 'muted video')} ${agree(silentVideos, 'has', 'have')} no sound to caption` : 'No video or audio elements found on page', {
        silentVideos,
        note: 'If adding video content, include captions or transcripts',
      });
    }

    if (issues.length === 0) {
      return pass('a11y-video-captions', 'All video/audio elements have captions or transcripts', {
        mediaWithCaptions: validVideos.length,
      });
    }

    // Fail if majority of videos lack captions
    if (issues.length > validVideos.length) {
      return fail(
        'a11y-video-captions',
        `${counted(issues.length, 'video/audio element')} missing captions`,
        {
          issues: issues.slice(0, 10),
          totalMedia,
          validMedia: validVideos.length,
        }
      );
    }

    return warn(
      'a11y-video-captions',
      `${counted(issues.length, 'video/audio element')} may need captions`,
      {
        issues,
        totalMedia,
        validMedia: validVideos.length,
      }
    );
  },
});
