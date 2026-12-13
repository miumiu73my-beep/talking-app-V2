import { MockLlm } from '../adapters/mock-llm.ts';
import { MemoryStorage } from '../storage/memory-storage.ts';
import { changesBetween } from '../core/domain/changes.ts';
import { emptyDataset } from '../core/domain/dataset.ts';
import { defaultCast, defaultEpisode, defaultWorld, scenarioDefaults } from '../core/domain/scenario-settings.ts';
import { createRoomSnapshot } from '../core/domain/snapshot.ts';
import { blankAppearance, blankProfile } from '../core/domain/profile.ts';

export function mockChatServices() {
  const storage = new MemoryStorage();
  const data = emptyDataset();
  const time = '2026-01-01T00:00:00.000Z';
  const meta = (id: string) => ({ id, createdAt: time, updatedAt: time, deletedAt: null });
  data.worlds.push({ ...meta('mock-world'), name: '岬の島', description: '', details: defaultWorld() });
  data.scenarios.push({ ...meta('mock-story'), ...scenarioDefaults(), worldId: 'mock-world',
    name: '岬の灯り', premise: '', goal: '', rules: '' });
  data.episodes.push({ ...meta('mock-opening'), scenarioId: 'mock-story', order: 0, name: '日暮れ',
    opening: '霧がほどけ、岬の向こうに灯台が見えた。', details: defaultEpisode() });
  for (const [characterId, name, control, color] of [['mock-npc', '灯里', 'ai-main', '#7152a9'],
    ['mock-player', '旅人', 'user-only', '#246966']] as const) {
    data.characters.push({ ...meta(characterId), profile: blankProfile(name), appearance: { ...blankAppearance(), bubbleColor: color },
      favorite: false, tags: [] });
    data.casts.push({ ...meta(characterId + '-cast'), scenarioId: 'mock-story', characterId, control, variantId: null, order: data.casts.length,
      notes: defaultCast() });
  }
  for (const [id, name] of [['mock-room', '岬の灯り'], ['mock-other-room', 'となりの岬'], ['mock-long-room', '長い物語']] as const) {
    const activeBranchId = id + '-root';
    data.rooms.push({ ...meta(id), name, activeBranchId, snapshot: createRoomSnapshot(data, 'mock-story', 'mock-opening'),
      favorite: false, lastUsedAt: time });
    data.branches.push({ ...meta(activeBranchId), roomId: id, name: '本編', fork: null });
  }
  data.messages.push({ ...meta('mock-line'), roomId: 'mock-room', branchId: 'mock-room-root', sequence: 0,
    state: 'confirmed', origin: 'ai', generationId: null, editedFromId: null, sent: null, display: [
      { kind: 'dialogue', speakerId: 'mock-npc', text: '「暗くなる前に行こう」' },
      { kind: 'action', speakerId: 'mock-npc', text: '灯里は岬へ続く小道を指さした。' },
      { kind: 'thought', speakerId: 'mock-npc', text: '今夜は波が穏やかだ。' },
      { kind: 'narration', speakerId: null, text: '沖から潮風が吹いた。' },
    ] });
  data.messages.push({ ...meta('mock-reply'), roomId: 'mock-room', branchId: 'mock-room-root', sequence: 1,
    state: 'confirmed', origin: 'user', generationId: null, editedFromId: null, sent: null,
    display: [{ kind: 'dialogue', speakerId: 'mock-player', text: '「灯りが見えるところまで行こう」' }] });
  for (let sequence = 0; sequence < 5200; sequence++) {
    data.messages.push({ ...meta('mock-long-' + sequence), roomId: 'mock-long-room', branchId: 'mock-long-room-root',
      sequence, state: 'confirmed', origin: 'legacy', generationId: null, editedFromId: null, sent: null,
      display: [{ kind: 'narration', speakerId: null, text: '岬の記録 ' + (sequence + 1) }] });
  }
  const seeded = storage.commit({ expectedRevision: 0, operationId: 'mock-seed', changes: changesBetween(emptyDataset(), data) });
  const llm = new MockLlm(async (_messages, emit, signal) => {
    const chunks = ['遠くの灯りが', '霧の向こうに揺れた。', '\n\n足音が、', '静かな石畳を渡った。'];
    let content = '';
    for (const delta of chunks) {
      await new Promise(resolve => setTimeout(resolve, 300));
      if (signal.aborted) return { content, terminal: 'unknown' };
      content += delta;
      emit({ type: 'content', delta });
    }
    return { content, terminal: 'confirmed' };
  });
  return { llm, storage: { load: async (revision?: number) => { await seeded; return storage.load(revision); },
    commit: storage.commit.bind(storage) } };
}
