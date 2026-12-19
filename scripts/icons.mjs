// Draws the PNG app icons in public/icons from public/lampa.svg. Run once after the mark changes:
//   node scripts/icons.mjs
// Uses sharp, which wrangler already installs (via miniflare); the PNGs are committed.

import { readFile, mkdir } from 'node:fs/promises';
import sharp from 'sharp';

const svg = await readFile(new URL('../public/lampa.svg', import.meta.url), 'utf8');
const out = new URL('../public/icons/', import.meta.url);
await mkdir(out, { recursive: true });

// The round mark on a transparent square ("any" purpose).
const round = Buffer.from(svg);

// Full-bleed variant for maskable icons and iOS: cream square, the lamp shrunk into the 80% safe zone.
const inner = svg
  .replace(/^[\s\S]*?<\/title>/, '')
  .replace(/<\/svg>\s*$/, '');
const square = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">` +
    `<rect width="96" height="96" fill="#F4E4BC"/>` +
    `<g transform="translate(48 48) scale(0.8) translate(-48 -48)">${inner}</g></svg>`,
);

// Android's notification badge: a white silhouette on transparent, the circle left out.
const badge = Buffer.from(
  svg
    .replace(/<title[\s\S]*?<\/title>/, '')
    .replace(/<path fill="#F4E4BC"[^>]*\/>/, '')
    .replace(/fill="#[0-9A-Fa-f]{6}"/g, 'fill="#FFFFFF"'),
);

const jobs = [
  [badge, 96, 'badge-96.png'],
  [round, 192, 'icon-192.png'],
  [round, 512, 'icon-512.png'],
  [square, 192, 'maskable-192.png'],
  [square, 512, 'maskable-512.png'],
  [square, 180, 'apple-touch-icon.png'],
];
for (const [src, size, name] of jobs) {
  await sharp(src, { density: 72 * (size / 96) * 2 })
    .resize(size, size)
    .png({ compressionLevel: 9 })
    .toFile(new URL(name, out).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
  console.log(name, size);
}
