/**
 * The contribution setting (decided in #18): whether to send new or changed product data and
 * confirmations. On by default; the install-time consent screen (#19) explains it and lets the
 * user turn it off, and the popup will let them change it later (#22). The sender (#17) must
 * check it before every contribution or confirmation.
 */
import { storage } from 'wxt/utils/storage';

/** storage.local key for the contribution setting. */
export const CONTRIBUTE_STORAGE_KEY = 'local:foodish:contribute:enabled';

const contributeItem = storage.defineItem<boolean>(CONTRIBUTE_STORAGE_KEY, { fallback: true });

/** Whether contribution is on. Defaults to true. */
export async function getContributeEnabled(): Promise<boolean> {
  return (await contributeItem.getValue()) !== false;
}

/** Turn contribution on or off. */
export function setContributeEnabled(value: boolean): Promise<void> {
  return contributeItem.setValue(value);
}
