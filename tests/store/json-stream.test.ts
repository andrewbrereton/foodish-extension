import { describe, expect, it } from 'vitest';
import { JsonObjectStream, JsonStreamError } from '../../src/store/json-stream';

/** Feed `text` in chunks of `size` characters; return the fields and the streamed items. */
function split(text: string, size = text.length || 1) {
  const items: unknown[] = [];
  const stream = new JsonObjectStream('records', (item) => items.push(item));
  for (let i = 0; i < text.length; i += size) stream.push(text.slice(i, i + size));
  stream.end();
  return { fields: { ...stream.fields }, items, sawArray: stream.sawArray };
}

const tricky = [
  { key: 'a', s: 'brackets ] } [ { and "quotes" and \\ backslash' },
  { key: 'b', s: 'unicode é \u{1f600} \\u0041 \n\t' },
  'a string element',
  42,
  -1.5e3,
  true,
  null,
  [1, [2, [3]], {}],
  {},
];

describe('JsonObjectStream', () => {
  const doc = {
    contractVersion: 1,
    version: 7,
    generatedAt: '2026-11-30T00:00:00Z',
    records: tricky,
    after: { nested: [1, 2, { x: 'y' }] },
    flag: false,
  };

  it.each([1, 2, 3, 7, 64, 100_000])('splits the same way in chunks of %i', (size) => {
    for (const text of [JSON.stringify(doc), JSON.stringify(doc, null, 2)]) {
      const { fields, items, sawArray } = split(text, size);
      expect(items).toEqual(tricky);
      expect(sawArray).toBe(true);
      expect(fields).toEqual({
        contractVersion: 1,
        version: 7,
        generatedAt: '2026-11-30T00:00:00Z',
        after: doc.after,
        flag: false,
      });
    }
  });

  it('handles an empty array, an empty object, and a missing array', () => {
    expect(split('{"records":[],"version":1}')).toEqual({
      fields: { version: 1 },
      items: [],
      sawArray: true,
    });
    expect(split(' { } ')).toEqual({ fields: {}, items: [], sawArray: false });
    expect(split('{"version":1}').sawArray).toBe(false);
  });

  it('treats __proto__ as an ordinary key', () => {
    const { fields } = split('{"__proto__":{"polluted":true},"records":[]}');
    expect(Object.keys(fields)).toEqual(['__proto__']);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it.each([
    ['truncated in an element', '{"records":[{"a":1},{"b":'],
    ['truncated after the array', '{"records":[1,2]'],
    ['truncated in a primitive', '{"version":12'],
    ['empty input', ''],
    ['not an object', '[1,2,3]'],
    ['text after the end', '{"records":[]} x'],
    ['an invalid element', '{"records":[{"a":1},{a:2}]}'],
    ['an invalid field value', '{"version":01,"records":[]}'],
    ['records that is not an array', '{"records":{"a":1}}'],
    ['records twice', '{"records":[1],"records":[2]}'],
    ['a trailing comma in the array', '{"records":[1,]}'],
    ['a trailing comma in the object', '{"records":[1],}'],
    ['a key that is not a string', '{version:1}'],
    ['a missing colon', '{"version" 1}'],
  ])('rejects %s', (_label, text) => {
    expect(() => split(text, 3)).toThrow(JsonStreamError);
  });

  it('hands each element over as soon as it is complete', () => {
    const items: unknown[] = [];
    const stream = new JsonObjectStream('records', (item) => items.push(item));
    stream.push('{"records":[{"a":1},{"b"');
    expect(items).toEqual([{ a: 1 }]);
    stream.push(':2}');
    expect(items).toEqual([{ a: 1 }, { b: 2 }]);
    stream.push(']}');
    stream.end();
  });
});
