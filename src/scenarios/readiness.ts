import { aiCanControl, validateCastSelection } from '../core/domain/cast-rules.ts';
import type { Dataset } from '../core/domain/dataset.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';

export function startIssues(data: Dataset, scenarioId: string, episodeId: string | null): string[] {
  const scenario = data.scenarios.find(item => item.id === scenarioId && item.deletedAt === null);
  if (!scenario || scenarioId === diagnosticIds.scenario) return ['開始できるシナリオがありません。'];
  const problems: string[] = [];
  if (!data.worlds.some(item => item.id === scenario.worldId && item.deletedAt === null && item.id !== diagnosticIds.world)) {
    problems.push('利用できる世界観を選んでください。');
  }
  const cast = data.casts.filter(item => item.scenarioId === scenarioId && item.deletedAt === null);
  if (!cast.some(item => aiCanControl(item.control))) problems.push('AI担当を1人以上配役してください。');
  if (!cast.some(item => item.control === 'user-only')) problems.push('ユーザー専用の人物を1人以上配役してください。');
  for (const member of cast) {
    try { validateCastSelection(data, scenario.worldId, member); }
    catch { problems.push('削除済みの人物や使用できないAU差分が配役されています。'); break; }
  }
  if (episodeId !== null) {
    const episode = data.episodes.find(item => item.id === episodeId && item.scenarioId === scenarioId && item.deletedAt === null);
    if (!episode) problems.push('このシナリオの開始エピソードを選んでください。');
    else {
      const ids = new Set(cast.map(member => member.characterId));
      if (episode.details.segments.some(segment => segment.speakerId && !ids.has(segment.speakerId))) {
        problems.push('開始エピソードに現在の配役にいない話者がいます。');
      }
    }
  }
  return problems;
}
