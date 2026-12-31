import { Fragment, useState } from 'react';
import { Check, Clapperboard, Download, FilePlus2, LoaderCircle, Pencil } from 'lucide-react';
import { byDrone } from '../film/drones.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { lookAtReady, NO_EDGE, readyPicture, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { milliseconds } from '../film/model.ts';
import type { Quality, Ready } from '../film/model.ts';
import { areMixed, hasSize, idOf, keyOf, megabytes, missingOf, SIZE_NAME } from '../film/sizes.ts';
import type { SizeFilter } from '../film/sizes.ts';
import type { Thing } from '../film/trial.ts';
import { troubleText } from '../i18n/sk.ts';
import { useThing } from '../ui/drag.tsx';
import { Button, IconButton, Segment } from '../ui/parts.tsx';
import { IntroWindow } from './IntroWindow.tsx';
import type { IntroWork } from './IntroWindow.tsx';

const FILTERS: { value: SizeFilter; text: string }[] = [
  { value: 'all', text: 'Všetky' },
  { value: '4k', text: '4K' },
  { value: '2k', text: '2K' },
];

function Card({
  one,
  used,
  busy,
  disabled,
  thing,
  onUse,
  onEdit,
}: {
  one: Ready;
  /** The size the film has it in. */
  used: Quality | null;
  busy: boolean;
  disabled: boolean;
  /** With the size to use, or the usual one. */
  thing: (size?: Quality) => Thing;
  /** Change the size of the one in the film. */
  onUse: (size: Quality) => void;
  onEdit: () => void;
}) {
  const { fetching } = useFilm();
  const handle = useThing();
  const comes = fetching.now !== null && idOf(fetching.now) === one.id;
  const percent = Math.floor((fetching.done / Math.max(1, fetching.bytes)) * 100);
  const text = comes
    ? `Sťahuje sa, ${percent} %`
    : busy
      ? 'Pripravuje…'
      : one.own
        ? `Vlastné, ${(one.own.milliseconds / 1000).toLocaleString('sk', { maximumFractionDigits: 1 })} s`
        : one.about;
  return (
    <li className={used ? 'used' : ''}>
      <button type="button" className="ready-use" {...handle(thing())}>
        <img src={one.own?.pictures[1] ?? readyPicture(one.id, 2)} alt="" loading="lazy" draggable={false} />
        <b>
          {one.name}
          {used && <Check aria-label="Je vo filme" />}
        </b>
        <span>{text}</span>
      </button>
      <div className="ready-sizes">
        {one.own && <i>{SIZE_NAME[one.own.quality]}</i>}
        {one.sizes.map(({ quality, bytes, here }) => {
          const name = SIZE_NAME[quality];
          const waits = fetching.now === keyOf(one.id, quality) || fetching.waiting.includes(keyOf(one.id, quality));
          // The one in the film can have another size; the others are dragged.
          const change = here && used !== null && used !== quality;
          const what = !here
            ? `Stiahnuť ${one.name} v ${name}, ${megabytes(bytes)}`
            : change
              ? `${one.name} v ${name}, vymeniť vo filme`
              : `${one.name} v ${name}`;
          return (
            <button
              key={quality}
              type="button"
              className={`${here ? 'here' : ''} ${used === quality ? 'on' : ''}`}
              title={what}
              aria-label={what}
              disabled={waits || (change && disabled)}
              {...(here && !change ? handle(thing(quality)) : { onClick: () => (change ? onUse(quality) : void fetching.more([keyOf(one.id, quality)])) })}
            >
              {name}
              {waits ? <LoaderCircle className="turning" /> : !here && <Download />}
            </button>
          );
        })}
      </div>
      <IconButton name={`Upraviť ${one.name}`} className="edit" onClick={onEdit}>
        <Pencil />
      </IconButton>
    </li>
  );
}

/** What is on its way, or why it stopped. */
function Fetch() {
  const { ready, fetching } = useFilm();
  const { now, done, bytes, waiting, trouble } = fetching;
  if (trouble) {
    return (
      <div className="fetch">
        <p className="hint warn">{troubleText(trouble)}</p>
        <Button onClick={() => void fetching.more([])}>Skúsiť znova</Button>
        <Button tone="quiet" onClick={fetching.stop}>
          Zrušiť
        </Button>
      </div>
    );
  }
  if (now === null) return null;
  const [id, size] = now.split('@');
  const name = ready.find((r) => r.id === id)?.name ?? '';
  return (
    <div className="fetch" role="status">
      <p>
        Sťahuje sa {name} {size?.toUpperCase()}, {`${Math.floor(done / 1_000_000)}\u00a0z\u00a0${megabytes(bytes)}`}
        {waiting.length > 0 && `, čaká ${waiting.length}`}
      </p>
      <progress value={done} max={Math.max(1, bytes)} />
      <Button tone="quiet" onClick={fetching.stop}>
        Zastaviť
      </Button>
    </div>
  );
}

