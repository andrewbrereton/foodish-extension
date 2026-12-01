import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The committed PNGs are generated from assets/icon.svg by `pnpm build:icons`. WXT picks up
// public/icon/<size>.png for the manifest `icons` of both browsers.
describe('extension icons', () => {
  it.each([16, 32, 48, 128])('public/icon/%i.png is a %i px square PNG', (size) => {
    const png = readFileSync(join(__dirname, '..', 'public', 'icon', `${size}.png`));
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    // IHDR width and height are the big-endian uint32s at bytes 16 and 20.
    expect(png.readUInt32BE(16)).toBe(size);
    expect(png.readUInt32BE(20)).toBe(size);
  });
});
