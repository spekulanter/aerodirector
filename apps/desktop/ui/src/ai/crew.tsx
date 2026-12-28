// Who does what, known to every screen. Asking the programs takes a moment,
// so it is done once and again only when something changed.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Crew, CrewCard, HelperCard, Role, Who } from '../bindings.ts';
import type { Engine } from '../film/engine.ts';
import { whoNames } from '../i18n/sk.ts';

export interface CrewTools {
  /** Null until the programs answered. */
  card: CrewCard | null;
  asking: boolean;
  ask: () => Promise<void>;
  set: (crew: Crew) => Promise<void>;
  /** Keep a key of ElevenLabs, or forget it with an empty text. */
  setElevenKey: (key: string) => Promise<void>;
}

const Context = createContext<CrewTools | null>(null);

export function useCrew(): CrewTools {
  const tools = useContext(Context);
  if (!tools) throw new Error('useCrew needs a CrewProvider');
  return tools;
}

export const helperOf = (card: CrewCard | null, role: Role | undefined): HelperCard | undefined =>
  card?.helpers.find((h) => h.who === role?.who);

/** `GPT 5.5`, or only who it is while the model is the program's choice. */
export function roleText(card: CrewCard | null, role: Role | undefined): string {
  if (!role) return '';
  if (role.who === 'own') return card?.own_model || whoNames.own;
  const model = helperOf(card, role)?.models.find((m) => m.id === role.model);
  return model?.name ?? role.model ?? whoNames[role.who];
}

/** Who makes a new track when asked; null while only the app itself composes. */
export function composer(card: CrewCard | null): Extract<Who, 'gpt' | 'eleven_labs'> | null {
  const who = card?.crew.music.who;
  return who === 'gpt' || who === 'eleven_labs' ? who : null;
}

/** Whether the one with this role can start working. */
export function ready(card: CrewCard | null, role: Role | undefined): boolean {
  if (!card || !role) return false;
  if (role.who === 'own') return Boolean(card.own_model);
  const helper = helperOf(card, role);
  return !helper || (helper.installed && helper.signed_in);
}

export function CrewProvider({ engine, children }: { engine: Engine; children: ReactNode }) {
  const [card, setCard] = useState<CrewCard | null>(null);
  const [asking, setAsking] = useState(false);
  const ask = useCallback(async () => {
    setAsking(true);
    try {
      setCard(await engine.crew());
    } finally {
      setAsking(false);
    }
  }, [engine]);
  useEffect(() => {
    ask().catch(() => undefined);
  }, [ask]);
  const set = useCallback(
    async (crew: Crew) => {
      setCard((now) => now && { ...now, crew });
      await engine.setCrew(crew);
    },
    [engine],
  );
  const setElevenKey = useCallback(
    async (key: string) => {
      const eleven = await engine.elevenKey(key);
      setCard((now) => now && { ...now, eleven });
    },
    [engine],
  );
  const tools = useMemo(() => ({ card, asking, ask, set, setElevenKey }), [card, asking, ask, set, setElevenKey]);
  return <Context.Provider value={tools}>{children}</Context.Provider>;
}