const PARTS: { value: Edge; text: string }[] = [
  { value: 'intro', text: 'Na začiatok' },
  { value: 'outro', text: 'Na koniec' },
];
const HINTS: Record<Edge, string> = {
  intro: 'Klikni a intro sa prehrá. Potiahni ho na časovú os a pôjde na začiatok filmu. Titulok sa ukáže až na prvom zábere a hudba začne po intre.',
  outro: 'Klikni a záver sa prehrá. Potiahni ho na časovú os a pôjde na koniec filmu. Má vlastný zvuk, hudba filmu skončí pred ním.',
};

export function IntrosTab() {
  const { ready, hiddenReady, film, clock, desk, engine, refreshShelf, length, fetching } = useFilm();
  const edges = useEdges();
  const [work, setWork] = useState<IntroWork | null>(null);
  const [edge, setEdge] = useState<Edge>('intro');
  const [wished, setFilter] = useState<SizeFilter>('all');
  const mixed = areMixed(ready);
  const filter = mixed ? wished : 'all';
  const empty = film.clips.length === 0;
  const tooLong = milliseconds(length, film.rate) > 30_000;
  const use = async (id: string, size: SizeFilter = filter) => {
    if (!(await edges.put(edge, id, size)) || id === NO_EDGE) return;
    // Show where it lies in the film.
    const { clips } = desk.film;
    clock.seek(edge === 'intro' ? 0 : clips.slice(0, -1).reduce((sum, c) => sum + c.frames, 0));
  };
  const thingOf = (one: Ready) => (size?: Quality): Thing => ({
    key: `ready:${one.id}`,
    name: one.name,
    picture: one.own?.pictures[1] ?? readyPicture(one.id, 2),
    lands: edge === 'intro' ? 'start' : 'end',
    look: () => lookAtReady(film, one),
    put: () => void use(one.id, size),
  });
  const shown = ready.filter((r) => r.role === edge && hasSize(r, filter));
  return (
    <div className="library-body">
      <Segment
        label="Kam patrí"
        value={edge}
        options={PARTS}
        onChange={setEdge}
      />
      <p className="hint">{empty ? 'Najprv vytvor film, potom mu pridáš intro alebo záver.' : HINTS[edge]}</p>
      {edges[edge] !== NO_EDGE && (
        <Button tone="quiet" onClick={() => void use(NO_EDGE)}>
          {edge === 'intro' ? 'Bez intra' : 'Bez záveru'}
        </Button>
      )}
      {mixed && <Segment label="Rozlíšenie" value={filter} options={FILTERS} onChange={setFilter} />}
      <Fetch />
      <section className="ready">
        {byDrone(shown).map(({ drone, items }) => {
          const missing = missingOf(items, filter);
          return (
            <Fragment key={drone}>
              <h4>
                {drone}
                {missing.keys.length > 0 && (
                  <Button tone="quiet" icon={<Download />} disabled={fetching.now !== null} onClick={() => void fetching.more(missing.keys)}>
                    Stiahnuť, {megabytes(missing.bytes)}
                  </Button>
                )}
              </h4>
              <ul>
                {items.map((one) => (
                  <Card
                    key={one.id}
                    one={one}
                    used={edges[edge] === one.id ? edges.size(edge) : null}
                    busy={edges.busy === one.id}
                    disabled={empty || edges.busy !== null}
                    thing={thingOf(one)}
                    onUse={(size) => void use(one.id, size)}
                    onEdit={() => setWork({ what: 'one', one })}
                  />
                ))}
              </ul>
            </Fragment>
          );
        })}
      </section>
      {shown.length === 0 && <p className="hint">V tomto rozlíšení tu zatiaľ nič nie je.</p>}
      <section className="ready">
        <h3>Vlastné</h3>
        <Button
          icon={<FilePlus2 />}
          onClick={() => void engine.pickVideo().then((path) => path !== null && setWork({ what: 'video', path }))}
        >
          Pridať z videa
        </Button>
        <Button icon={<Clapperboard />} disabled={empty || tooLong} onClick={() => setWork({ what: 'film' })}>
          Uložiť film ako intro
        </Button>
        <p className="hint">
          {tooLong
            ? 'Z filmu bude intro, keď má najviac 30 sekúnd.'
            : 'Z krátkeho filmu, ktorý tu poskladáš ty alebo režisér, bude intro pre všetky ďalšie filmy.'}
        </p>
        {hiddenReady > 0 && (
          <Button tone="quiet" onClick={() => void engine.showHiddenReady().then(refreshShelf)}>
            Ukázať skryté ({hiddenReady})
          </Button>
        )}
      </section>
      {work && <IntroWindow work={work} onClose={() => setWork(null)} />}
    </div>
  );
}
