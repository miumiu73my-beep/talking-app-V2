export const searchKey = (value: string): string => value.normalize('NFKC').toLocaleLowerCase('ja').trim();

export function cleanTags(tags: readonly string[]): string[] {
  const unique = new Map<string, string>();
  for (const value of tags) {
    const trimmed = value.trim();
    if (trimmed && !unique.has(searchKey(trimmed))) unique.set(searchKey(trimmed), trimmed);
  }
  return [...unique.values()];
}

export function editTime(previous: string, now: string): string {
  return now > previous ? now : new Date(Date.parse(previous) + 1).toISOString();
}
