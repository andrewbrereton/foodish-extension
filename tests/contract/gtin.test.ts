import { describe, expect, it } from 'vitest';
import { isValidGtin, toGtin14 } from '../../src/contract';

describe('isValidGtin', () => {
  it.each([
    ['96385074', 'GTIN-8'],
    ['036000291452', 'GTIN-12 (UPC-A)'],
    ['4006381333931', 'GTIN-13'],
    ['9300000000002', 'GTIN-13, GS1 Australia prefix'],
    ['10614141000415', 'GTIN-14'],
    ['00000000', 'all zeros'],
  ])('accepts %s (%s)', (gtin) => {
    expect(isValidGtin(gtin)).toBe(true);
  });

  it.each([
    ['4006381333932', 'wrong check digit'],
    ['036000291453', 'wrong check digit, GTIN-12'],
    ['96385075', 'wrong check digit, GTIN-8'],
    ['10614141000416', 'wrong check digit, GTIN-14'],
    ['400638133393', 'GTIN-13 with a digit missing'],
    ['1234567', 'too short'],
    ['123456789', '9 digits'],
    ['123456789012345', 'too long'],
    [' 4006381333931', 'leading space'],
    ['400638133393a', 'non-digit'],
    ['', 'empty'],
  ])('rejects %j (%s)', (gtin) => {
    expect(isValidGtin(gtin)).toBe(false);
  });
});

describe('toGtin14', () => {
  it.each([
    ['9300633627164', '09300633627164'],
    ['19361485000878', '19361485000878'],
    ['96385074', '00000096385074'],
    ['036000291452', '00036000291452'],
    ['9300633627165', null],
    ['', null],
  ])('%j → %j', (input, expected) => {
    expect(toGtin14(input)).toBe(expected);
  });

  it('keeps the indicator digit: a GTIN-14 with indicator 1 is not its EAN-13', () => {
    // Woolworths 6094113 publishes 19361485000878; the base EAN-13 would be 9361485000871.
    expect(toGtin14('19361485000878')).not.toBe(toGtin14('9361485000871'));
  });
});
