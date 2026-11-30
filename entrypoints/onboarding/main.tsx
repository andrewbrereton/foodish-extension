import { render } from 'preact';

function Onboarding() {
  return (
    <main>
      <h1>Welcome to Foodish</h1>
      <p>The consent screen will appear here.</p>
    </main>
  );
}

const app = document.getElementById('app');
if (app) render(<Onboarding />, app);
