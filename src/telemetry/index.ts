export {
  canSendTelemetry,
  getSendErrorCounts,
  setSendErrorCounts,
  TELEMETRY_DATA_PERMISSION,
} from './consent';
export {
  buildPayload,
  createFailureTelemetry,
  FAILURES_ENDPOINT,
  type FailureEvent,
  MAX_REPORTS_PER_FLUSH,
} from './failures';
export { REPORT_FAILURE_MESSAGE, reportFailure } from './report';
