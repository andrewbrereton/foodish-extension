import { describe, expect, it } from 'vitest';
import bundled from '../../data/extract-rules.json';
import { ExtractRules, parsePath } from '../../src/extract/rules-schema';

describe('parsePath', () => {
  it.each([
    ['name', ['name']],
    ['offers.price', ['offers', 'price']],
    ['offers[0].price', ['offers', 0, 'price']],
    ['items[*].sku', ['items', '*', 'sku']],
    ['["@graph"][1]["a.b"]', ['@graph', 1, 'a.b']],
    ['@type', ['@type']],
    ['a[0][1]', ['a', 0, 1]],
    [
      'additionalInfo[title=Ingredients].description',
      ['additionalInfo', { key: 'title', value: 'Ingredients' }, 'description'],
    ],
    ['a[name=Fat - Total]', ['a', { key: 'name', value: 'Fat - Total' }]],
  ])('%s', (path, expected) => {
    expect(parsePath(path)).toEqual(expected);
  });

  it.each([
    '',
    '.a',
    'a.',
    'a..b',
    'a[*].b[*]',
    'a[?(@.x)]',
    'a[-1]',
    'a[0:2]',
    'a b',
    'a()',
    'a[*',
    "a['b']",
    'a[title="x"]',
    'a[title=]',
    'a[=x]',
    'a[title!=x]',
    'a[title~=x]',
    'a[title=x]y]',
    'a[title=$x]',
    'a[a.b=x]',
  ])('rejects %j', (path) => {
    expect(parsePath(path)).toBeNull();
  });
});

const base = (alt: unknown, page = 'product') => ({
  formatVersion: 1,
  rulesVersion: 't',
  retailers: {
    coles:
      page === 'product'
        ? { product: { fields: { name: [alt] } } }
        : { [page]: { items: [{ source: 'dom', selector: '.x' }], fields: { name: [alt] } } },
  },
});

describe('ExtractRules', () => {
  it('accepts the bundled rules', () => {
    expect(ExtractRules.safeParse(bundled).success).toBe(true);
  });

  it('applies defaults', () => {
    const r = ExtractRules.parse(base({ source: 'dom', selector: 'h1' }));
    expect(r.retailers.coles?.product?.fields.name?.[0]).toEqual({
      source: 'dom',
      selector: 'h1',
      read: 'text',
      all: false,
      post: [],
      verified: false,
    });
  });

  it.each([
    ['unknown source', { source: 'global', path: 'x' }],
    ['unknown post-processor', { source: 'jsonld', path: 'name', post: ['eval'] }],
    ['too many post-processors', { source: 'jsonld', path: 'name', post: Array(5).fill('trim') }],
    ['filter expression in path', { source: 'jsonld', path: 'a[?(@.b==1)]' }],
    ['two wildcards', { source: 'jsonld', path: 'a[*].b[*]' }],
    ['both script selectors', { source: 'script', scriptId: 'a', scriptType: 'x/y', path: 'a' }],
    ['no script selector', { source: 'script', path: 'a' }],
    ['script id with quotes', { source: 'script', scriptId: 'a"]', path: 'a' }],
    ['event-handler attribute', { source: 'dom', selector: 'a', read: { attr: 'onclick' } }],
    ['unknown key', { source: 'dom', selector: 'a', transform: 'x => x' }],
    ['empty selector', { source: 'dom', selector: '' }],
  ])('rejects %s', (_, alt) => {
    expect(ExtractRules.safeParse(base(alt)).success).toBe(false);
  });

  it('accepts scriptIdentity on product pages only, with exactly one script selector', () => {
    const withIdentity = (identity: unknown) => ({
      formatVersion: 1,
      rulesVersion: 't',
      retailers: {
        coles: {
          product: {
            scriptIdentity: identity,
            fields: { name: [{ source: 'jsonld', path: 'name' }] },
          },
        },
      },
    });
    expect(
      ExtractRules.safeParse(withIdentity([{ scriptId: '__NEXT_DATA__', path: 'a.id' }])).success,
    ).toBe(true);
    for (const bad of [
      [],
      [{ path: 'a.id' }],
      [{ scriptId: 'x', scriptType: 'a/b', path: 'a' }],
      [{ scriptId: 'x', path: 'a[?(@.x)]' }],
      [{ scriptId: 'x', path: 'a', extra: 1 }],
    ]) {
      expect(ExtractRules.safeParse(withIdentity(bad)).success).toBe(false);
    }
  });

  it('rejects non-DOM alternatives inside list and cart items', () => {
    expect(ExtractRules.safeParse(base({ source: 'dom', selector: 'h2' }, 'list')).success).toBe(
      true,
    );
    expect(ExtractRules.safeParse(base({ source: 'jsonld', path: 'name' }, 'cart')).success).toBe(
      false,
    );
  });

  it('rejects unknown fields, retailers, page types and format versions', () => {
    const alt = [{ source: 'dom', selector: 'h1' }];
    const bad = [
      { formatVersion: 2, rulesVersion: 't', retailers: {} },
      { formatVersion: 1, rulesVersion: '', retailers: {} },
      { formatVersion: 1, rulesVersion: 't', retailers: { aldi: {} } },
      { formatVersion: 1, rulesVersion: 't', retailers: { coles: { search: {} } } },
      {
        formatVersion: 1,
        rulesVersion: 't',
        retailers: { coles: { product: { fields: { x: alt } } } },
      },
      {
        formatVersion: 1,
        rulesVersion: 't',
        retailers: { coles: { product: { fields: { name: [] } } } },
      },
    ];
    for (const b of bad) expect(ExtractRules.safeParse(b).success).toBe(false);
  });
});
