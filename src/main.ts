import { start } from './bootstrap/start.ts';
import './style.css';

const root = document.getElementById('app');
if (!(root instanceof HTMLElement)) throw new Error('Application root is missing');
start(root);
