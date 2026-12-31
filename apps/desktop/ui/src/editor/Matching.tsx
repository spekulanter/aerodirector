// Brings the colours of shots together: of the whole film, or around one shot.

import { useState } from 'react';
import { Blend } from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import { recolour } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { shotsText, troubleText } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';

/** `clip` is the chosen shot; without it the whole film is meant. */
export function Matching({ clip }: { clip?: string }) {
  const { film, video, shot, engine, desk, apply, say } = useFilm();
  const [busy, setBusy] = useState(false);
  const own = film.clips.filter((c) => video(c.video)?.role === 'footage');
  const at = own.findIndex((c) => c.id === clip);
  const before = own[at - 1];
  if (own.length < 2) return null;
  const match = async (clips: string[] | null, like: string | null) => {
    setBusy(true);
    try {
      await desk.flush();
      const found = await engine.matchColours(clips, like);
      // Which shot a clip shows is known only to the film on the screen.
      const place = film.clips.findIndex((c) => c.id === found.like);
      const from = film.clips[place]?.shot ?? null;
      const name = shot(from)?.subject || from;
      const n = found.changes.length;
      if (n === 0) say({ text: 'Tieto zábery už farebne k sebe ladia.' });
      else {
        apply('Zladiť farby', (f) => recolour(f, found.changes), { whole: true });
        say({ text: `${shotsText(n)} ${n > 1 && n < 5 ? 'majú' : 'má'} farby podľa záberu ${name || place + 1}.` });
      }
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
    }
    setBusy(false);
  };
  if (clip === undefined)
    return (
      <div className="matching">
        <Button disabled={busy} onClick={() => void match(null, null)}>
          <Blend /> {busy ? 'Porovnávam zábery…' : 'Zladiť farby záberov'}
        </Button>
        <p className="hint">Vyrovná jas a farby, keď sú zábery z rôznych dronov alebo z inej hodiny.</p>
      </div>
    );
  if (at < 0) return null;
  return (
    <div className="matching">
      {before && (
        <Button disabled={busy} onClick={() => void match([clip], before.id)}>
          <Blend /> {busy ? 'Porovnávam zábery…' : 'Zladiť s predošlým záberom'}
        </Button>
      )}
      <Button tone={before ? 'quiet' : 'plain'} disabled={busy} onClick={() => void match(null, clip)}>
        {!before && <Blend />} {busy && !before ? 'Porovnávam zábery…' : 'Ostatné zladiť s týmto'}
      </Button>
    </div>
  );
}
