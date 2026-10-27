import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SessionTimer } from './components/SessionTimer';
import '../style.css';

createRoot(document.getElementById('root')!).render(
  <>
    <App />
    <SessionTimer />
  </>,
);
