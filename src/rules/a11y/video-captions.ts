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
 * - <audio controls>, a recording a visitor plays: text is its alternative, not
 *   captions, and a recording of the page's own text needs none (WCAG 1.2.1),
 *   which the HTML does not say. So it warns and never fails. An <audio> without
 *   controls shows no player: a page uses one for a sound of its interface.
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
    let audioWithoutControls = 0;
    const audioIssues: VideoIssue[] = [];
    let audioWithTranscript = 0;

    // Check HTML5 video elements
    $('video').each((index, el) => {
      const $video = $(el);
      const videoId = $video.attr('id') || `video-${index + 1}`;
      const src = $video.attr('src') || $video.find('source').first().attr('src') || 'unknown';

      // A muted clip that plays by itself has no sound to caption, and a
      // visitor without controls cannot turn any on (WCAG 2.2 SC 1.2.2 asks
      // for captions on the audio of a video). Muted, looping and playing by
      // itself, it is an animation whether or not it can be paused
      const has = (name: string) => $video.attr(name) !== undefined;
      if (has('muted') && (!has('controls') || (has('autoplay') && has('loop')))) {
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
    $('iframe').each((_, el) => {
      const $iframe = $(el);
      const src = $iframe.attr('src') || '';

      // Check if this is a video embed
      const isYouTube = /youtube(?:-nocookie)?\.com|youtu\.be/i.test(src);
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
      if ($audio.attr('controls') === undefined) {
        audioWithoutControls++;
        return;
      }
      const audioId = $audio.attr('id') || `audio-${index + 1}`;

      // Check for nearby transcript
      const $parent = $audio.parent();
      const hasTranscript =
        $parent.find('a[href*="transcript"]').length > 0 ||
        $parent.text().toLowerCase().includes('transcript');

      if (hasTranscript) audioWithTranscript++;
      else audioIssues.push({ video: `Audio: ${audioId}`, issue: 'Audio player without a transcript link' });
    });

    const totalMedia = issues.length + validVideos.length + audioIssues.length + audioWithTranscript;
    const validMedia = validVideos.length + audioWithTranscript;

    if (totalMedia === 0 && embeds > 0) {
      return notMeasured(
        'a11y-video-captions',
        `${counted(embeds, 'embedded player')}: whether ${agree(embeds, 'the video has', 'the videos have')} captions is set on the video platform`,
        { embeds, silentVideos },
        'could-not-verify'
      );
    }

    if (totalMedia === 0) {
      const message =
        silentVideos > 0
          ? `${counted(silentVideos, 'muted video')} ${agree(silentVideos, 'has', 'have')} no sound to caption`
          : audioWithoutControls > 0
            ? 'No video or audio player found on page'
            : 'No video or audio elements found on page';
      return pass('a11y-video-captions', message, {
        silentVideos,
        ...(audioWithoutControls > 0 && { audioWithoutControls }),
        note: 'If adding video content, include captions or transcripts',
      });
    }

    if (issues.length === 0 && audioIssues.length === 0) {
      return pass('a11y-video-captions', 'All video/audio elements have captions or transcripts', {
        mediaWithCaptions: validMedia,
      });
    }

    const askTranscript = `${counted(audioIssues.length, 'audio player')} without a transcript, needed unless ${agree(audioIssues.length, 'it repeats', 'they repeat')} the page's text`;
    const details = { issues: [...issues, ...audioIssues].slice(0, 10), totalMedia, validMedia };
    if (issues.length === 0) return warn('a11y-video-captions', askTranscript, details);

    // Fail if majority of videos lack captions
    const missing = issues.length > validVideos.length;
    const message = `${counted(issues.length, 'video element')} ${missing ? 'missing' : 'may need'} captions${audioIssues.length > 0 ? `; ${askTranscript}` : ''}`;
    return missing ? fail('a11y-video-captions', message, details) : warn('a11y-video-captions', message, details);
  },
});
