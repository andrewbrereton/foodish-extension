/**
 * Scoring settings (thresholds and watch-list) in storage.local. Never storage.sync: that
 * uploads to the browser vendor, and settings never leave the device. The popup (#22) writes
 * them; the product panel and the list-page tile badges read them.
 */
import { storage } from 'wxt/utils/storage';
import { migrateSettings, type ScoreSettings, ScoreSettingsSchema } from '@/src/score';

export const SETTINGS_STORAGE_KEY = 'local:foodish:score:settings';

/**
 * The stored settings, migrated to the current version if they were saved under another one
 * (see migrateSettings). Defaults when nothing is stored or storage is unavailable.
 */
export async function loadSettings(): Promise<ScoreSettings> {
  try {
    return migrateSettings(await storage.getItem(SETTINGS_STORAGE_KEY));
  } catch {
    return migrateSettings(null);
  }
}

/** Save settings. Throws if they don't match the current schema. */
export async function saveSettings(settings: ScoreSettings): Promise<void> {
  await storage.setItem(SETTINGS_STORAGE_KEY, ScoreSettingsSchema.parse(settings));
}
