import type { Screen } from '../App';
import { Button } from '../components/Button';

interface QuickAdjustProps {
  setScreen: (s: Screen) => void;
}

export function QuickAdjust({ setScreen }: QuickAdjustProps) {
  return (
    <div className="Home">
      <h2>Quick Adjust</h2>
      <div className="Home-actions">
        <Button onClick={() => setScreen('Studio')}>Back</Button>
      </div>
    </div>
  );
}
