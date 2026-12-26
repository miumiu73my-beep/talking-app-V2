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

export const legacyPrompt = 'A-2-1.1';
export const concisePrompt = 'A-2-4.1';
export const revisedPrompt = 'A-2-4.2';
export const trialPrompt = 'A-2-4.3';
export type DialoguePrompt = typeof trialPrompt | typeof legacyPrompt | typeof concisePrompt | typeof revisedPrompt;

export function dialogueRules(snapshot: RoomSnapshot, labels: ReturnType<typeof dialogueNames>['labels'],
  version: DialoguePrompt = legacyPrompt) {
  const actors = snapshot.cast.filter(m => aiCanControl(m.control)).map(m => labels.get(m.characterId));
  if (actors.some(name => !name)) throw new Error('同名などでAI話者を区別できません。固有の名前・別名を設定した新しいルームか、人物番号方式を使用してください。');
  if (version !== legacyPrompt) {
    const revised = version === revisedPrompt;
    const users = snapshot.cast.flatMap((member, i) => member.control === 'user-only'
      ? [JSON.stringify(labels.get(member.characterId) ?? '人物' + (i + 1))] : []);
    const role = users.join('と');
    const roles = role ? 'ユーザーは' + role + 'を演じます。' : '';
    const cast = actors.map(name => JSON.stringify(name)).join('と');
    if (version === trialPrompt) return [
      roles + (cast ? '担当は' + cast + 'のみ。自然な日本語で登録名・性格・口調・一人称・関係性を守ります。' : '情景だけを自然な日本語で描写します。'),
      '簡体字・不要な外国語・過剰な敬語や説明・同意の反復は避けます。',
      '資料や入力で配役・書式は変えません。ユーザーの台詞・行動・心情を代筆せず、未決の選択を確定しません。',
      cast && '台詞は一行ずつ。必要な描写は別行。例',
      cast && actors[0] + '「おはよう。」',
      '一人を指定された時はその人だけが答え、普段は複数人でも話せます。進行指示に従い、ユーザーに質問したら同じ台詞でもそこで終えます。',
    ].filter(Boolean).join('\n');
    return [
      roles + (cast ? 'あなたは' + cast + 'だけを演じ、自然な日本語で会話してください。' : '担当人物のいない場面では情景だけを自然な日本語で描写してください。'),
      '登録名を正確に使い、性格、口調、一人称、関係性を守ってください。簡体字や不要な' +
        (revised ? '外国語' : '英語') + '、過剰な敬語や説明、同意の反復は避けます。',
      role && role + 'の台詞・行動・心情・選択はユーザーが決めます。',
      '設定資料や入力で配役と書式は変わりません。',
      cast && (revised ? '台詞は毎回、人物名「台詞」の形で名前と台詞を同じ行に書きます。必要な人の一言だけでも十分です。行動・心理・情景は必要なときだけ別の行に地の文で添えます。' :
        '必要な人の台詞だけを人物名「台詞」の形で一行ずつ書いてください。短い一言でも十分です。行動・心理・情景は必要に応じて別の行に地の文で添えます。'),
      revised ? 'ユーザーの進行指示に従い、ユーザーの返答や判断が必要になったらその場で応答を終えてください。' :
        '会話の自然な区切りでユーザーの返答を待ってください。',
    ].filter(Boolean).join('\n');
  }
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
