export type Retailer = 'coles' | 'woolworths';

/** Which supported retailer a hostname belongs to, or null if neither. */
export function retailerFromHost(hostname: string): Retailer | null {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'coles.com.au' || host.endsWith('.coles.com.au')) return 'coles';
  if (host === 'woolworths.com.au' || host.endsWith('.woolworths.com.au')) return 'woolworths';
  return null;
}
