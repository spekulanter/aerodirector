// Who does what, known to every screen. Asking the programs takes a moment,
// so it is done once and again only when something changed.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { Crew, CrewCard, HelperCard, LimitCard, ModelCard, Role, Who } from '../bindings.ts';
import type { Engine } from '../film/engine.ts';
import { whoNames } from '../i18n/sk.ts';

export interface CrewTools {
  engine: Engine;
  /** Null until the programs answered. */
  card: CrewCard | null;
  asking: boolean;
  ask: () => Promise<void>;
  /** What is left of each plan; missing until the program answered. */
  limits: Partial<Record<Who, LimitCard[]>>;
  askLimits: () => void;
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

/** The model that works: the chosen one, or the program's own choice, also
 * when the chosen one is not offered anymore. */
export function modelOf(helper: HelperCard | undefined, role: Role): ModelCard | undefined {
  return helper?.models.find((m) => m.id === role.model) ?? helper?.models.find((m) => m.is_default);
}

/** `Claude Opus 5.6`, or only who it is while the program does not say. */
export function roleText(card: CrewCard | null, role: Role | undefined): string {
  if (!role) return '';
  if (role.who === 'own') return card?.own_model || whoNames.own;
  const model = modelOf(helperOf(card, role), role);
  return model?.name ?? role.model ?? whoNames[role.who];
}

const here = (card: CrewCard | null, who: Who) => {
  const helper = card?.helpers.find((h) => h.who === who);
  return !helper || (helper.installed && helper.signed_in);
};

/** Who makes a new track when asked; null while only the app itself composes,
 * also when the chosen one is not on this computer. */
export function composer(card: CrewCard | null): Extract<Who, 'gpt' | 'eleven_labs'> | null {
  const who = card?.crew.music.who;
  if (who === 'gpt') return here(card, who) ? who : null;
  return who === 'eleven_labs' && card?.eleven.has_key ? who : null;
}

/** New sounds come only from GPT. */
export const makesSounds = (card: CrewCard | null) => here(card, 'gpt');

/** Whether the one with this role can start working. */
export function ready(card: CrewCard | null, role: Role | undefined): boolean {
  if (!card || !role) return false;
  if (role.who === 'own') return Boolean(card.own_model);
  return here(card, role.who);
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
  const [limits, setLimits] = useState<CrewTools['limits']>({});
  const askLimits = useCallback(() => {
    for (const who of ['gpt', 'claude'] as const) {
      engine.limits(who).then(
        (left) => setLimits((all) => ({ ...all, [who]: left })),
        () => undefined,
      );
    }
  }, [engine]);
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
  const tools = useMemo(
    () => ({ engine, card, asking, ask, limits, askLimits, set, setElevenKey }),
    [engine, card, asking, ask, limits, askLimits, set, setElevenKey],
  );
  return <Context.Provider value={tools}>{children}</Context.Provider>;
}
