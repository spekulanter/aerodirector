import type { Screen } from '../App';
import { Button } from '../components/Button';

interface OneTapProps {
  setScreen: (s: Screen) => void;
}

export function OneTap({ setScreen }: OneTapProps) {
  return (
    <div className="Home">
      <h2>One Tap</h2>
      <div className="Home-actions">
        <Button onClick={() => setScreen('Home')}>Back</Button>
      </div>
    </div>
  );
}
