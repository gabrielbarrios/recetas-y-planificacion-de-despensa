/**
 * Absolute URL of a path served by this API. Upload providers that already
 * return absolute URLs (S3 and the like) pass through untouched; the local
 * provider returns `/uploads/…`, which gets the public origin of the server
 * (PUBLIC_URL, or http://host:port when it is not set).
 */
export function toAbsoluteUrl(url: string): string {
  if (!url.startsWith('/')) return url;
  const origin = String(strapi.config.get('server.absoluteUrl') ?? '').replace(/\/+$/, '');
  return `${origin}${url}`;
}
