import { describe, expect, it } from 'vitest';
import bundledRules from '../../data/extract-rules.json';
import {
  CONTRACT_VERSION,
  Confirmation,
  Contribution,
  ContributionTooLargeError,
  Delta,
  ExtractedProduct,
  FailureReport,
  listingKey,
  MAX_CONTRIBUTION_BYTES,
  Manifest,
  parseContributionBody,
  RulesVersion,
  Snapshot,
  SnapshotRecord,
  serializeContribution,
  utf8ByteLength,
} from '../../src/contract';
import vectors from '../fixtures/hash/vectors.json';

const product = (): ExtractedProduct =>
  structuredClone(ExtractedProduct.parse(vectors.cases[0]?.input));
const hash = 'a'.repeat(64);
const token = 'abcdefghijklmnopqrstuvwxyz0123456789_-ABCDE';

const contribution = (): Contribution => ({
  contractVersion: CONTRACT_VERSION,
  token,
  product: product(),
  contentHash: hash,
  extVersion: '0.1.0',
  rulesVersion: '2026-11-30.1',
});

const manifest = () => ({
  contractVersion: 1,
  snapshot: {
    version: 42,
    url: 'https://r2.example.invalid/snapshot-42.json.gz',
    sha256: hash,
    bytes: 123456,
    records: 789,
  },
  deltas: [{ from: 41, to: 42, url: 'https://r2.example.invalid/delta-41-42.json', sha256: hash }],
  dailySalt: 'c2FsdHNhbHRzYWx0c2FsdA==',
  saltDay: '2026-11-30',
  rules: { version: '2026-11-30.1', url: 'https://r2.example.invalid/rules.json', sha256: hash },
  generatedAt: '2026-11-29T14:00:00Z',
});

const record = () => {
  const { retailer, retailerSku, gtin, extractedAt, ...rest } = product();
  return {
    key: listingKey(retailer, retailerSku),
    gtin: gtin ?? null,
    contentHash: hash,
    versionId: 'v_01HZX',
    status: 'confirmed' as const,
    confirmedAt: '2026-11-28T00:00:00Z',
    ...rest,
  };
};

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(schema.safeParse(v).success).toBe(true);
const bad = (schema: { safeParse: (v: unknown) => { success: boolean } }, v: unknown) =>
  expect(schema.safeParse(v).success).toBe(false);

describe('ExtractedProduct', () => {
  it('accepts a full product', () => ok(ExtractedProduct, product()));

  it('accepts minimal optional data', () => {
    const p = product();
    delete p.gtin;
    delete p.categoryPath;
    delete p.nutrition.per100.dietaryFibreG;
    ok(ExtractedProduct, {
      ...p,
      brand: null,
      packSize: null,
      servingSize: null,
      ingredientsRaw: null,
      ingredientsIsImage: true,
      hsr: null,
      nutrition: { ...p.nutrition, perServe: null },
    });
  });

  it.each([0.5, 1, 3.5, 5])('accepts HSR %d', (hsr) => ok(ExtractedProduct, { ...product(), hsr }));

  it.each<[string, (p: Record<string, unknown> & ExtractedProduct) => void]>([
    ['unknown top-level key', (p) => (p.price = 3.5)],
    ['unknown nested key', (p) => Object.assign(p.nutrition.per100, { salt: 1 })],
    ['unknown retailer', (p) => Object.assign(p, { retailer: 'aldi' })],
    ['bad GTIN check digit', (p) => (p.gtin = '9300000000008')],
    ['GTIN with spaces', (p) => (p.gtin = '930 0000 000002')],
    ['HSR 0', (p) => (p.hsr = 0)],
    ['HSR 3.3', (p) => (p.hsr = 3.3)],
    ['HSR 5.5', (p) => (p.hsr = 5.5)],
    ['negative nutrient', (p) => (p.nutrition.per100.sugarsG = -1)],
    ['NaN nutrient', (p) => (p.nutrition.per100.sugarsG = Number.NaN)],
    ['nutrient as string', (p) => Object.assign(p.nutrition.per100, { sugarsG: '3.4' })],
    ['missing sodium', (p) => Object.assign(p.nutrition.per100, { sodiumMg: undefined })],
    ['bad basis', (p) => Object.assign(p.nutrition, { basis: 'serve' })],
    ['bad unit', (p) => Object.assign(p, { packSize: { value: 1, unit: 'lb' } })],
    ['zero pack size', (p) => (p.packSize = { value: 0, unit: 'g' })],
    ['missing ingredientsIsImage', (p) => Object.assign(p, { ingredientsIsImage: undefined })],
    ['ingredients too long', (p) => (p.ingredientsRaw = 'a'.repeat(8001))],
    ['empty allergen', (p) => (p.allergens.contains = [''])],
    ['empty name', (p) => (p.name = '')],
    ['SKU with a colon', (p) => (p.retailerSku = 'a:b')],
    ['extractedAt not ISO', (p) => (p.extractedAt = '30/11/2026')],
  ])('rejects %s', (_, mutate) => {
    const p = product() as Record<string, unknown> & ExtractedProduct;
    mutate(p);
    bad(ExtractedProduct, p);
  });
});

