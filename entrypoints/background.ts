import { setupContribution } from '@/src/contribute/background';
import { setupOnboarding } from '@/src/onboarding/background';
import { setupSnapshotSync } from '@/src/store/background';
import { setupFailureTelemetry } from '@/src/telemetry/background';

export default defineBackground(() => {
  console.info('[foodish] background started', { id: browser.runtime.id });
  setupOnboarding();
  setupFailureTelemetry();
  setupSnapshotSync();
  setupContribution();
});
