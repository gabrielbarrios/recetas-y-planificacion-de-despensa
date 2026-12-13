// Completes the service worker after `next build`: lists every file of the
// static export as the precache manifest and stamps a build id derived from
// their contents (identical builds produce an identical worker, so browsers
// only see an update when something actually changed).
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'out');
const workerFile = path.join(outDir, 'sw.js');

const EXCLUDED = new Set(['sw.js', '.DS_Store']);
const START = '/* __PRECACHE_START__ */';
const END = '/* __PRECACHE_END__ */';

async function listFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const full = path.join(directory, entry.name);
      return entry.isDirectory() ? listFiles(full) : [full];
    }),
  );
  return files.flat();
}

/** out/recetas/index.html -> /recetas/ ; out/_next/static/x.js -> /_next/static/x.js */
function toUrl(file) {
  const relative = path.relative(outDir, file).split(path.sep).join('/');
  if (relative === 'index.html') return '/';
  if (relative.endsWith('/index.html')) return `/${relative.slice(0, -'index.html'.length)}`;
  return `/${relative}`;
}

const files = (await listFiles(outDir))
  .filter((file) => !EXCLUDED.has(path.basename(file)) && !file.endsWith('.map'))
  .sort();

const hash = createHash('sha256');
const urls = [];
for (const file of files) {
  const url = toUrl(file);
  urls.push(encodeURI(url));
  hash.update(url);
  hash.update(await readFile(file));
}
const buildId = hash.digest('hex').slice(0, 16);

const template = await readFile(workerFile, 'utf8');
const start = template.indexOf(START);
const end = template.indexOf(END);
if (start === -1 || end === -1) {
  throw new Error('sw.js does not contain the precache markers.');
}

const generated = [
  START,
  `const BUILD_ID = ${JSON.stringify(buildId)};`,
  `const PRECACHE_URLS = ${JSON.stringify(urls, null, 2)};`,
  END,
].join('\n');

await writeFile(
  workerFile,
  template.slice(0, start) + generated + template.slice(end + END.length),
);
process.stdout.write(`Service worker: ${urls.length} files precached, build ${buildId}\n`);
