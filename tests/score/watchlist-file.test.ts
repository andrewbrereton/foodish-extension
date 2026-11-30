import { describe, expect, it } from 'vitest';
import {
  exportWatchlist,
  parseWatchlistFile,
  WATCHLIST_FILE_MAX_BYTES,
  WATCHLIST_MAX_CODES,
} from '../../src/score/watchlist-file';

const file = (watchlist: unknown, extra: object = {}) =>
  JSON.stringify({ format: 'foodish-watchlist', version: 1, watchlist, ...extra });

describe('watch-list file', () => {
  it('round-trips an export', () => {
    const text = exportWatchlist(['102', '211', '472e'], new Date('2026-12-01T00:00:00Z'));
    expect(JSON.parse(text)).toEqual({
      format: 'foodish-watchlist',
      version: 1,
      exportedAt: '2026-12-01T00:00:00.000Z',
      watchlist: ['102', '211', '472e'],
    });
    expect(parseWatchlistFile(text)).toEqual({ ok: true, codes: ['102', '211', '472e'] });
  });

  it('normalises and de-duplicates codes', () => {
    expect(parseWatchlistFile(file(['E102', '102', 'INS 322(i)']))).toEqual({
      ok: true,
      codes: ['102', '322i'],
    });
  });

  it.each([
    ['not JSON', 'watchlist: [102]'],
    ['a bare array', '["102"]'],
    ['null', 'null'],
    ['another format', JSON.stringify({ format: 'other', version: 1, watchlist: [] })],
    ['another version', JSON.stringify({ format: 'foodish-watchlist', version: 2, watchlist: [] })],
    ['an unknown key', file(['102'], { settings: { amberLevel: 1 } })],
    ['a non-string code', file([102])],
    ['a name instead of a number', file(['tartrazine'])],
    ['script text', file(['<script>alert(1)</script>'])],
    ['too many codes', file(Array.from({ length: WATCHLIST_MAX_CODES + 1 }, () => '102'))],
    ['an oversized file', ' '.repeat(WATCHLIST_FILE_MAX_BYTES + 1)],
  ])('rejects %s', (_, text) => {
    const r = parseWatchlistFile(text);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/\.$/);
  });
});
