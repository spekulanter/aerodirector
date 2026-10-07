import { useState } from 'react';
import { Home } from './screens/Home';
import { Import } from './screens/Import';
import { Studio } from './screens/Studio';
import { OneTap } from './screens/OneTap';
import { QuickAdjust } from './screens/QuickAdjust';

export type Screen = 'Home' | 'Import' | 'Studio' | 'OneTap' | 'QuickAdjust';

export function App() {
  const [screen, setScreen] = useState<Screen>('Home');
  const [saveState, setSaveState] = useState('Saved');
  return (
    <div className="AppShell">
      <div className="TopBar">
        <div className="TopBar-title">AeroDirector Project</div>
        <div className="TopBar-status">{saveState}</div>
      </div>
      <div className="Screen">
        {screen === 'Home' && <Home setScreen={setScreen} />}
        {screen === 'Import' && <Import setScreen={setScreen} />}
        {screen === 'Studio' && <Studio setScreen={setScreen} setSaveState={setSaveState} />}
        {screen === 'OneTap' && <OneTap setScreen={setScreen} />}
        {screen === 'QuickAdjust' && <QuickAdjust setScreen={setScreen} />}
      </div>
    </div>
  );
}
