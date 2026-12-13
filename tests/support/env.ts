/** Where the services under test live. Set by scripts/run.mjs. */
function required(name: string, fallback: string): string {
  return (process.env[name] ?? fallback).replace(/\/+$/, '');
}

export const API_URL = required('DESPENSA_API_URL', 'http://localhost:1338/api');
export const WEB_URL = required('DESPENSA_WEB_URL', 'http://localhost:3100');
export const MAILPIT_URL = required('DESPENSA_MAILPIT_URL', 'http://localhost:8025');

/** Second backend instance with low rate limits (API suite only). */
export const LIMITED_API_URL = process.env.DESPENSA_LIMITED_API_URL?.replace(/\/+$/, '') ?? null;
export const LIMITED_AUTH_MAX = Number(process.env.DESPENSA_LIMITED_AUTH_MAX ?? 3);
export const LIMITED_WRITE_MAX = Number(process.env.DESPENSA_LIMITED_WRITE_MAX ?? 5);

/** Origin of the API without the /api prefix. */
export const API_ORIGIN = API_URL.replace(/\/api$/, '');
