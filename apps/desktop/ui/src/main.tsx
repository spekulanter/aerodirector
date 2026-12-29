import { createRoot } from 'react-dom/client';
import { isTauriEnvironment } from './env.ts';

const root = createRoot(document.getElementById('root')!);

// The interface before the rebuild. The app offers it nowhere any more; it is
// only a source to look into until its code is removed.
const old = new URLSearchParams(window.location.search).has('stary');

if (old) {
  void Promise.all([import('./App.tsx'), import('./components/SessionTimer.tsx'), import('./storageCalcBootstrap.tsx'), import('../style.css')]).then(
    ([{ App }, { SessionTimer }]) =>
      root.render(
        <>
          <App />
          <SessionTimer />
        </>,
      ),
  );
} else {
  void import('./shell/NextApp.tsx').then(async ({ NextApp }) => {
    root.render(<NextApp engine={null} />);
    const engine = isTauriEnvironment()
      ? (await import('./shell/app.ts')).appEngine
      : await import('./shell/demo.ts').then(async ({ demoEngine, loadDemo }) => demoEngine(await loadDemo()));
    root.render(<NextApp engine={engine} />);
  });
}
