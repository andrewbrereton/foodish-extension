// Watch-list export and import as a JSON file. The file stays on the user's device: it is
// written with a download link and read with a file picker. Import parses with JSON.parse
// and checks the shape with zod; nothing in the file is ever executed.

import { z } from 'zod';
import { normaliseCode } from '@/src/evidence/normalise';

export const WATCHLIST_FILE_FORMAT = 'foodish-watchlist';
export const WATCHLIST_FILE_VERSION = 1;
/** Larger files are rejected before parsing. */
export const WATCHLIST_FILE_MAX_BYTES = 64 * 1024;
export const WATCHLIST_MAX_CODES = 500;

const WatchlistFileSchema = z
  .object({
    format: z.literal(WATCHLIST_FILE_FORMAT),
    version: z.literal(WATCHLIST_FILE_VERSION),
    exportedAt: z.string().optional(),
    watchlist: z.array(z.string().max(32)).max(WATCHLIST_MAX_CODES),
  })
  .strict();

/** The file contents for a watch-list, pretty-printed. */
export function exportWatchlist(watchlist: readonly string[], now = new Date()): string {
  const file: z.infer<typeof WatchlistFileSchema> = {
    format: WATCHLIST_FILE_FORMAT,
    version: WATCHLIST_FILE_VERSION,
    exportedAt: now.toISOString(),
    watchlist: [...watchlist],
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

export type WatchlistImport = { ok: true; codes: string[] } | { ok: false; error: string };

/**
 * Parse an exported watch-list file. Rejects anything that isn't a Foodish watch-list file,
 * or that holds a code that isn't an INS number. Returns the codes in canonical form
 * ("E102" → "102"), de-duplicated.
 */
export function parseWatchlistFile(text: string): WatchlistImport {
  if (text.length > WATCHLIST_FILE_MAX_BYTES) {
    return { ok: false, error: 'The file is too large to be a Foodish watch-list.' };
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'The file is not valid JSON.' };
  }
  const parsed = WatchlistFileSchema.safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'The file is not a Foodish watch-list export.' };
  }
  const codes: string[] = [];
  for (const raw of parsed.data.watchlist) {
    const code = normaliseCode(raw);
    if (!code) {
      return { ok: false, error: `“${raw.slice(0, 32)}” is not an INS number.` };
    }
    if (!codes.includes(code)) codes.push(code);
  }
  return { ok: true, codes };
}
