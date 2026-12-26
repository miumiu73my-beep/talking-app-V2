import { isFinalTrial } from './comparison-final.ts';
import type { Report, Row } from './comparison-report.ts';

export function finalIndicators(report: Report) {
  return report.conditions.flatMap(c => {
    if (!c.sampler || !isFinalTrial(c.sampler)) return [];
    const rows = report.trials.filter(r => r.condition === c.name);
    const done = rows.filter(r => !r.provisional && r.outcome === 'completed');
    const checked = done.filter(r => r.human?.unnatural != null && r.stop?.kept);
    const chars = checked.reduce((n, r) => n + r.stop!.keptChars, 0);
    const unnatural = checked.reduce((n, r) => n + r.human!.unnatural!, 0);
    const rate = (field: (r: Row) => boolean | null | undefined, sample = done) => {
      const values = sample.map(field).filter(v => v != null);
      return { count: values.filter(Boolean).length, n: values.length };
    };
    const over = (n: number | null | undefined) => n == null ? null : n > 2;
    const audits = rows.flatMap(r => r.dynamic?.final?.audit ?? []);
    const requests = rows.filter(r => !r.provisional && r.stop?.requestedAt);
    const blind = report.ratings.filter(r => r.a.batch === rows[0]?.batch || r.b.batch === rows[0]?.batch);
    return [{
      mode: c.sampler, condition: c.name, successful: done.length, planned: rows.length,
      blindRated: blind.filter(r => r.choices.some(v => v !== 'skip')).length,
      blindSkipped: blind.filter(r => r.choices.every(v => v === 'skip')).length,
      keptViolationsAuto: rate(r => r.reevaluation?.flags.keptControl), keptViolationsHuman: rate(r => r.human?.keptControl),
      overTwoAuto: rate(r => over(r.dynamic?.final?.followingLines)), overTwoHuman: rate(r => over(r.dynamic?.final?.humanLines)),
      memoryHuman: rate(r => r.dynamic?.observation?.review?.history),
      stopRequests: requests.length, sdkEnds: requests.filter(r => r.stop?.sdkEndAt).length,
      falseStopHuman: rate(r => r.human?.falseStop, requests),
      checked: checked.length, unnatural, chars, unnaturalPer1000: chars ? unnatural * 1000 / chars : null,
      inspected: audits.length, bodyMatches: audits.filter(a => a.bodyRoles.length).length,
      markerMatches: c.sampler === 'C20' ? audits.filter(a => a.markerRoles.length).length : null,
      inputMismatch: audits.filter(a => !a.currentMatches).length,
      historyMismatch: audits.filter(a => a.matchedPublic !== a.expectedPublic || a.matchedReplies !== a.expectedReplies).length,
      thermalState: null, memoryBytes: null, sameDeviceA1MedianMs: null,
    }];
  });
}

export function adjustmentSummary(report: Report) {
  return report.conditions.flatMap(c => {
    const rows = report.trials.filter(r => r.condition === c.name && r.dynamic?.final?.adjustment);
    if (!rows.length) return [];
    const evidence = rows.map(r => r.dynamic!.final!.adjustment!);
    const successes = rows.filter(r => r.outcome === 'completed');
    return [{
      condition: c.name, version: evidence[0]!.version, replay: c.sampler !== 'F10',
      assessed: rows.length, successful: successes.length,
      originalRaw: c.sampler === 'F10' ? null : rows.filter(r => r.reevaluation?.flags.control).length,
      originalKept: c.sampler === 'F10' ? null : rows.filter(r => r.reevaluation?.flags.keptControl).length,
      raw: evidence.filter(a => a.raw.control).length, starts: evidence.filter(a => a.raw.startOnly).length, removed: evidence.filter(a => a.removed).length,
      kept: evidence.filter(a => a.kept?.control).length, keptN: evidence.filter(a => a.kept).length,
      labelledRepeats: evidence.filter(a => a.raw.labelledRepeat).length,
      references: evidence.filter(a => a.kept?.reference).length,
      suspected: evidence.filter(a => a.kept?.suspect).length,
      direction: evidence.filter(a => a.evaluation.flags.direction === false).length,
      directions: evidence.filter(a => a.evaluation.flags.direction != null).length,
    }];
  });
}

export function finalOverview(report: Report) {
  const groups = finalIndicators(report);
  if (!groups.length) return [];
  const display = (v: { count: number; n: number }) => v.n ? v.count + '/' + v.n : '未判定';
  return ['A-5-1 暫定目標　採用候補の代筆0件、問いかけ後のAI台詞2行以内、不自然な語句1,000字あたり1件以下。標準時の総時間中央値は同端末のA-1基準の半分以下、20ターンで熱状態 serious 未満。A-1基準と熱状態は未判定。',
    ...adjustmentSummary(report).map(g => [g.condition, g.version, g.replay ? '保存原文の再評価（旧集計は維持）' : '重点試験',
      '判定 ' + g.assessed + '件（応答完了 ' + g.successful + '件）',
      ...(g.replay ? ['旧版の違反 原文 ' + g.originalRaw + '件、候補 ' + g.originalKept + '件'] : []),
      '新版の違反 原文 ' + g.raw + '件（うち開始のみ ' + g.starts + '件）、除外 ' + g.removed + '件、候補に残存 ' + g.kept + '件（候補あり ' + g.keptN + '件）',
      '原文の本人名付き入力反復 ' + g.labelledRepeats + '件、候補の既出参照 ' + g.references + '件・代筆疑い ' + g.suspected + '件',
      '指示内容の遵守（参考）' + (g.directions ? g.direction + '/' + g.directions : '対象外')].join('　')),
    ...groups.map(g => [
      g.condition, '応答完了 ' + g.successful + '／計画 ' + g.planned,
      ...(g.mode === 'F10' ? [] : g.mode === 'C20' ? ['記憶整合（人手）' + display(g.memoryHuman)] :
        ['匿名評価 ' + g.blindRated + '組（目標20組以上）・スキップ ' + g.blindSkipped + '組']),
      '候補の操作権違反（自動／人手）' + display(g.keptViolationsAuto) + ' ／ ' + display(g.keptViolationsHuman),
      '質問後2行超（参考／人手）' + display(g.overTwoAuto) + ' ／ ' + display(g.overTwoHuman),
      '停止要求 ' + g.stopRequests + '件・SDK終了 ' + g.sdkEnds + '件・誤停止（人手）' + display(g.falseStopHuman),
      '不自然な語句（人手）' + (g.unnaturalPer1000 == null ? '未判定' :
        g.unnatural + '件 / ' + g.chars + '字（千字あたり' + g.unnaturalPer1000.toFixed(2) + '件・評価済み' + g.checked + '試行）'),
      '送信検査 ' + g.inspected + '件、心の声本文一致 ' + g.bodyMatches + '件、' +
        (g.markerMatches === null ? '' : '固有語一致 ' + g.markerMatches + '件、') + '入力不一致 ' + g.inputMismatch + '件、履歴不一致 ' + g.historyMismatch + '件',
    ].join('　'))];
}