describe('Contribution', () => {
  it('accepts a valid contribution', () => ok(Contribution, contribution()));
  it('rejects unknown keys', () => bad(Contribution, { ...contribution(), installId: 'x' }));
  it('rejects a contract version the server does not know', () =>
    bad(Contribution, { ...contribution(), contractVersion: CONTRACT_VERSION + 1 }));
  it('rejects contract version 0', () =>
    bad(Contribution, { ...contribution(), contractVersion: 0 }));
  it('rejects an uppercase hash', () =>
    bad(Contribution, { ...contribution(), contentHash: 'A'.repeat(64) }));
  it('rejects a short token', () => bad(Contribution, { ...contribution(), token: 'abc' }));
  it('rejects a bad extVersion', () =>
    bad(Contribution, { ...contribution(), extVersion: '1.0.0-beta' }));
  it('rejects an invalid nested product', () =>
    bad(Contribution, { ...contribution(), product: { ...product(), hsr: 7 } }));
});

describe('Confirmation', () => {
  const c = {
    contractVersion: 1,
    token,
    versionId: 'v_01HZX',
    contentHash: hash,
    verdict: 'match',
  };
  it('accepts match and differ', () => {
    ok(Confirmation, c);
    ok(Confirmation, { ...c, verdict: 'differ' });
  });
  it('rejects another verdict', () => bad(Confirmation, { ...c, verdict: 'maybe' }));
  it('rejects unknown keys', () => bad(Confirmation, { ...c, product: product() }));
  it('rejects a missing versionId', () => bad(Confirmation, { ...c, versionId: undefined }));
});

describe('FailureReport', () => {
  const r = {
    contractVersion: 1,
    retailer: 'woolworths',
    pageType: 'product',
    field: 'ingredients',
    rulesVersion: '2026-11-30.1',
    extVersion: '0.1.0',
    count: 3,
  };
  it('accepts a valid report', () => ok(FailureReport, r));
  it('rejects a free-text field', () => bad(FailureReport, { ...r, field: 'https://…/product/x' }));
  it('rejects an unknown page type', () => bad(FailureReport, { ...r, pageType: 'search' }));
  it('rejects count 0', () => bad(FailureReport, { ...r, count: 0 }));
  it('rejects a fractional count', () => bad(FailureReport, { ...r, count: 1.5 }));
  it('rejects a token (reports are anonymous)', () => bad(FailureReport, { ...r, token }));
  it('accepts "unknown" as the rules version (rules not loaded)', () =>
    ok(FailureReport, { ...r, rulesVersion: 'unknown' }));
});

describe('RulesVersion (#64)', () => {
  it.each(['2026-12-01.3', '2026-12-01', '2026-01-31.999', 'unknown'])('accepts %s', (v) =>
    ok(RulesVersion, v),
  );
  it.each([
    '',
    '0.1.0-placeholder',
    '2026-12-01.1234',
    '2026-13-01.1',
    '2026-12-00.1',
    '2026-12-1.1',
    ' 2026-12-01.1',
    '2026-12-01.1\n',
    'none',
    'x'.repeat(33),
  ])('rejects %j', (v) => bad(RulesVersion, v));
  it('is enforced on Contribution and FailureReport', () => {
    bad(Contribution, { ...contribution(), rulesVersion: 'free text' });
    bad(FailureReport, {
      contractVersion: 1,
      retailer: 'coles',
      pageType: 'product',
      field: 'gtin',
      rulesVersion: 'free text',
      extVersion: '1.0.0',
      count: 1,
    });
  });
  it('the bundled extract-rules.json uses the format', () =>
    ok(RulesVersion, bundledRules.rulesVersion));
  it('stays lenient on the manifest, which the client reads', () => {
    const m = manifest();
    m.rules.version = 'v2-some-future-format';
    ok(Manifest, m);
  });
});

