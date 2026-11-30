import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { migrateSettings, SETTINGS_VERSION, withDefaults } from '../../src/score';
import { loadSettings, SETTINGS_STORAGE_KEY, saveSettings } from '../../src/store/settings';

const KEY = SETTINGS_STORAGE_KEY.replace(/^local:/, '');

describe('migrateSettings', () => {
  it('returns current settings unchanged', () => {
    const s = withDefaults({ amberLevel: 1, watchlist: ['102'] });
    expect(migrateSettings(s)).toEqual(s);
  });

  it('gives defaults for nothing stored or a non-object', () => {
    for (const v of [undefined, null, 'x', 3, ['102']])
      expect(migrateSettings(v)).toEqual(withDefaults());
  });

  it('keeps every valid field from a newer version and drops unknown fields', () => {
    const stored = {
      version: SETTINGS_VERSION + 1,
      amberLevel: 1,
      redLevel: 2,
      nova4IsAmber: false,
      watchlist: ['102', 'E211'],
      somethingNew: { a: 1 },
    };
    expect(migrateSettings(stored)).toEqual({
      version: SETTINGS_VERSION,
      amberLevel: 1,
      redLevel: 2,
      nova4IsAmber: false,
      watchlist: ['102', 'E211'],
    });
  });

  it('migrates an older or unversioned value, defaulting only the invalid fields', () => {
    expect(migrateSettings({ version: 0, amberLevel: 7, nova4IsAmber: false })).toEqual(
      withDefaults({ nova4IsAmber: false }),
    );
    expect(migrateSettings({ watchlist: ['102', '', 5, 'E102', ' 211 '] })).toEqual(
      withDefaults({ watchlist: ['102', '211'] }),
    );
  });
});

describe('settings storage', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('saves to storage.local under the namespaced key and loads them back', async () => {
    expect(KEY).toBe('foodish:score:settings');
    const s = withDefaults({ redLevel: 2, nova4IsAmber: false, watchlist: ['220', '471'] });
    await saveSettings(s);
    expect((await fakeBrowser.storage.local.get(KEY))[KEY]).toEqual(s);
    expect(await fakeBrowser.storage.sync.get(null)).toEqual({});
    expect(await loadSettings()).toEqual(s);
  });

  it('loads settings saved under another version through the migration', async () => {
    await fakeBrowser.storage.local.set({
      [KEY]: { version: 99, amberLevel: 3, redLevel: 3, watchlist: ['102'] },
    });
    expect(await loadSettings()).toEqual(
      withDefaults({ amberLevel: 3, redLevel: 3, watchlist: ['102'] }),
    );
  });

  it('refuses to save invalid settings', async () => {
    await expect(saveSettings({ ...withDefaults(), amberLevel: 5 } as never)).rejects.toThrow();
    expect((await fakeBrowser.storage.local.get(KEY))[KEY]).toBeUndefined();
  });
});
