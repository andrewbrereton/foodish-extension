import { render } from 'preact';

function Popup() {
  return (
    <main>
      <h1>Foodish</h1>
      <p>Settings, watch-lists and sync status will appear here.</p>
    </main>
  );
}

const app = document.getElementById('app');
if (app) render(<Popup />, app);