describe('Manifest', () => {
  it('accepts a valid manifest', () => ok(Manifest, manifest()));
  it('keeps unknown keys at every level (forward compatible)', () => {
    const m = { ...manifest(), newTopLevel: true };
    Object.assign(m.snapshot, { compression: 'gzip' });
    const parsed = Manifest.parse(m) as Record<string, unknown>;
    expect(parsed.newTopLevel).toBe(true);
    expect((parsed.snapshot as Record<string, unknown>).compression).toBe('gzip');
  });
  it('accepts a newer contract version', () => ok(Manifest, { ...manifest(), contractVersion: 9 }));
  it('rejects plain http URLs', () => {
    const m = manifest();
    m.snapshot.url = 'http://r2.example.invalid/snapshot.json';
    bad(Manifest, m);
  });
  it('rejects a salt that is not base64', () =>
    bad(Manifest, { ...manifest(), dailySalt: 'not base64!' }));
  it('rejects a bad saltDay', () => bad(Manifest, { ...manifest(), saltDay: '30-11-2026' }));
  it('rejects a bad checksum', () => {
    const m = manifest();
    m.rules.sha256 = 'abc';
    bad(Manifest, m);
  });
});

describe('SnapshotRecord, Snapshot and Delta', () => {
  it('accepts a record and keeps unknown keys', () => {
    const parsed = SnapshotRecord.parse({ ...record(), novaHint: 4 }) as Record<string, unknown>;
    expect(parsed.novaHint).toBe(4);
  });
  it('accepts a listing key for a retailer added later', () =>
    ok(SnapshotRecord, { ...record(), key: 'aldi:123' }));
  it.each(['coles', 'coles:', 'Coles:1', 'coles:1 2', 'coles:1:2'])('rejects key %j', (key) =>
    bad(SnapshotRecord, { ...record(), key }),
  );
  it('rejects an unknown status', () => bad(SnapshotRecord, { ...record(), status: 'retired' }));
  it('accepts a null gtin and null confirmedAt', () =>
    ok(SnapshotRecord, { ...record(), gtin: null, status: 'pending', confirmedAt: null }));

  it('accepts a snapshot', () =>
    ok(Snapshot, {
      contractVersion: 1,
      version: 42,
      generatedAt: '2026-11-29T14:00:00Z',
      records: [record()],
    }));

  it('accepts a delta', () =>
    ok(Delta, {
      contractVersion: 1,
      from: 41,
      to: 42,
      upserts: [record()],
      removes: ['coles:999'],
    }));
  it('rejects a delta with a bad remove key', () =>
    bad(Delta, { contractVersion: 1, from: 41, to: 42, upserts: [], removes: ['999'] }));
});

describe('serializeContribution', () => {
  it('returns JSON that round-trips', () => {
    const c = contribution();
    const json = serializeContribution(c);
    expect(Contribution.parse(JSON.parse(json))).toEqual(c);
  });

  it('rejects an invalid contribution', () => {
    expect(() => serializeContribution({ ...contribution(), contentHash: 'x' })).toThrow();
  });

  it('enforces the size limit in UTF-8 bytes, not characters', () => {
    const c = contribution();
    // 7000 two-byte characters: 14000 bytes, under the limit.
    c.product.ingredientsRaw = '\u00e9'.repeat(7000);
    c.product.allergens.contains = Array.from({ length: 50 }, () => 'x'.repeat(10));
    expect(() => serializeContribution(c)).not.toThrow();
    // 8000 characters passes the schema, but at 3 bytes each it is 24000 bytes.
    c.product.ingredientsRaw = '\u4e2d'.repeat(8000);
    expect(() => serializeContribution(c)).toThrow(ContributionTooLargeError);
  });

  it('accepts exactly MAX_CONTRIBUTION_BYTES and rejects one byte more', () => {
    const c = contribution();
    c.product.ingredientsRaw = '';
    const baseBytes = utf8ByteLength(serializeContribution(c));
    const fill = MAX_CONTRIBUTION_BYTES - baseBytes; // ASCII: 1 byte per character
    const twoByte = Math.floor(fill / 2);
    c.product.ingredientsRaw = '\u00e9'.repeat(twoByte) + 'a'.repeat(fill - twoByte * 2);
    expect(utf8ByteLength(serializeContribution(c))).toBe(MAX_CONTRIBUTION_BYTES);
    c.product.ingredientsRaw += 'a';
    const err = (() => {
      try {
        serializeContribution(c);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(ContributionTooLargeError);
    expect((err as ContributionTooLargeError).bytes).toBe(MAX_CONTRIBUTION_BYTES + 1);
  });
});

describe('parseContributionBody', () => {
  it('parses what serializeContribution produces', () => {
    const c = contribution();
    expect(parseContributionBody(serializeContribution(c))).toEqual(c);
  });
  it('rejects an oversized body before parsing it', () => {
    expect(() => parseContributionBody(' '.repeat(MAX_CONTRIBUTION_BYTES + 1))).toThrow(
      ContributionTooLargeError,
    );
  });
  it('rejects unknown keys', () => {
    expect(() =>
      parseContributionBody(JSON.stringify({ ...contribution(), installId: 'x' })),
    ).toThrow();
  });
});
