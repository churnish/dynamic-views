import { vi } from 'vitest';
import {
  getYouTubeVideoId,
  isYouTubePageUrl,
  getVideoIdFromThumbnailUrl,
  getYouTubeTargetWidth,
  resolveYouTubeThumbnail,
  clearYouTubeThumbnailCache,
  youtubeRungKey,
  isThumbnailKnownDead,
  isThumbnailStandIn,
  isYouTubeThumbnailUrl,
  isYouTubeVideoId,
  nextThumbnailUrl,
  nextUnknownThumbnailUrl,
  recordMissingRung,
  startThumbnailUrl,
} from '../../src/core/youtube-preview';
import { youtubeThumbnailUrl } from '../helpers/thumbnail-urls';

/** The result a probe that settled on a rung resolves to */
const found = (id: string, rung: string) => ({
  kind: 'found',
  url: youtubeThumbnailUrl(id, rung),
});

describe('youtube-preview', () => {
  // Resolved thumbnails and rungs recorded missing persist for the life of the
  // module, so fixtures reusing a video ID would otherwise inherit the previous
  // test's answer
  beforeEach(() => {
    clearYouTubeThumbnailCache();
  });

  describe('getYouTubeVideoId', () => {
    it('should extract video ID from standard watch URL', () => {
      expect(getYouTubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ')).toBe(
        'dQw4w9WgXcQ'
      );
      expect(
        getYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract video ID from short URL', () => {
      expect(getYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe(
        'dQw4w9WgXcQ'
      );
    });

    it('should extract video ID from mobile URL', () => {
      expect(
        getYouTubeVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract video ID from embed URL', () => {
      expect(getYouTubeVideoId('https://youtube.com/embed/dQw4w9WgXcQ')).toBe(
        'dQw4w9WgXcQ'
      );
    });

    it('should extract video ID from shorts URL', () => {
      expect(getYouTubeVideoId('https://youtube.com/shorts/dQw4w9WgXcQ')).toBe(
        'dQw4w9WgXcQ'
      );
    });

    it('should extract video ID from any YouTube subdomain', () => {
      expect(
        getYouTubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBe('dQw4w9WgXcQ');
      expect(
        getYouTubeVideoId('https://gaming.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBe('dQw4w9WgXcQ');
    });

    it('should ignore a trailing dot in a fully-qualified host', () => {
      expect(
        getYouTubeVideoId('https://www.youtube.com./watch?v=dQw4w9WgXcQ')
      ).toBe('dQw4w9WgXcQ');
    });

    it('should extract video ID from a live URL', () => {
      expect(getYouTubeVideoId('https://youtube.com/live/dQw4w9WgXcQ')).toBe(
        'dQw4w9WgXcQ'
      );
    });

    it('should ignore trailing slashes on a short URL', () => {
      // A slash left in the ID produces a thumbnail URL that 404s
      expect(getYouTubeVideoId('https://youtu.be/dQw4w9WgXcQ/')).toBe(
        'dQw4w9WgXcQ'
      );
    });

    it('should not treat a lookalike host as YouTube', () => {
      expect(
        getYouTubeVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')
      ).toBeNull();
      expect(
        getYouTubeVideoId('https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ')
      ).toBeNull();
    });

    it('should return null for non-YouTube URLs', () => {
      expect(getYouTubeVideoId('https://example.com/video')).toBeNull();
      expect(getYouTubeVideoId('https://vimeo.com/123456')).toBeNull();
    });

    it('should return null for invalid URLs', () => {
      expect(getYouTubeVideoId('not-a-url')).toBeNull();
    });

    it('should return null for empty URL', () => {
      expect(getYouTubeVideoId('')).toBeNull();
    });

    it('should return null for YouTube URL without video ID', () => {
      expect(getYouTubeVideoId('https://youtube.com/')).toBeNull();
      expect(getYouTubeVideoId('https://youtube.com/watch')).toBeNull();
    });

    it('should return null for a watch URL whose v is empty', () => {
      expect(getYouTubeVideoId('https://youtube.com/watch?v=')).toBeNull();
      expect(
        getYouTubeVideoId('https://www.youtube.com/watch?v=&t=120')
      ).toBeNull();
    });

    it('should read the path ID when v is present but empty', () => {
      expect(
        getYouTubeVideoId('https://youtube.com/embed/dQw4w9WgXcQ?v=')
      ).toBe('dQw4w9WgXcQ');
    });

    it('should handle URL with timestamp parameter', () => {
      expect(
        getYouTubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ&t=120')
      ).toBe('dQw4w9WgXcQ');
    });
  });

  // A page naming no video is still not an image, so image paths recognize it by host alone
  describe('isYouTubePageUrl', () => {
    it('should recognize a page that names no video', () => {
      expect(isYouTubePageUrl('https://www.youtube.com/watch?v=')).toBe(true);
      expect(isYouTubePageUrl('https://youtu.be/')).toBe(true);
      expect(isYouTubePageUrl('https://youtube.com/@channel')).toBe(true);
    });

    it('should recognize a video page on any YouTube subdomain', () => {
      expect(
        isYouTubePageUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBe(true);
      expect(
        isYouTubePageUrl('https://www.youtube.com./watch?v=dQw4w9WgXcQ')
      ).toBe(true);
    });

    // A thumbnail is an image, so reading its host as a page would drop it from the card
    it('should not treat a thumbnail host as a page', () => {
      expect(
        isYouTubePageUrl('https://img.youtube.com/vi/dQw4w9WgXcQ/0.jpg')
      ).toBe(false);
      expect(
        isYouTubePageUrl('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
      ).toBe(false);
    });

    it('should not treat a lookalike host or an unparseable URL as a page', () => {
      expect(isYouTubePageUrl('https://youtube.com.evil.test/watch?v=')).toBe(
        false
      );
      expect(isYouTubePageUrl('https://notyoutube.com/watch?v=')).toBe(false);
      expect(isYouTubePageUrl('not-a-url')).toBe(false);
    });
  });

  describe('resolveYouTubeThumbnail', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      (global as any).__imageInstances = [];
      (global as any).__lastImage = null;
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** Answers a probe with YouTube's 120x90 placeholder, which decodes and so fires onload */
    const answerPlaceholder = (img: any) => {
      img.naturalWidth = 120;
      img.naturalHeight = 90;
      img.onload();
    };

    it('should serve WebP from the vi_webp host', async () => {
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ');

      const img = (global as any).__lastImage;
      if (img && img.onload) img.onload();

      expect(await promise).toEqual(found('dQw4w9WgXcQ', 'maxresdefault'));
    });

    it('should return maxresdefault URL when image loads', async () => {
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ');

      const img = (global as any).__lastImage;
      if (img && img.onload) img.onload();

      const result = await promise;
      expect(result).toEqual(found('dQw4w9WgXcQ', 'maxresdefault'));
    });

    it('should descend maxres to sd to hq when the wider rungs fail', async () => {
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ');

      // maxres, then sd, both failing
      for (let level = 0; level < 2; level++) {
        const img = (global as any).__imageInstances[level];
        if (img && img.onerror) img.onerror();
        await Promise.resolve();
      }

      // hqdefault loads
      const img = (global as any).__imageInstances[2];
      if (img && img.onload) img.onload();

      expect(await promise).toEqual(found('dQw4w9WgXcQ', 'hqdefault'));
    });

    it('should start at the narrowest rung that covers the target width', async () => {
      // 384px (a 128px thumbnail at DPR 3) is covered by hqdefault's 480px
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);

      const img = (global as any).__imageInstances[0];
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'hqdefault'));
      img.onload();

      expect(await promise).toEqual(found('dQw4w9WgXcQ', 'hqdefault'));
      // One probe, not a walk down from maxres
      expect((global as any).__imageInstances.length).toBe(1);
    });

    it('should descend below the target rung when it is missing', async () => {
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);

      // hqdefault missing for this video
      let img = (global as any).__imageInstances[0];
      answerPlaceholder(img);
      await Promise.resolve();

      img = (global as any).__imageInstances[1];
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'mqdefault'));
      img.onload();

      expect(await promise).toEqual(found('dQw4w9WgXcQ', 'mqdefault'));
    });

    it('should never probe above the target rung', async () => {
      // 128px at DPR 1 is covered by mqdefault, the narrowest rung
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ', 128);

      const img = (global as any).__imageInstances[0];
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'mqdefault'));
      answerPlaceholder(img);

      expect(await promise).toEqual({ kind: 'none' });
      expect((global as any).__imageInstances.length).toBe(1);
    });

    it('should use the full ladder for a target wider than every rung', async () => {
      const promise = resolveYouTubeThumbnail('dQw4w9WgXcQ', 4000);

      const img = (global as any).__imageInstances[0];
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'maxresdefault'));
      img.onload();

      expect(await promise).toEqual(found('dQw4w9WgXcQ', 'maxresdefault'));
    });

    it('should key the memo by target width, not video ID alone', async () => {
      // Keyed by ID alone, the first caller's rung would win for the session
      const wide = resolveYouTubeThumbnail('dQw4w9WgXcQ', 1280);
      (global as any).__imageInstances[0].onload();
      expect(await wide).toEqual(found('dQw4w9WgXcQ', 'maxresdefault'));

      const narrow = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);
      const img = (global as any).__imageInstances[1];
      expect(img).toBeDefined();
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'hqdefault'));
      img.onload();
      expect(await narrow).toEqual(found('dQw4w9WgXcQ', 'hqdefault'));
    });

    it('should share one probe between widths that select the same ladder, and not across ladders', async () => {
      // 400 and 450 both start at hqdefault: the probe answers for the ladder, not the width
      const first = resolveYouTubeThumbnail('dQw4w9WgXcQ', 400);
      (global as any).__imageInstances[0].onload();
      expect(await first).toEqual(found('dQw4w9WgXcQ', 'hqdefault'));

      expect(await resolveYouTubeThumbnail('dQw4w9WgXcQ', 450)).toEqual(
        found('dQw4w9WgXcQ', 'hqdefault')
      );
      expect((global as any).__imageInstances.length).toBe(1);

      // 600 starts at sddefault, a ladder that can resolve a different rung
      const wider = resolveYouTubeThumbnail('dQw4w9WgXcQ', 600);
      const img = (global as any).__imageInstances[1];
      expect(img.src).toBe(youtubeThumbnailUrl('dQw4w9WgXcQ', 'sddefault'));
      img.onload();
      expect(await wider).toEqual(found('dQw4w9WgXcQ', 'sddefault'));
    });

    it('should reuse a resolved thumbnail without probing again', async () => {
      const first = resolveYouTubeThumbnail('dQw4w9WgXcQ');
      const img = (global as any).__imageInstances[0];
      img.naturalWidth = 1280;
      img.onload();
      expect(await first).toEqual(found('dQw4w9WgXcQ', 'maxresdefault'));

      const probesAfterFirst = (global as any).__imageInstances.length;
      const second = resolveYouTubeThumbnail('dQw4w9WgXcQ');

      expect(await second).toBe(await first);
      expect((global as any).__imageInstances.length).toBe(probesAfterFirst);
    });

    // A definitive miss: YouTube backfills a rung only over days, so the answer holds for the session
    it('should end none when every rung answers the placeholder, and reuse that miss without probing again', async () => {
      const first = resolveYouTubeThumbnail('jNQXAC9IVRw');
      for (let level = 0; level < 4; level++) {
        answerPlaceholder((global as any).__imageInstances[level]);
        await Promise.resolve();
      }
      expect(await first).toEqual({ kind: 'none' });

      const probesAfterFirst = (global as any).__imageInstances.length;
      expect(resolveYouTubeThumbnail('jNQXAC9IVRw')).toBe(first);
      expect((global as any).__imageInstances.length).toBe(probesAfterFirst);
    });

    it('should return none when all thumbnails are below mqdefault width (320px)', async () => {
      const promise = resolveYouTubeThumbnail('jNQXAC9IVRw');

      // The 404 placeholder decodes, so it fires onload — only the width check
      // rejects it. Verified 120x90 on both the JPEG and WebP hosts.
      for (let i = 0; i < 4; i++) {
        await Promise.resolve();
        const img = (global as any).__imageInstances[i];
        if (img) {
          img.naturalWidth = 120;
          img.naturalHeight = 90;
          if (img.onload) img.onload();
        }
      }

      const result = await promise;
      expect(result).toEqual({ kind: 'none' });
    });

    // A network failure says nothing about the video, so the next fresh load asks again
    it('should end transient when a rung errors and none is valid, and probe again once that settles', async () => {
      // 384 walks hqdefault then mqdefault
      const first = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);
      (global as any).__imageInstances[0].onerror();
      await Promise.resolve();
      answerPlaceholder((global as any).__imageInstances[1]);
      expect(await first).toEqual({ kind: 'transient' });

      const second = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);

      expect(second).not.toBe(first);
      expect((global as any).__imageInstances.length).toBe(3);
      expect((global as any).__imageInstances[2].src).toBe(
        youtubeThumbnailUrl('dQw4w9WgXcQ', 'hqdefault')
      );
    });

    it('should end transient when a rung times out, and probe again once that settles', async () => {
      // 128 walks mqdefault alone
      const first = resolveYouTubeThumbnail('dQw4w9WgXcQ', 128);
      vi.advanceTimersByTime(5000);
      expect(await first).toEqual({ kind: 'transient' });

      const second = resolveYouTubeThumbnail('dQw4w9WgXcQ', 128);

      expect(second).not.toBe(first);
      expect((global as any).__imageInstances.length).toBe(2);
    });

    it('should end found at a valid narrower rung after a failed wider one, and keep it memoized', async () => {
      const first = resolveYouTubeThumbnail('dQw4w9WgXcQ', 384);
      (global as any).__imageInstances[0].onerror();
      await Promise.resolve();
      (global as any).__imageInstances[1].onload();
      expect(await first).toEqual(found('dQw4w9WgXcQ', 'mqdefault'));

      expect(resolveYouTubeThumbnail('dQw4w9WgXcQ', 384)).toBe(first);
      expect((global as any).__imageInstances.length).toBe(2);
    });
  });

  describe('youtubeRungKey', () => {
    it('should name the first rung of the ladder a width selects', () => {
      expect(youtubeRungKey(128)).toBe('mqdefault');
      expect(youtubeRungKey(400)).toBe('hqdefault');
      expect(youtubeRungKey(450)).toBe('hqdefault');
      expect(youtubeRungKey(600)).toBe('sddefault');
    });

    it('should key an omitted width like one wider than every rung — both walk the full ladder', () => {
      expect(youtubeRungKey()).toBe('maxresdefault');
      expect(youtubeRungKey(4000)).toBe('maxresdefault');
    });
  });

  describe('getVideoIdFromThumbnailUrl', () => {
    it('should recover the ID from a WebP thumbnail URL', () => {
      expect(
        getVideoIdFromThumbnailUrl(
          youtubeThumbnailUrl('dQw4w9WgXcQ', 'hqdefault')
        )
      ).toBe('dQw4w9WgXcQ');
    });

    it('should recover the ID from a legacy JPEG thumbnail URL', () => {
      expect(
        getVideoIdFromThumbnailUrl(
          'https://img.youtube.com/vi/dQw4w9WgXcQ/maxresdefault.jpg'
        )
      ).toBe('dQw4w9WgXcQ');
    });

    it('should reject hosts this module never emits', () => {
      expect(
        getVideoIdFromThumbnailUrl(
          'https://evil.test/vi_webp/dQw4w9WgXcQ/hqdefault.webp'
        )
      ).toBeNull();
      expect(
        getVideoIdFromThumbnailUrl(
          'https://i.ytimg.com.evil.test/vi/dQw4w9WgXcQ/hqdefault.jpg'
        )
      ).toBeNull();
    });

    it('should return null for a watch URL, an ordinary image, and junk', () => {
      // The forward parser handles watch URLs; this one must not
      expect(
        getVideoIdFromThumbnailUrl('https://youtube.com/watch?v=dQw4w9WgXcQ')
      ).toBeNull();
      expect(
        getVideoIdFromThumbnailUrl('https://example.com/photo.jpg')
      ).toBeNull();
      expect(getVideoIdFromThumbnailUrl('not-a-url')).toBeNull();
      expect(getVideoIdFromThumbnailUrl('')).toBeNull();
    });
  });

  describe('isYouTubeVideoId', () => {
    it('admits the ID alphabet and nothing else', () => {
      expect(isYouTubeVideoId('dQw4w9WgXcQ')).toBe(true);
      expect(isYouTubeVideoId('a-b_C9')).toBe(true);
      expect(isYouTubeVideoId('abc/def')).toBe(false);
      expect(isYouTubeVideoId('dQw4w9WgXcQ?t=10')).toBe(false);
      expect(isYouTubeVideoId('')).toBe(false);
    });
  });

  // The rungs buildThumbnailUrl writes, and nothing a user could write themselves
  describe('isYouTubeThumbnailUrl', () => {
    it.each(['maxresdefault', 'sddefault', 'hqdefault', 'mqdefault'])(
      'recognizes the %s rung',
      (rung) => {
        expect(
          isYouTubeThumbnailUrl(youtubeThumbnailUrl('dQw4w9WgXcQ', rung))
        ).toBe(true);
      }
    );

    it.each([
      ['the 120x90 rung', youtubeThumbnailUrl('dQw4w9WgXcQ', 'default')],
      [
        'a user-written JPEG URL',
        'https://img.youtube.com/vi/dQw4w9WgXcQ/default.jpg',
      ],
      [
        'the JPEG path on the WebP host',
        'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
      ],
      ['an ordinary image', 'https://example.com/hqdefault.webp'],
    ])('rejects %s', (_, url) => {
      expect(isYouTubeThumbnailUrl(url)).toBe(false);
    });
  });

  describe('nextThumbnailUrl', () => {
    it('steps each rung to the next smaller one, and ends after mqdefault', () => {
      const id = 'dQw4w9WgXcQ';
      expect(nextThumbnailUrl(youtubeThumbnailUrl(id, 'maxresdefault'))).toBe(
        youtubeThumbnailUrl(id, 'sddefault')
      );
      expect(nextThumbnailUrl(youtubeThumbnailUrl(id, 'sddefault'))).toBe(
        youtubeThumbnailUrl(id, 'hqdefault')
      );
      expect(nextThumbnailUrl(youtubeThumbnailUrl(id, 'hqdefault'))).toBe(
        youtubeThumbnailUrl(id, 'mqdefault')
      );
      expect(nextThumbnailUrl(youtubeThumbnailUrl(id, 'mqdefault'))).toBeNull();
    });

    it('is null for a URL off the ladder', () => {
      expect(nextThumbnailUrl('https://example.com/a.png')).toBeNull();
    });
  });

  describe('isThumbnailStandIn', () => {
    /** An img holding `src` that decoded `width` wide. */
    const decoded = (src: string, width: number): HTMLImageElement => {
      const img = document.createElement('img');
      img.setAttribute('src', src);
      Object.defineProperty(img, 'naturalWidth', { value: width });
      return img;
    };

    it('is true for 120 wide on a ladder URL', () => {
      expect(isThumbnailStandIn(decoded(youtubeThumbnailUrl('a'), 120))).toBe(
        true
      );
    });

    it('is false for 120 wide off the ladder, a real rung, and nothing decoded yet', () => {
      expect(
        isThumbnailStandIn(decoded('https://example.com/a.png', 120))
      ).toBe(false);
      expect(isThumbnailStandIn(decoded(youtubeThumbnailUrl('a'), 320))).toBe(
        false
      );
      expect(isThumbnailStandIn(decoded(youtubeThumbnailUrl('a'), 0))).toBe(
        false
      );
    });
  });

  // The missing-rung memo: a rung that answered the stand-in is skipped from then on, for any ladder of the same video
  describe('startThumbnailUrl', () => {
    const id = 'dQw4w9WgXcQ';

    it('leaves an entry with nothing recorded, and a URL off the ladder, unchanged', () => {
      expect(startThumbnailUrl(youtubeThumbnailUrl(id))).toBe(
        youtubeThumbnailUrl(id)
      );
      expect(startThumbnailUrl('https://example.com/a.png')).toBe(
        'https://example.com/a.png'
      );
    });

    it('skips each recorded rung', () => {
      recordMissingRung(youtubeThumbnailUrl(id, 'maxresdefault'));
      recordMissingRung(youtubeThumbnailUrl(id, 'sddefault'));

      expect(startThumbnailUrl(youtubeThumbnailUrl(id))).toBe(
        youtubeThumbnailUrl(id, 'hqdefault')
      );
    });

    it('applies a rung recorded by one ladder to another, and never starts above the entry’s own rung', () => {
      // Recorded through a wide ladder, read through a narrow one
      recordMissingRung(youtubeThumbnailUrl(id, 'hqdefault'));
      expect(startThumbnailUrl(youtubeThumbnailUrl(id, 'hqdefault'))).toBe(
        youtubeThumbnailUrl(id, 'mqdefault')
      );
      // A narrow ladder's record never lowers a wide one's start
      expect(startThumbnailUrl(youtubeThumbnailUrl(id, 'maxresdefault'))).toBe(
        youtubeThumbnailUrl(id, 'maxresdefault')
      );
    });

    it('answers mqdefault once every rung from the entry down is recorded, so a dead video costs one request', () => {
      for (const rung of ['sddefault', 'hqdefault', 'mqdefault']) {
        recordMissingRung(youtubeThumbnailUrl(id, rung));
      }

      expect(startThumbnailUrl(youtubeThumbnailUrl(id, 'sddefault'))).toBe(
        youtubeThumbnailUrl(id, 'mqdefault')
      );
    });

    it('keeps each video’s record to itself', () => {
      recordMissingRung(youtubeThumbnailUrl(id));

      expect(startThumbnailUrl(youtubeThumbnailUrl('other'))).toBe(
        youtubeThumbnailUrl('other')
      );
    });
  });

  describe('nextUnknownThumbnailUrl', () => {
    const id = 'dQw4w9WgXcQ';

    it('passes recorded rungs, and is null once every smaller one is recorded', () => {
      recordMissingRung(youtubeThumbnailUrl(id, 'sddefault'));
      expect(nextUnknownThumbnailUrl(youtubeThumbnailUrl(id))).toBe(
        youtubeThumbnailUrl(id, 'hqdefault')
      );

      recordMissingRung(youtubeThumbnailUrl(id, 'hqdefault'));
      recordMissingRung(youtubeThumbnailUrl(id, 'mqdefault'));
      expect(nextUnknownThumbnailUrl(youtubeThumbnailUrl(id))).toBeNull();
    });
  });

  describe('isThumbnailKnownDead', () => {
    const id = 'dQw4w9WgXcQ';

    it('holds once mqdefault is recorded, from any rung of the video', () => {
      recordMissingRung(youtubeThumbnailUrl(id, 'maxresdefault'));
      expect(isThumbnailKnownDead(youtubeThumbnailUrl(id))).toBe(false);

      recordMissingRung(youtubeThumbnailUrl(id, 'mqdefault'));
      expect(isThumbnailKnownDead(youtubeThumbnailUrl(id))).toBe(true);
      expect(isThumbnailKnownDead(youtubeThumbnailUrl(id, 'hqdefault'))).toBe(
        true
      );
    });
  });

  describe('clearYouTubeThumbnailCache', () => {
    it('forgets every rung recorded missing', () => {
      const url = youtubeThumbnailUrl('dQw4w9WgXcQ');
      recordMissingRung(url);

      clearYouTubeThumbnailCache();

      expect(startThumbnailUrl(url)).toBe(url);
    });
  });

  describe('getYouTubeTargetWidth', () => {
    it('should bound a thumbnail by the slider maximum, not its current size', () => {
      // imageSize is CSS-only — a live value would never re-extract
      expect(getYouTubeTargetWidth('thumbnail', 300, 1)).toBe(128);
      expect(getYouTubeTargetWidth('thumbnail', 800, 3)).toBe(384);
    });

    it('should bound other formats by twice cardSize', () => {
      // cardSize is a minimum column width; rendered width approaches double it
      expect(getYouTubeTargetWidth('cover', 300, 1)).toBe(600);
      expect(getYouTubeTargetWidth('poster', 300, 2)).toBe(1200);
      expect(getYouTubeTargetWidth('backdrop', 50, 1)).toBe(100);
    });

    it('should fall back to a ratio of 1 for a nonsense DPR', () => {
      expect(getYouTubeTargetWidth('cover', 300, 0)).toBe(600);
      expect(getYouTubeTargetWidth('cover', 300, NaN)).toBe(600);
      expect(getYouTubeTargetWidth('cover', 300, -2)).toBe(600);
    });

    it('should round a fractional DPR up rather than down', () => {
      // Rounding down would ask for fewer pixels than the card renders
      expect(getYouTubeTargetWidth('thumbnail', 300, 1.5)).toBe(192);
      expect(getYouTubeTargetWidth('cover', 301, 1.25)).toBe(753);
    });
  });
});
