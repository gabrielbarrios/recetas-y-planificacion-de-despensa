// Derives the 192 px PWA icons from the 512 px masters in public/icons, so
// both sizes show exactly the same drawing. Run it after changing a master:
//
//   node scripts/generate-icons.mjs
//
// It uses sharp, which is already installed as an (optional) dependency of
// Next.js; nothing is downloaded and no service is called. The masters
// (icon-512.png, icon-maskable-512.png) and apple-touch-icon.png are kept in
// the repository and are not touched here.
import { createRequire } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const icons = path.join(root, 'public', 'icons');

// sharp is not a direct dependency of this app: resolve it from Next's own.
const requireFromNext = createRequire(createRequire(import.meta.url).resolve('next/package.json'));
const sharp = requireFromNext('sharp');

/** [master, output, size, opaque (a maskable icon has no transparency)] */
const DERIVED = [
  ['icon-512.png', 'icon-192.png', 192, false],
  ['icon-maskable-512.png', 'icon-maskable-192.png', 192, true],
];

for (const [master, output, size, opaque] of DERIVED) {
  let image = sharp(path.join(icons, master)).resize(size, size, { kernel: 'lanczos3' });
  if (opaque) image = image.flatten({ background: '#2f6337' }).removeAlpha();
  await image.png({ compressionLevel: 9 }).toFile(path.join(icons, output));
  process.stdout.write(`${output}: ${size} x ${size}\n`);
}
