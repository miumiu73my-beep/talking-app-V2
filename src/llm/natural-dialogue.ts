import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { aiCanControl } from '../core/domain/cast-rules.ts';
import { normalizeLabel } from '../core/domain/speaker-codes.ts';

// A shared name (including aliases) is never resolved by cast order or by
// excluding the user. Prefer an unambiguous alias when the name collides.
export function dialogueNames(snapshot: RoomSnapshot) {
  const speakers = new Map<string, string>();
  const ambiguous = new Set<string>();
  const rows = snapshot.cast.map(member => {
    const candidates = [member.profile.name, ...member.profile.aliases.split(/[、,，／/\n]/u)]
      .map(name => name.trim()).filter(name => name && !/[「」『』\r\n|｜:：]/u.test(name));
    for (const name of candidates) {
      const key = normalizeLabel(name);
      const prior = speakers.get(key);
      if (prior && prior !== member.characterId) ambiguous.add(key);
      speakers.set(key, member.characterId);
    }
    return { member, candidates };
  });
  for (const key of ambiguous) speakers.delete(key);
  const labels = new Map(rows.map(({ member, candidates }) =>
    [member.characterId, candidates.find(name => speakers.has(normalizeLabel(name)))]));
  return { speakers, labels };
}

export function dialogueRules(snapshot: RoomSnapshot, labels: ReturnType<typeof dialogueNames>['labels']) {
  const actors = snapshot.cast.filter(m => aiCanControl(m.control)).map(m => labels.get(m.characterId));
  if (actors.some(name => !name)) throw new Error('同名などでAI話者を区別できません。固有の名前・別名を設定した新しいルームか、人物番号方式を使用してください。');
  const [first, second] = actors;
  return [
    'ユーザーが登場人物を演じる日本語の会話です。AIが演じる人物は ' + (actors.map(name => JSON.stringify(name)).join('、') || 'なし') + '。',
    '台詞を中心に、話す人の指定名の直後に「台詞」を書く。一発言ずつ改行する。番号・種類ラベル・Markdownは付けない。過去の応答の書式は引き継がない。',
    '行動・心理・情景は必要なときだけ、台詞と別の行に短い自然な地の文で書く。発言者を省略しない。',
    first && '書式例（内容は流用しない）',
    first && first + 'は窓を開けた。',
    first && first + '「いい風ですね」',
    second && second + '「少し休みましょうか？」',
  ].filter(Boolean).join('\n');
}
