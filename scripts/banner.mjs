// Makes the page banner (docs/BANNER.md) from the generator's PNG: 4:3 WebP at 1290 and 645 px wide.
//   node scripts/banner.mjs <source.png>
// Uses sharp, which wrangler already installs (via miniflare); the WebP files are committed.

import sharp from 'sharp';

const source = process.argv[2];
if (!source) throw new Error('usage: node scripts/banner.mjs <source.png>');

const meta = await sharp(source).metadata();
console.log(`source ${meta.width} x ${meta.height}`);
for (const width of [1290, 645]) {
  const out = new URL(`../public/banner-${width}.webp`, import.meta.url);
  const info = await sharp(source)
    .resize(width, Math.round((width * 3) / 4), { fit: 'cover', position: 'centre' })
    .webp({ quality: 80, effort: 6 })
    .toFile(out.pathname.replace(/^\/([A-Z]:)/, '$1'));
  console.log(`banner-${width}.webp ${info.width} x ${info.height}, ${(info.size / 1024).toFixed(0)} KB`);
}
