import React from 'react';
import { createRoot } from 'react-dom/client';
import { StorageCalculatorWidget } from './components/StorageCalculatorWidget';

const mount = document.getElementById('storage-calc-root');
if (mount) {
  createRoot(mount).render(<StorageCalculatorWidget />);
}
