import { setupContribution } from '@/src/contribute/background';
import { setupOnboarding } from '@/src/onboarding/background';
import { setupSnapshotSync } from '@/src/store/background';
import { setupFailureTelemetry } from '@/src/telemetry/background';

export default defineBackground(() => {
  console.info('[foodish] background started', { id: browser.runtime.id });
  setupOnboarding();
  setupFailureTelemetry();
  const sync = setupSnapshotSync();
  // A manifest from an earlier AEST day blocks contributions until a sync brings today's.
  setupContribution({ requestSync: () => void sync.run() });
});
