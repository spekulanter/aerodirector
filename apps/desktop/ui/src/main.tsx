import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SessionTimer } from './components/SessionTimer';
import '../style.css';

createRoot(document.getElementById('root')!).render(<App />);

const sessionTimerRoot = document.createElement('div');
sessionTimerRoot.id = 'session-timer-root';
document.body.appendChild(sessionTimerRoot);
createRoot(sessionTimerRoot).render(<SessionTimer />);
