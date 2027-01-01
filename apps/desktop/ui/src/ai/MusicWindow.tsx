import { Window } from '../ui/Window.tsx';
import { MusicForm } from './MusicForm.tsx';
import type { MusicOrder } from './MusicForm.tsx';

/** Order a new track where the library is not at hand: in the quick mode, for
 * one part of the music, or another take of a track. */
export function MusicWindow({ order, onClose }: { order: MusicOrder; onClose: () => void }) {
  return (
    <Window
      className="compose"
      title={order.fit ? 'Tá istá hudba na mieru' : order.like ? 'Iná verzia skladby' : order.part ? 'Nová hudba do úseku' : 'Nová hudba'}
      about={order.fit ? 'Rovnaká melódia, nástroje aj nálada, len v dĺžke, akú má film teraz. Terajšia skladba ostane v zozname.' : 'Vyber, čo chceš. Čo nevyberieš, to ostane na skladateľovi.'}
      onClose={onClose}
    >
      <MusicForm order={order} wide onOrdered={onClose} />
    </Window>
  );
}
