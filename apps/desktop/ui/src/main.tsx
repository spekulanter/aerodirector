import { createRoot } from 'react-dom/client';
import { isTauriEnvironment } from './env.ts';

const root = createRoot(document.getElementById('root')!);

// The old interface stays reachable until the new one has proved itself.
const LOOK = 'aerodirector.look';
const chosen = () => {
  const asked = new URLSearchParams(window.location.search);
  if (asked.has('stary')) return 'old';
  if (asked.has('novy')) return 'new';
  return localStorage.getItem(LOOK) === 'old' ? 'old' : 'new';
};
const choose = (look: 'old' | 'new') => {
  localStorage.setItem(LOOK, look);
  window.location.replace(window.location.pathname);
};

if (chosen() === 'old') {
  void Promise.all([import('./App.tsx'), import('./components/SessionTimer.tsx'), import('./storageCalcBootstrap.tsx'), import('../style.css')]).then(
    ([{ App }, { SessionTimer }]) =>
      root.render(
        <>
          <App />
          <SessionTimer />
          <button type="button" className="new-look" onClick={() => choose('new')}>
            Nový vzhľad
          </button>
        </>,
      ),
  );
} else {
  void import('./shell/NextApp.tsx').then(async ({ NextApp }) => {
    root.render(<NextApp engine={null} />);
    const engine = isTauriEnvironment()
      ? (await import('./shell/app.ts')).appEngine
      : await import('./shell/demo.ts').then(async ({ demoEngine, loadDemo }) => demoEngine(await loadDemo()));
    root.render(<NextApp engine={engine} onOldLook={() => choose('old')} />);
  });
}
