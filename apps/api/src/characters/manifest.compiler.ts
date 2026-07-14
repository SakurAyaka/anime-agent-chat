import type {
  CharacterProfile,
  CharacterSourceProfile,
  CharacterType,
} from '@anime-agent/api-contracts';

export interface CharacterManifest {
  schemaVersion: 1;
  characterType: CharacterType;
  sourceProfile?: CharacterSourceProfile;
  identity: CharacterProfile['identity'];
  coreTraits: string[];
  values: string[];
  goals: string[];
  speech: CharacterProfile['speechStyle'];
  behavior: CharacterProfile['behaviorRules'];
  knowledgeBoundary: CharacterProfile['knowledgeBoundary'];
}

function compact(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map(compact).filter((item) => item !== '');
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, item]) => [key, compact(item)])
        .filter(([, item]) => {
          if (item === '' || item === undefined || item === null) return false;
          if (Array.isArray(item)) return item.length > 0;
          if (typeof item === 'object') return Object.keys(item).length > 0;
          return true;
        }),
    );
  }
  return value;
}

export function compileCharacterManifest(
  profile: CharacterProfile,
  type: CharacterType = 'ORIGINAL',
  sourceProfile?: CharacterSourceProfile,
): CharacterManifest {
  return compact({
    schemaVersion: 1,
    identity: profile.identity,
    characterType: type,
    ...(sourceProfile ? { sourceProfile } : {}),
    coreTraits: [...profile.personality.coreTraits],
    values: [...profile.personality.values],
    goals: [...profile.personality.goals],
    speech: profile.speechStyle,
    behavior: profile.behaviorRules,
    knowledgeBoundary: profile.knowledgeBoundary,
  }) as CharacterManifest;
}
