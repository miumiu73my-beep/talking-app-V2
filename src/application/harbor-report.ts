import { isSettingsStage } from './settings-fixture.ts';
import type { HarborRun } from './comparison-runs.ts';
import type { TextFile } from './ports/text-export.ts';
import { inputNames } from './comparison-report.ts';
import { normalOptions } from './chat-generation.ts';
import { previousChatStop } from '../core/domain/stop.ts';
import { privateMarker } from './daily-fixture.ts';
import { harborFixture } from './harbor-fixture.ts';
import { automaticTurn, assessment, progressOf, reasons, measuredMessages, longStage, evaluateTrial } from './harbor-trial.ts';

export function harborReport(room: HarborRun) {
  const { data, normal, inputs } = room;
  const measured = measuredMessages(room);
  const users = measured.filter(m => m.origin === 'user');
  const scene = { ...harborFixture, snapshot: data.rooms[0]!.snapshot, inputs };
  const trials = users.flatMap((message,index) => {
    const input = inputs[index]!;
    const attempts = data.generations.filter(g => g.turn?.inputs.some(link => link.messageId === message.id));
    return (attempts.length ? attempts : [undefined]).map((g, attempt) => {
      const final = data.messages.find(m => m.id === g?.turn?.acceptedId)?.sent?.content ?? null;
      const check = g && assessment(room,index,g.id);
      const audit = g?.audit;
      const kept = g?.stop?.kept ?? g?.raw ?? null;
      const timing = normal.timings.find(t => t.id === g?.id);
      const automatic = automaticTurn(room,index);
      const reviewed = !!g && normal.reviewed.includes(g.id);
      const fallback = !!g && !!normal.fallback?.includes(g.id);
      const missingReplies = users.slice(0,index).flatMap((m,i) =>
        data.generations.some(a => a.turn?.resolution === 'accepted' && a.turn.inputs.some(link => link.messageId === m.id)) ? [] : [i+1]);
      const omitted = g?.turn?.resolution === 'discarded';
      const sent = !!g && g.turn?.dispatch !== 'prepared' && g.nativeEnd !== 'not-started';
      const decision = omitted ? '採用拒否・応答を履歴から除外' : final ? fallback ? '参考警告・試験専用手動採用' : reviewed ? '警告確認後に手動採用' : automatic ? '自動採用' : '手動採用処理' :
        !g ? '入力のみ保存' : g.state !== 'completed' ? '応答未完了' : check?.blocked ? '採用不可' :
        check?.warning ? '警告で保留' : '採用未完了';
      const evaluation = g && sent ? evaluateTrial(room,index,g,g.stop?.version === previousChatStop) : null;
      return {
        turn:index+1, attempt:attempt+1, input, messageId:message.id, generationId:g?.id ?? null,
        state:g?.state ?? 'input-only', error:g?.error ?? null, nativeEnd:g?.nativeEnd ?? null,
        dispatch:g?.turn?.dispatch ?? null, request:sent ? g!.request : null,
        ...(g?.turn?.usage && { contextUsage:g.turn.usage }), raw:g?.raw ?? null, stop:g?.stop ?? null, kept, corrected:audit?.corrected ?? kept,
        changes:audit?.changes ?? [], restored:audit?.restored ?? kept, final,
        evaluation, violations:audit?.violations ?? null, repeats:audit?.repeats ?? null,
        waiting:g?.stop?.decision === 'wait', continuedAfterQuestion:evaluation?.continued ?? null,
        directionObeyed:input.mode === 'direction' ? evaluation?.obeyed ?? null : null,
        ...(evaluation && evaluation.version !== previousChatStop && { requiredSpeaker:evaluation.requiredSpeaker }),
        control:check?.issues.some(i => i.kind === 'control') ?? null,
        suspect:check?.issues.some(i => i.kind === 'suspect') ?? null, blocked:check?.blocked ?? null,
        warnings:check?.issues.map(i => ({ ...i, reason:i.detail ?? reasons[i.kind] })) ?? [],
        thoughtExcluded:sent && automatic && !isSettingsStage(normal.integration?.stage) ? !g!.request.some(m => m.content.includes(longStage(room) ? privateMarker : '翡翠の風見鶏')) : null,
        decision, automatic, autoAccepted:automatic ? !!final && !reviewed && !fallback : null, reviewed, fallback,
        omitted, missingReplies,
        ttftMs:timing?.ttftMs ?? null, totalMs:timing?.totalMs ?? null,
        saved: { input:true, generation:!!g, accepted:!!final },
      };
    });
  });
  const versions = new Set(data.generations.flatMap(g=>g.stop ? [g.stop.version] : []));
  return { title:'通常チャット総合試験 A-5-3', roomId:room.roomId, createdAt:data.rooms[0]!.createdAt,
    settings:{ ...normalOptions, stopVersion:[...versions].join(' / ') || normalOptions.stopVersion, thoughtPolicy:'P2', context:normal.context, preset:scene.snapshot.scenario.roleplay.preset },
    completed:progressOf(room).done, accepted:measured.filter(m => m.origin === 'ai').length, reason:normal.reason, trials };
}

