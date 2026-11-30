import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { getSyncStatus, type SyncStatus } from '@/src/store';

function formatTime(iso: string): string {
  return new Date(iso).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' });
}

function SyncLine() {
  const [status, setStatus] = useState<SyncStatus | null | 'error'>(null);
  useEffect(() => {
    getSyncStatus().then(setStatus, () => setStatus('error'));
  }, []);

  if (status === null) return <p>Checking the product data…</p>;
  if (status === 'error') return <p>Sync status is unavailable.</p>;
  if (!status.lastSyncAt) return <p>Product data has not been downloaded yet.</p>;
  return (
    <p>
      Product data last updated {formatTime(status.lastSyncAt)} (
      {status.records.toLocaleString('en-AU')} products).
    </p>
  );
}

function Popup() {
  return (
    <main>
      <h1>Foodish</h1>
      <SyncLine />
      <p>Settings and watch-lists will appear here.</p>
    </main>
  );
}

const app = document.getElementById('app');
if (app) render(<Popup />, app);
