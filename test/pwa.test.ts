// The install manifest points at files that exist (SPEC §10).

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const publicDir = join(__dirname, '..', 'public');

describe('manifest.webmanifest', () => {
  const manifest = JSON.parse(readFileSync(join(publicDir, 'manifest.webmanifest'), 'utf8')) as {
    start_url: string;
    display: string;
    icons: { src: string; sizes: string; purpose: string }[];
  };

  it('opens the first page as an app', () => {
    expect(manifest.start_url).toBe('/');
    expect(manifest.display).toBe('standalone');
  });

  it('has 192 and 512 icons, plain and maskable, and every file exists', () => {
    for (const purpose of ['any', 'maskable']) {
      for (const size of ['192x192', '512x512']) {
        expect(manifest.icons).toContainEqual(expect.objectContaining({ sizes: size, purpose }));
      }
    }
    for (const icon of manifest.icons) expect(existsSync(join(publicDir, icon.src))).toBe(true);
    expect(existsSync(join(publicDir, 'icons', 'apple-touch-icon.png'))).toBe(true);
  });
});