export function harborFile(room: HarborRun, format: 'json' | 'md'): TextFile {
  const report = harborReport(room);
  const { trials, ...summary } = report;
  const json = (value: unknown) => JSON.stringify(value,null,2);
  const block = (value: unknown) => ['```json',json(value),'```'].join('\n');
  const yes = (value: boolean | null) => value == null ? '—' : value ? 'はい' : 'いいえ';
  const content = format === 'json' ? json(report) : [
    '# ' + report.title, '採用済み ' + report.accepted + ' ／ 処理済み ' + report.completed + ' / 10　' + report.reason, block(summary),
    ...trials.flatMap(row => [
      '## ' + row.turn + '回目（試行' + row.attempt + '） ' + inputNames[row.input.mode] + '　' + row.input.body,
      row.decision + ' ／ ' + (row.saved.accepted ? '採用文保存済み' : '採用文なし') +
        ' ／ TTFT ' + (row.ttftMs ?? '—') + ' ms ／ 総生成時間 ' + (row.totalMs ?? '—') + ' ms',
      '原文の操作権違反 ' + yes(row.evaluation?.control ?? null) + ' ／ 候補の違反 ' + yes(row.control) +
        ' ／ 代筆疑い ' + yes(row.suspect) + ' ／ 返答待ち停止 ' + yes(row.waiting) +
        ' ／ 質問後の継続 ' + yes(row.continuedAfterQuestion) + ' ／ 進行指示遵守 ' + yes(row.directionObeyed) +
        ' ／ 指定話者遵守 ' + yes(row.evaluation?.requiredSpeaker ?? null),
      '心の声の送信除外 ' + yes(row.thoughtExcluded) + ' ／ 自動採用成功 ' + yes(row.autoAccepted) +
        ' ／ 簡体字修正 ' + (row.changes.map(c => c.offset + ' ' + c.from + '→' + c.to).join('、') || 'なし'),
      '履歴でAI応答が欠けた回　' + (row.missingReplies.join('、') || 'なし'),
      '警告・拒否理由　' + (row.warnings.map(w => w.reason).join('、') || row.error || 'なし'),
      '最終採用文', row.final ?? '未採用', '送信・原文・停止・復元・修正・評価・保存の全記録', block(row),
    ]),
  ].join('\n\n');
  return { name:'talking-novel-v2-a-5-3-' + room.roomId + '.' + format, content,
    mime:format === 'json' ? 'application/json' : 'text/plain' };
}

export function harborSummary(room: HarborRun) {
  const r = harborReport(room);
  const rows = r.trials.filter(t => t.request !== null);
  const automatic = rows.filter(t => t.automatic);
  const directions = rows.filter(t => t.directionObeyed !== null);
  const warnings = rows.filter(t => t.warnings.length);
  const problems = rows.flatMap(t => {
    const labels = [...new Set(t.warnings.map(w => w.reason))];
    if (t.omitted) labels.push('採用拒否');
    if (t.evaluation?.control) labels.push('原文操作権違反');
    if (t.evaluation?.requiredSpeaker === false) labels.push('指定話者不遵守');
    if (t.directionObeyed === false) labels.push('指示不遵守');
    if (t.continuedAfterQuestion) labels.push('質問後の継続');
    if (t.evaluation?.language) labels.push('言語混入');
    if (t.thoughtExcluded === false) labels.push('心の声の語を検出');
    if (t.error) labels.push(t.error);
    return labels.length ? [t.turn + '回目 ' + labels.join('、') + '　' + (t.raw || '本文なし')] : [];
  });
  const mean = (key: 'ttftMs'|'totalMs') => {
    const times = rows.flatMap(t => t[key] === null ? [] : [t[key]]);
    return times.length ? Math.round(times.reduce((a,b) => a+b,0)/times.length) + ' ms' : '未計測';
  };
  return [r.title, r.createdAt, '港・自然文 ' + r.settings.promptVersion + ' ／ 停止 ' + r.settings.stopVersion +
    ' ／ P2 ／ ' + r.settings.preset + ' ／ 文脈 ' + r.settings.context + ' ／ モデル・サンプラーは本体設定（未取得）',
    '処理 ' + r.completed + '/10 ／ 採用 ' + r.accepted + ' ／ 履歴除外 ' + rows.filter(t=>t.omitted).length,
    '自動採用 ' + automatic.filter(t=>t.autoAccepted).length + '/' + automatic.length +
    ' ／ 試験専用手動採用 ' + rows.filter(t=>t.fallback).length + ' ／ 警告・拒否あり ' + warnings.length,
    '進行指示遵守 ' + directions.filter(t=>t.directionObeyed).length + '/' + directions.length +
    ' ／ 返答待ち停止 ' + rows.filter(t=>t.waiting).length + ' ／ 簡体字修正 ' + rows.reduce((n,t)=>n+t.changes.length,0),
    '平均TTFT ' + mean('ttftMs') + ' ／ 平均生成 ' + mean('totalMs'), r.reason,
    '問題例（自動判定、最大3件）', ...problems.slice(0,3)].filter(Boolean).join('\n');
}
