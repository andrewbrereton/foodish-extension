/**
 * Consent gate for the anonymous extraction-failure counts (issue #46).
 *
 * Firefox: the counts are `technicalAndInteraction` data, declared as an optional
 * data_collection permission in the manifest. Firefox shows it as a toggle in the install
 * prompt, and the user can change it later in about:addons. We read the granted state from
 * `permissions.getAll()`, whose result has a `data_collection` array in Firefox 140+
 * (https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/).
 *
 * Chrome: a "Send anonymous error counts" setting in storage.local, on by default and
 * disclosed on the consent screen (#19). The popup toggle comes in #22.
 */
import { storage } from 'wxt/utils/storage';

/** The Firefox data_collection permission that covers failure counts. */
export const TELEMETRY_DATA_PERMISSION = 'technicalAndInteraction';

/** storage.local key for the Chrome "Send anonymous error counts" setting. */
export const SEND_ERROR_COUNTS_STORAGE_KEY = 'local:foodish:telemetry:sendErrorCounts';

const sendErrorCountsItem = storage.defineItem<boolean>(SEND_ERROR_COUNTS_STORAGE_KEY, {
  fallback: true,
});

/** Chrome setting: whether to send anonymous error counts. Defaults to true. */
export async function getSendErrorCounts(): Promise<boolean> {
  return (await sendErrorCountsItem.getValue()) !== false;
}

/** Chrome setting: turn anonymous error counts on or off. */
export function setSendErrorCounts(value: boolean): Promise<void> {
  return sendErrorCountsItem.setValue(value);
}

/** permissions.getAll() result, with Firefox's data_collection field. */
interface GrantedPermissions {
  data_collection?: string[];
}

export interface ConsentDeps {
  /** Target browser, as in import.meta.env.BROWSER. */
  browser: string;
  getAllPermissions: () => Promise<GrantedPermissions>;
  getSetting: () => Promise<boolean>;
}

/**
 * Build a canSendTelemetry() check. On Firefox, true only if the optional
 * technicalAndInteraction permission is granted; a missing data_collection key (no
 * built-in consent) or an error means no. Elsewhere, the stored setting; an error means no.
 */
export function createConsentCheck(deps: ConsentDeps): () => Promise<boolean> {
  return async () => {
    try {
      if (deps.browser === 'firefox') {
        const granted = await deps.getAllPermissions();
        return granted.data_collection?.includes(TELEMETRY_DATA_PERMISSION) === true;
      }
      return (await deps.getSetting()) === true;
    } catch {
      return false;
    }
  };
}

/** Whether the user has consented to sending anonymous failure counts. */
export const canSendTelemetry: () => Promise<boolean> = createConsentCheck({
  browser: import.meta.env.BROWSER,
  getAllPermissions: () => browser.permissions.getAll() as Promise<GrantedPermissions>,
  getSetting: getSendErrorCounts,
});
