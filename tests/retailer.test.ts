import { describe, expect, it } from 'vitest';
import { retailerFromHost } from '../src/retailer';

describe('retailerFromHost', () => {
  it.each([
    ['www.coles.com.au', 'coles'],
    ['coles.com.au', 'coles'],
    ['www.woolworths.com.au', 'woolworths'],
    ['WWW.WOOLWORTHS.COM.AU.', 'woolworths'],
    ['notcoles.com.au', null],
    ['coles.com.au.example.com', null],
    ['example.com', null],
  ] as const)('%s → %s', (host, expected) => {
    expect(retailerFromHost(host)).toBe(expected);
  });
});
