/**
 * YouTube links of a recipe (TASKS O.4): the user pastes any common form of a
 * video link; the app keeps one canonical watch URL and plays it through the
 * privacy-enhanced embed (youtube-nocookie.com: no tracking cookies until the
 * video is played).
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
/** Path prefixes that carry the id as their next segment. */
const ID_PATHS = ['embed', 'shorts', 'live', 'v', 'e'];

export const YOUTUBE_URL_MAX_LENGTH = 300;

/**
 * The 11-character video id of a YouTube link, or null when the text is not
 * one. Accepts youtube.com/watch?v=, youtu.be/, /shorts/, /embed/, /live/,
 * mobile and music hosts, with or without "https://".
 */
export function youtubeVideoId(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > YOUTUBE_URL_MAX_LENGTH || /\s/.test(trimmed)) return null;
  // Without URL (this package runs anywhere): scheme, host, path and query by hand.
  const match = /^(?:(https?):\/\/)?([^/?#]+)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(trimmed);
  if (!match) return null;
  if (!match[1] && /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return null;
  const host = (match[2] ?? '').toLowerCase();
  const segments = (match[3] ?? '').split('/').filter(Boolean);
  let id: string | null = null;
  if (host === 'youtu.be' || host === 'www.youtu.be') {
    id = segments[0] ?? null;
  } else if (YOUTUBE_HOSTS.has(host)) {
    if (segments[0] === 'watch' && segments.length === 1) id = queryParam(match[4] ?? '', 'v');
    else if (segments.length >= 2 && ID_PATHS.includes(segments[0]!)) id = segments[1]!;
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

function queryParam(query: string, name: string): string | null {
  for (const pair of query.split('&')) {
    const [key, value] = pair.split('=');
    if (key === name) return value ?? null;
  }
  return null;
}

/** The one form a recipe stores: `https://www.youtube.com/watch?v=<id>`. */
export const youtubeWatchUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`;

/**
 * Player address for the recipe's video dialog: privacy-enhanced domain,
 * starts playing (the person just asked for it), no videos of other channels
 * at the end, inline on phones. Fullscreen is the player's own button; the
 * iframe must allow it (`allow="fullscreen"` and `allowFullScreen`).
 */
export const youtubeEmbedUrl = (id: string): string =>
  `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
