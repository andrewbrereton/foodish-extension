/** Cart summary copy: neutral and factual (AGENTS.md non-negotiable 5), Australian English. */
import type { UnknownReason } from '@/src/score';

const percent = new Intl.NumberFormat('en-AU', { style: 'percent', maximumFractionDigits: 0 });
const whole = new Intl.NumberFormat('en-AU', { maximumFractionDigits: 0 });
const money = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

/** 0.4167 → "42%". A share that rounds to 0 or 100 but isn't is shown as "<1%" or ">99%". */
export function formatShare(share: number): string {
  if (share > 0 && share < 0.005) return '<1%';
  if (share < 1 && share > 0.995) return '>99%';
  return percent.format(share);
}

export const formatKj = (kj: number): string => `${whole.format(kj)} kJ`;
export const formatGrams = (g: number): string => `${whole.format(g)} g`;
export const formatMoney = (n: number): string => money.format(n);

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** `share` is null when it can't be shown: no known energy, or too few lines with known data. */
export function headline(share: number | null): string {
  return share === null
    ? 'Not enough data for this shop yet to say how much of its energy comes from ultra-processed food.'
    : `${formatShare(share)} of this shop’s energy comes from ultra-processed food (NOVA 4).`;
}

/** Stands in for the spend and driver shares when too few items have known data. */
export const NOT_ENOUGH_FOR_SHARES =
  'Spend share and largest NOVA 4 contributions are shown once at least half the items have known data.';

export const UNKNOWN_WORDS: Record<UnknownReason, string> = {
  'not-in-snapshot': 'not yet in Foodish',
  'data-unavailable': 'Foodish data unavailable',
  'nova-unknown': 'processing level unknown',
  'pack-size-unknown': 'pack size unknown',
  'energy-unknown': 'energy unknown',
};

export const PRIVACY_NOTE = 'Worked out on this device. Your trolley is not sent anywhere.';
