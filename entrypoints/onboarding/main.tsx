import { render } from 'preact';
import { Onboarding } from '@/src/onboarding/Onboarding';
import './style.css';

const app = document.getElementById('app');
if (app) render(<Onboarding browser={import.meta.env.BROWSER} />, app);
