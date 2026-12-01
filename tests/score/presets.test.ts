import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { additives } from '../../src/evidence';
import { mergeCodes, presets, resolvePresets } from '../../src/score/presets';
import { PresetsFileSchema } from '../../src/score/presets-schema';

const file = parse(readFileSync(new URL('../../data/presets.yaml', import.meta.url), 'utf8'));
const byId = (id: string) => presets.find((p) => p.id === id)?.codes;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

describe('data/presets.yaml', () => {
  it('matches the schema', () => {
    const r = PresetsFileSchema.safeParse(file);
    expect(r.success, JSON.stringify(r.error?.issues)).toBe(true);
  });

  it('has the five presets from #22', () => {
    expect(presets.map((p) => p.id)).toEqual([
      'artificial-colours',
      'sulphites',
      'benzoates',
      'intense-sweeteners',
      'emulsifiers',
    ]);
    expect(byId('sulphites')).toEqual(range(220, 228));
    expect(byId('benzoates')).toEqual(range(210, 213));
    for (const code of byId('intense-sweeteners') ?? []) {
      expect(Number(code)).toBeGreaterThanOrEqual(950);
      expect(Number(code)).toBeLessThanOrEqual(969);
    }
    expect(byId('artificial-colours')).toEqual(
      expect.arrayContaining(['102', '110', '129', '133']),
    );
  });

  it('labels the colour preset by what it holds: synthetic dyes, no carotenoids (#61)', () => {
    expect(presets.find((p) => p.id === 'artificial-colours')?.name).toBe('Synthetic dyes');
    const colours = new Set(additives.filter((a) => a.class.includes('colour')).map((a) => a.ins));
    for (const code of byId('artificial-colours') ?? []) {
      expect(colours.has(code), code).toBe(true);
      // Carotenoids (160a to 161g) are a separate decision, not part of this preset.
      expect(code).not.toMatch(/^16[01]/);
    }
  });

  it('resolves the emulsifier preset from the evidence data', () => {
    const emulsifiers = additives.filter((a) => a.class.includes('emulsifier')).map((a) => a.ins);
    expect(emulsifiers.length).toBeGreaterThan(0);
    expect(byId('emulsifiers')).toEqual(emulsifiers);
  });

  it('lists every sulphite and benzoate in the evidence data', () => {
    // Match preservatives by name, not number, so a new sulphite or benzoate entry
    // outside the expected range fails here rather than being missed by the preset.
    // (Sulphite caramels, 150b and 150d, are colours, not sulphite preservatives.)
    const named = (re: RegExp) =>
      additives
        .filter((a) => a.class.includes('preservative') && a.names.some((n) => re.test(n)))
        .map((a) => a.ins);
    const sulphites = named(/sulph|sulfur|sulfit/i);
    const benzoates = named(/benzo/i);
    expect(sulphites).toEqual(['220', '221', '222', '223', '224', '225', '228']);
    expect(benzoates).toEqual(['210', '211', '212', '213']);
    expect(byId('sulphites')).toEqual(expect.arrayContaining(sulphites));
    expect(byId('benzoates')).toEqual(expect.arrayContaining(benzoates));
  });

  it('lists every intense sweetener in the evidence data', () => {
    const intense = additives
      .filter((a) => a.class.includes('intense sweetener'))
      .map((a) => a.ins);
    expect(intense).toEqual([
      '950',
      '951',
      '952',
      '954',
      '955',
      '956',
      '957',
      '960',
      '961',
      '962',
      '969',
    ]);
    expect(byId('intense-sweeteners')).toEqual(intense);
  });

  it('rejects malformed presets', () => {
    const bad = (preset: object) => PresetsFileSchema.safeParse({ presets: [preset] }).success;
    const ok = { id: 'x', name: 'X', description: 'X.' };
    expect(bad({ ...ok, codes: ['102'] })).toBe(true);
    expect(bad(ok)).toBe(false); // neither codes nor class
    expect(bad({ ...ok, codes: ['E102'] })).toBe(false);
    expect(bad({ ...ok, codes: ['102', '102'] })).toBe(false);
    expect(bad({ ...ok, class: 'mystery' })).toBe(false);
    expect(bad({ ...ok, id: 'Not Kebab', codes: ['102'] })).toBe(false);
    expect(bad({ ...ok, codes: ['102'], default: true })).toBe(false);
  });
});

describe('applying a preset', () => {
  it('adds only codes not already on the list, keeping the list order', () => {
    expect(mergeCodes(['E211', '102'], ['210', '211', '212'])).toEqual([
      'E211',
      '102',
      '210',
      '212',
    ]);
    expect(mergeCodes([], [])).toEqual([]);
  });

  it('merges listed codes with class members without duplicates', () => {
    const [p] = resolvePresets(
      { presets: [{ id: 'e', name: 'E', description: 'E.', codes: ['322'], class: 'emulsifier' }] },
      additives,
    );
    expect(p?.codes[0]).toBe('322');
    expect(p?.codes.filter((c) => c === '322')).toHaveLength(1);
  });
});
