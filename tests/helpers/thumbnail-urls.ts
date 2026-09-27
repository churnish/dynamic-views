/** The URL youtube-preview.ts serves a video's thumbnail rung from, written out here rather than imported from the module, so the suites pin the format instead of echoing the builder. `maxresdefault` is the rung a probe with no target width starts at. */
export function youtubeThumbnailUrl(
  videoId: string,
  rung = 'maxresdefault'
): string {
  return `https://i.ytimg.com/vi_webp/${videoId}/${rung}.webp`;
}
