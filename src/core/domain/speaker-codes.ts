import type { RoomSnapshot } from './catalog.ts';

export function castCodes(snapshot: RoomSnapshot) {
  return snapshot.cast.map((member, index) => ({ code: String(index + 1), member }));
}

// Reserve aliases too. Never use a non-unique name for a structured speaker.
export function speakerTable(snapshot: RoomSnapshot) {
  const owners = new Map<string, Set<string>>();
  for (const { profile, characterId } of snapshot.cast) {
    for (const value of [profile.name, ...profile.aliases.split(/[、,，／/\n]/u)]) {
      const key = normalizeLabel(value);
      const set = owners.get(key) ?? new Set<string>();
      owners.set(key, set.add(characterId));
    }
  }
  const used = new Set(owners.keys());
  return castCodes(snapshot).map(({ member, code }) => {
    const name = member.profile.name.trim();
    let label = name;
    if (owners.get(normalizeLabel(name))?.size !== 1 || /[\r\n|｜:：]/u.test(name) || name.length > 24) {
      label = '人物' + code;
      while (used.has(normalizeLabel(label))) label += '号';
    }
    used.add(normalizeLabel(label));
    return { member, code, label };
  });
}

export function normalizeLabel(text: string) {
  return text.trim().normalize('NFKC').toLowerCase();
}
