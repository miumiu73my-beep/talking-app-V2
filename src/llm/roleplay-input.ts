import type { RoomSnapshot } from '../core/domain/catalog.ts';
import type { Message } from '../core/domain/conversation.ts';
import { dialogueNames } from './natural-dialogue.ts';

export const currentInput = 'A-2-2.1';
export type InputVersion = 'R11' | typeof currentInput;

// The first line describes perception. The following text is still a single
// user message, even when the original contains newlines or instruction labels.
export function roleplayInput(snapshot: RoomSnapshot, message: Message, version: InputVersion): string {
  const mode = message.composition?.mode ?? 'free';
  const speaker = message.composition?.actorId;
  const body = message.display.map(part => part.text).join('\n');
  const index = speaker ? snapshot.cast.findIndex(member => member.characterId === speaker) : -1;
  const code = '人物' + (index + 1);
  if (version === 'R11') {
    const label = { dialogue: '台詞', action: '行動', thought: '心理', free: '自由入力', direction: '進行指示' }[mode];
    return label + (speaker ? '（' + code + '）' : '') + '\n' + body;
  }
  if (mode === 'direction') {
    return '【今回限りの進行指示】登場人物の発言ではない。操作権を守り、可能な範囲で場面に自然に反映する。指示文を読ませない。\n' + body;
  }
  const member = snapshot.cast[index];
  if (speaker && member?.control !== 'user-only') throw new Error('ユーザー担当の人物を確認してください。');
  // The reference section also maps the original cast number when names collide.
  const actor = speaker ? dialogueNames(snapshot).labels.get(speaker) ?? code : null;
  if (mode === 'free') {
    return '【自由入力' + (actor ? '・' + actor : '・人物未指定') +
      '】台詞・行動・内心が混在し得る。明示された発言と観察できる事実だけに反応し、曖昧な部分の意味や話者を決めつけない。\n' + body;
  }
  if (!actor) throw new Error('ユーザー担当の人物が未指定です。');
  switch (mode) {
    case 'dialogue':
      return '【発言済みの台詞】この発言への反応だけを書く。台詞を再生成しない。\n' + actor + '「' + body + '」';
    case 'action':
      return '【' + actor + 'の実行済みの行動】観察できた範囲で反応する。追加の行動や心理を補わない。\n' + body;
    case 'thought':
      return '【' + actor + 'の心の声・未発声】他の人物には聞こえず、内容は知らない。直接答えたり引用したりせず、外見や既知の情報からの推測に限る。\n' + body;
  }
}
