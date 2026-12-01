/**
 * Panel wording. Neutral and factual (AGENTS.md non-negotiable 5), Australian English.
 */
import type { Quantity } from '@/src/contract';
import type { AdditiveEntry } from '@/src/evidence';
import type { NovaResult } from '@/src/score';
import type { DataStatus } from './model';

export const FOOTER = 'Always check the pack. Products change.';

/** How evidence entries are made (docs/methodology.md, "How entries are compiled"). Honest, never implies review. */
export const SOURCES_NOTE =
  'Compiled from public sources. Not reviewed by a nutrition professional.';

export function novaWords(nova: Pick<NovaResult, 'group'>): string {
  switch (nova.group) {
    case 1:
      return 'Unprocessed or minimally processed (NOVA 1)';
    case 2:
      return 'Processed culinary ingredient (NOVA 2)';
    case 3:
      return 'Processed (NOVA 3)';
    case 4:
      return 'Ultra-processed (NOVA 4)';
    default:
      return 'Processing level unknown';
  }
}

/** "3 Dec 2026". Australia/Brisbane, the same day boundary as the backend's saltDay. */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Australia/Brisbane',
  });
}

export function statusText(status: DataStatus): string {
  switch (status.kind) {
    case 'confirmed':
      return `Confirmed ${formatDate(status.confirmedAt)}`;
    case 'pending':
      return status.confirmedAt
        ? `Confirmed ${formatDate(status.confirmedAt)}, update unconfirmed`
        : 'Unconfirmed';
    case 'unconfirmed':
      return 'Unconfirmed';
    case 'missing':
      return 'Not yet in Foodish';
    case 'unavailable':
      return 'Foodish data unavailable';
  }
}

export const EVIDENCE_WORDS: Record<AdditiveEntry['evidence_level'], string> = {
  0: 'No concerns found in the reviewed literature',
  1: 'Animal or laboratory studies only',
  2: 'Associations in human cohort studies',
  3: 'Adverse effects in controlled human trials',
};

export const REGULATORY_WORDS: Record<
  AdditiveEntry['regulatory']['fsanz']['status'],
  { text: string; symbol: string }
> = {
  permitted: { text: 'Permitted', symbol: '✓' },
  restricted: { text: 'Restricted', symbol: '!' },
  not_permitted: { text: 'Not permitted', symbol: '✕' },
  under_review: { text: 'Under review', symbol: '…' },
  unknown: { text: 'Status unknown', symbol: '?' },
};

export const REGULATORS = [
  ['fsanz', 'FSANZ'],
  ['efsa', 'EFSA'],
  ['fda', 'FDA'],
] as const;

/** The foodish.fyi page for an additive. A plain link; the extension fetches nothing. */
export function additiveUrl(ins: string): string {
  return `https://foodish.fyi/additives/${encodeURIComponent(ins)}`;
}

export const NOT_YET_ASSESSED = 'Not yet assessed';

/** "1 additive not yet assessed" (panel summary); empty when there are none. */
export function unassessedText(count: number): string {
  if (count === 0) return '';
  return `${count} ${count === 1 ? 'additive' : 'additives'} not yet assessed`;
}

/** "Contains tartrazine (102) — on your watch-list" */
export function watchlistAlert(a: { ins: string; name: string }): string {
  const what = a.name === a.ins ? `additive ${a.ins}` : `${a.name} (${a.ins})`;
  return `Contains ${what} — on your watch-list`;
}

/** "1 watch-list match" (panel announcement). */
export function watchlistCount(count: number): string {
  return `${count} watch-list ${count === 1 ? 'match' : 'matches'}`;
}

const numberFormat = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 1 });

export function formatNumber(n: number): string {
  return numberFormat.format(n);
}

export function formatQuantity(q: Quantity): string {
  return q.unit === 'each' ? `${formatNumber(q.value)} each` : `${formatNumber(q.value)} ${q.unit}`;
}
