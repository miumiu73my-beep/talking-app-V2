import { defaultWorld, scenarioDefaults } from './scenario-settings.ts';
import { sha256 } from './backup.ts';
import { emptyDataset } from './dataset.ts';
import type { Dataset, LegacyImport } from './dataset.ts';
import { canonicalLegacy, readLegacy } from './legacy-format.ts';
import { legacyTimeline, readTurns } from './legacy-turns.ts';
import { instant, integer, isRecord } from './schema.ts';
import { createRoomSnapshot } from './snapshot.ts';
import { decodeDataset } from './validate.ts';

const settings = ['title', 'synopsis', 'characters', 'world', 'memory', 'avoidPlot', 'avoidWords', 'player', 'goal', 'rules', 'modelNote'];
const retainedOnly = new Set(['prefs', 'undo', 'replyTrash', 'modelNote']);
const known = new Set([...settings, 'body', 'draft', 'pendingCandidate', 'turns', 'schema', 'version',
  'updatedAt', 'activeBranch', 'branches', 'id', 'name', 'createdAt', 'parentId', 'forkTurn']);
type Row = Record<string, unknown>;

export async function convertLegacy(json: string, time: string): Promise<{ data: Dataset; record: LegacyImport }> {
  const source = readLegacy(json);
  const fingerprint = await sha256(canonicalLegacy(source.original));
  const prefix = 'legacy-' + fingerprint;
  const data = emptyDataset();
  const warnings = new Set<string>();
  const sourceIds = new Set<string>();
  const mappings: LegacyImport['branches'] = [];
  for (const [i, story] of [source.active, ...source.archives].entries()) {
    if (story.kind === 'archive-reference') throw new Error('本文を含まない旧版分岐です');
    const branch = i === 0 ? (source.active.activeBranch ?? { id: 'main' }) : story;
    if (!isRecord(branch) || typeof branch.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(branch.id) || sourceIds.has(branch.id)) {
      throw new Error('旧版分岐IDが不正または重複しています');
    }
    sourceIds.add(branch.id);
    const key = prefix + '-' + i;
    const roomId = key + '-room';
    const branchId = key + '-branch';
    const sourceTime = instant(story.updatedAt) ? story.updatedAt : time;
    const createdAt = instant(branch.createdAt) && branch.createdAt <= sourceTime ? branch.createdAt : sourceTime;
    const meta = (suffix: string) => ({ id: key + '-' + suffix, createdAt, updatedAt: sourceTime, deletedAt: null });
    const title = field(story, 'title').trim() || '無題の作品';
    const name = typeof branch.name === 'string' && branch.name.trim() ? branch.name : title;
    const worldId = key + '-world';
    const scenarioId = key + '-scenario';
    const labels = { characters: '人物設定', player: 'ユーザーの役割', rules: '固定指示', avoidPlot: '禁止する展開', avoidWords: '禁止ワード' };
    const rules = Object.entries(labels).map(([fieldName, label]) => {
      const value = field(story, fieldName);
      return value ? '【' + label + '】\n' + value : '';
    }).filter(Boolean).join('\n\n');
    data.worlds.push({ details: defaultWorld(), ...meta('world'), name: title, description: field(story, 'world') });
    data.scenarios.push({ ...scenarioDefaults(), ...meta('scenario'), worldId, name: title, premise: field(story, 'synopsis'), goal: field(story, 'goal'), rules });
    data.rooms.push({ favorite: false, lastUsedAt: sourceTime, ...meta('room'), name, activeBranchId: branchId, snapshot: createRoomSnapshot(data, scenarioId, null) });
    data.branches.push({ ...meta('branch'), roomId, name, fork: null });
    mappings.push({ sourceId: branch.id, parentId: typeof branch.parentId === 'string' && branch.parentId.trim() ? branch.parentId : null,
      forkTurn: integer(branch.forkTurn) ? branch.forkTurn : null, roomId });
    const memory = field(story, 'memory');
    if (memory.trim()) data.memories.push({ ...meta('memory'), roomId, branchId, kind: 'fixed', body: memory, author: 'legacy', userConfirmed: false });
    const draft = field(story, 'draft');
    if (draft) data.drafts.push({ ...meta('draft'), roomId, branchId, input: draft });
    const candidate = story.pendingCandidate;
    if (candidate !== null && candidate !== undefined) {
      if (!isRecord(candidate) || typeof candidate.text !== 'string' || typeof candidate.user !== 'string') {
        throw new Error('旧版の未採用候補が不正です');
      }
      data.generations.push({ ...meta('candidate'), roomId, branchId, state: 'interrupted', nativeEnd: 'not-started',
        raw: candidate.text, error: null, request: [{ role: 'user', content: candidate.user }] });
      warnings.add('候補のユーザー入力のみ取得できました。送信全体と候補メタデータは原文を参照してください。');
    }
    const body = field(story, 'body');
    const turns = readTurns(story.turns);
    const timeline = legacyTimeline(body, turns);
    let sequence = 0;
    const add = (display: string, sent: Dataset['messages'][number]['sent'] = null) => {
      if (!display.trim()) return;
      data.messages.push({ ...meta('message-' + sequence), roomId, branchId, sequence, state: 'confirmed',
        origin: 'legacy', generationId: null, editedFromId: null, display: [{ kind: 'narration', speakerId: null, text: display }], sent });
      sequence++;
    };
    if (!timeline) {
      add(body);
      if (turns.length) warnings.add('検証できない本文位置があります。本文全体と利用可能な履歴を独立に保存しました。');
    }
    turns.forEach((turn, index) => {
      const verified = timeline?.entries[index];
      if (verified) add(verified.prefix);
      add(turn.user, { role: 'user', content: turn.user });
      if (verified) add(verified.narration, { role: 'assistant', content: verified.reply });
      else if (turn.reply !== undefined) add(turn.reply, { role: 'assistant', content: turn.reply });
    });
    if (timeline) add(timeline.tail);
    for (const key of Object.keys(story)) {
      if (retainedOnly.has(key) || !known.has(key)) warnings.add('原文のみ保持した項目: ' + key.slice(0, 120));
    }
    if (field(story, 'characters').trim()) warnings.add('人物設定は文章として保持しました。話者や操作権の自動割り当ては行っていません。');
  }
  if (mappings.length > 1 || mappings.some(mapping => mapping.parentId !== null)) {
    warnings.add('旧版分岐は独立したルームに移し、親分岐と分岐位置を移行記録に保持しました。');
  }
  const record = { id: prefix, createdAt: time, updatedAt: time, deletedAt: null, fingerprint, raw: json, warnings: [...warnings], branches: mappings };
  data.legacyImports.push(record);
  return { data: decodeDataset(data), record };
}

function field(story: Row, name: string): string {
  const value = story[name];
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') throw new Error('旧版の文字列項目が不正です: ' + name);
  return value;
}
