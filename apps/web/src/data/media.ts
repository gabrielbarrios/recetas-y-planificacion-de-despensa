const DEFAULT_API_URL = 'http://localhost:1337/api';

/**
 * Absolute address of a file the API refers to. Uploads come back as paths
 * relative to the server ("/uploads/…"), which is not where the app is served.
 */
export function resolveMediaUrl(url: string): string {
  if (
    /^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(url) ||
    url.startsWith('blob:') ||
    url.startsWith('data:')
  ) {
    return url;
  }
  const api = process.env.NEXT_PUBLIC_API_URL || DEFAULT_API_URL;
  try {
    return new URL(url, new URL(api).origin).href;
  } catch {
    return url;
  }
}
