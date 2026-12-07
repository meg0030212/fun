import React from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles.css';
import App from './App';
import { initSync } from './sync/engine';
import { takeJoinLink } from './sync/link';
import { openJoin } from './components/SyncPanel';

// opened from the QR code on the computer: offer to join its Google Drive sync once sync has started up
const joinId = takeJoinLink();
void initSync().then(() => { if (joinId) openJoin(joinId); });
window.addEventListener('hashchange', () => { const id = takeJoinLink(); if (id) openJoin(id); });

createRoot(document.getElementById('root')!).render(<App />);
