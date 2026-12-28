import { createRoot } from 'react-dom/client';
import { App } from './App';
import { SessionTimer } from './components/SessionTimer';

const root = createRoot(document.getElementById('root')!);
// The new interface, for looking at it before it takes over: `?novy`.
if (new URLSearchParams(window.location.search).has('novy')) {
  void import('./shell/NextApp.tsx').then(({ NextApp }) => root.render(<NextApp />));
} else {
  void import('../style.css').then(() =>
    root.render(
      <>
        <App />
        <SessionTimer />
      </>,
    ),
  );
}
