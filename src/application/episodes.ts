import type { Episode, Scenario } from '../core/domain/catalog.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { defaultEpisode } from '../core/domain/scenario-settings.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { expectedRecord, recordMeta, touch } from './catalog-record.ts';
import type { Saves } from './saves.ts';

export type EpisodeInput = Pick<Episode, 'name' | 'opening' | 'details'>;
export const blankEpisode = (): EpisodeInput => ({ name: '', opening: '', details: defaultEpisode() });

export class Episodes {
  private readonly saves: Saves;
  constructor(saves: Saves) { this.saves = saves; }
  get state() { return this.saves.state; }
  get version() { return this.saves.dataVersion; }
  retry() { return this.saves.flush(); }
  images() { return this.saves.imageOptions(); }
  list(scenarioId: string, deleted = false) {
    return this.saves.scenarioContext(scenarioId).episodes.filter(item => (item.deletedAt !== null) === deleted)
      .sort((a, b) => a.order - b.order);
  }
  defaultId(scenarioId: string) { return this.saves.scenarioRecord(scenarioId)?.defaultEpisodeId ?? null; }
  speakers(scenarioId: string) {
    const context = this.saves.scenarioContext(scenarioId);
    const names = new Map(context.characters.map(item => [item.id, item.profile.name]));
    return context.casts.filter(item => !item.deletedAt).map(item => ({
      id: item.characterId, name: names.get(item.characterId) ?? item.characterId,
    }));
  }

  async save(base: Scenario, existing: Episode | undefined, input: EpisodeInput): Promise<string> {
    if (!input.name.trim()) throw new Error('エピソード名を入力してください。');
    let id = existing?.id ?? crypto.randomUUID();
    await this.commit(base, (data, scenario, time) => {
      const cast = new Set(data.casts.filter(item => item.scenarioId === scenario.id && !item.deletedAt).map(item => item.characterId));
      for (const part of input.details.segments) {
        if (part.kind === 'narration' ? part.speakerId !== null : part.speakerId === null || !cast.has(part.speakerId)) {
          throw new Error('開始場面の話者を現在の配役から選択してください。');
        }
      }
      const settings = { name: input.name.trim(), opening: input.opening, details: structuredClone(input.details) };
      if (existing) {
        const episode = owned(data, scenario, existing);
        if (episode.deletedAt) throw new Error('削除済みのエピソードです。');
        Object.assign(episode, settings, { updatedAt: touch(episode.updatedAt, time) });
        id = episode.id;
      } else {
        const order = data.episodes.filter(item => item.scenarioId === scenario.id).reduce((max, item) => Math.max(max, item.order + 1), 0);
        data.episodes.push({ ...settings, ...recordMeta(id, time), scenarioId: scenario.id, order });
      }
    });
    return id;
  }

  duplicate(base: Scenario, episode: Episode) {
    if (episode.scenarioId !== base.id || episode.deletedAt) throw new Error('このエピソードは複製できません。');
    return this.save(base, undefined, { name: episode.name + '（コピー）', opening: episode.opening, details: episode.details });
  }

  remove(base: Scenario, episode: Episode): Promise<void> {
    return this.commit(base, (data, scenario, time) => {
      const item = owned(data, scenario, episode);
      item.updatedAt = touch(item.updatedAt, time);
      item.deletedAt = item.updatedAt;
      if (scenario.defaultEpisodeId === item.id) scenario.defaultEpisodeId = null;
    });
  }

  restore(base: Scenario, episode: Episode): Promise<void> {
    return this.commit(base, (data, scenario, time) => {
      const item = owned(data, scenario, episode);
      item.updatedAt = touch(item.updatedAt, time);
      item.deletedAt = null;
    });
  }

  setDefault(base: Scenario, id: string | null): Promise<void> {
    return this.commit(base, (data, scenario) => {
      if (id !== null && !data.episodes.some(item => item.id === id && item.scenarioId === scenario.id && !item.deletedAt)) {
        throw new Error('このシナリオのエピソードを選んでください。');
      }
      scenario.defaultEpisodeId = id;
    });
  }

  move(base: Scenario, episode: Episode, delta: -1 | 1): Promise<void> {
    return this.commit(base, (data, scenario, time) => {
      owned(data, scenario, episode);
      const current = data.episodes.filter(item => item.scenarioId === scenario.id && !item.deletedAt).sort((a, b) => a.order - b.order);
      const index = current.findIndex(item => item.id === episode.id);
      const item = current[index];
      const destination = current[index + delta];
      if (!item || !destination) return;
      current[index] = destination;
      current[index + delta] = item;
      current.forEach((entry, position) => {
        entry.order = position;
        entry.updatedAt = touch(entry.updatedAt, time);
      });
    });
  }

  private async commit(base: Scenario, apply: (data: Dataset, scenario: Scenario, time: string) => void) {
    if (base.id === diagnosticIds.scenario) throw new Error('診断用のシナリオです。');
    this.saves.edit(data => {
      const scenario = expectedRecord(data.scenarios, base.id, base.updatedAt);
      if (scenario.deletedAt) throw new Error('削除済みシナリオです。');
      const time = new Date().toISOString();
      apply(data, scenario, time);
      scenario.updatedAt = touch(scenario.updatedAt, time);
    });
    await this.retry();
  }
}

function owned(data: Dataset, scenario: Scenario, base: Episode): Episode {
  const item = expectedRecord(data.episodes, base.id, base.updatedAt);
  if (item.scenarioId !== scenario.id) throw new Error('別シナリオの開始エピソードです。');
  return item;
}
