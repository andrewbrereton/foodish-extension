import { render } from 'preact';
import { Popup } from '@/src/popup/Popup';
import './style.css';

const inTab = new URLSearchParams(location.search).has('tab');
const app = document.getElementById('app');
if (app) render(<Popup browser={import.meta.env.BROWSER} inTab={inTab} />, app);
