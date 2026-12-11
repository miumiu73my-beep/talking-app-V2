import type { RoomSnapshot } from '../core/domain/catalog.ts';
import { fixedCast, scenarioSettingText } from '../core/domain/scenario-preview.ts';

export function snapshotDifferences(saved: RoomSnapshot, latest: RoomSnapshot): string[] {
  const differences: string[] = [];
  if (scenarioSettingText(saved.world, saved.scenario) !== scenarioSettingText(latest.world, latest.scenario)) {
    differences.push('世界観・シナリオ・固定設定');
  }
  const cast = (snapshot: RoomSnapshot) => [snapshot.cast.map(member => [member.characterId, member.variantId]), fixedCast(snapshot.cast)];
  if (JSON.stringify(cast(saved)) !== JSON.stringify(cast(latest))) differences.push('配役・人物設定・操作権');
  if (JSON.stringify(saved.episode) !== JSON.stringify(latest.episode)) differences.push('開始エピソード');
  const visuals = (snapshot: RoomSnapshot) => [snapshot.scenario.coverId, snapshot.scenario.display,
    snapshot.cast.map(item => item.appearance), snapshot.world.details.loreIds, snapshot.scenario.loreIds];
  if (JSON.stringify(visuals(saved)) !== JSON.stringify(visuals(latest))) differences.push('表示・関連設定参照');
  return differences;
}
