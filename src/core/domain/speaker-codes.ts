import type { RoomSnapshot } from './catalog.ts';

export function castCodes(snapshot: RoomSnapshot) {
  return snapshot.cast.map((member, index) => ({ code: String(index + 1), member }));
}
