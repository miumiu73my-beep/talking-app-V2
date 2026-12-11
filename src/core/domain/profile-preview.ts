import { detailFields } from './profile.ts';
import type { Profile } from './profile.ts';

export function charCount(text: string): number {
  let count = 0;
  for (const _ of text) count++;
  return count;
}

export function formatProfile(profile: Profile): string {
  const lines = [['名前', profile.name]];
  for (const [key, label] of detailFields) {
    if (profile[key].trim()) lines.push([label, profile[key]]);
  }
  return JSON.stringify(Object.fromEntries(lines), null, 2);
}

export function profilePreview(profile: Profile) {
  const text = formatProfile(profile);
  return { text, characters: charCount(text), estimatedTokens: Math.ceil(new TextEncoder().encode(text).length / 4) };
}
