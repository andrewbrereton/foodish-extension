import { setupSnapshotSync } from '@/src/store/background';
import { setupFailureTelemetry } from '@/src/telemetry/background';

export default defineBackground(() => {
  console.info('[foodish] background started', { id: browser.runtime.id });
  setupFailureTelemetry();
  setupSnapshotSync();
});
