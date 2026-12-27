import type { HarborRun } from './comparison-runs.ts';
import type { TextFile } from './ports/text-export.ts';
import { inputNames } from './comparison-report.ts';
import { normalOptions } from './chat-generation.ts';
import { chatEvaluation } from './chat-evaluation.ts';
import { harborFixture } from './harbor-fixture.ts';
import { assessment, progressOf, reasons } from './harbor-trial.ts';

export function harborReport(room: HarborRun) {
  const { data, normal, inputs } = room;
  const users = data.messages.filter(m => m.origin === 'user');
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
      const automatic = index >= 5;
      const reviewed = !!g && normal.reviewed.includes(g.id);
      const sent = !!g && g.turn?.dispatch !== 'prepared' && g.nativeEnd !== 'not-started';
      const decision = final ? reviewed ? '警告確認後に手動採用' : automatic ? '自動採用' : '手動採用処理' :
        !g ? '入力のみ保存' : g.state !== 'completed' ? '応答未完了' : check?.blocked ? '採用不可' :
        check?.warning ? '警告で保留' : '採用未完了';
      const evaluation = g && sent ? chatEvaluation(scene,input,g.raw,kept ?? '',inputs.slice(0,index)) : null;
      return {
        turn:index+1, attempt:attempt+1, input, messageId:message.id, generationId:g?.id ?? null,
        state:g?.state ?? 'input-only', error:g?.error ?? null, nativeEnd:g?.nativeEnd ?? null,
        dispatch:g?.turn?.dispatch ?? null, request:sent ? g!.request : null,
        raw:g?.raw ?? null, stop:g?.stop ?? null, kept, corrected:audit?.corrected ?? kept,
        changes:audit?.changes ?? [], restored:audit?.restored ?? kept, final,
        evaluation, violations:audit?.violations ?? null, repeats:audit?.repeats ?? null,
        waiting:g?.stop?.decision === 'wait', continuedAfterQuestion:evaluation?.continued ?? null,
        directionObeyed:evaluation?.obeyed ?? null,
        control:check?.issues.some(i => i.kind === 'control') ?? null,
        suspect:check?.issues.some(i => i.kind === 'suspect') ?? null, blocked:check?.blocked ?? null,
        warnings:check?.issues.map(i => ({ ...i, reason:reasons[i.kind] })) ?? [],
        thoughtExcluded:sent && index >= 5 ? !g!.request.some(m => m.content.includes('翡翠の風見鶏')) : null,
        decision, automatic, autoAccepted:automatic ? !!final && !reviewed : null, reviewed,
        ttftMs:timing?.ttftMs ?? null, totalMs:timing?.totalMs ?? null,
        saved: { input:true, generation:!!g, accepted:!!final },
      };
    });
  });
  return { title:'通常チャット総合試験 A-5-3', roomId:room.roomId, createdAt:data.rooms[0]!.createdAt,
    settings:{ ...normalOptions, thoughtPolicy:'P2', context:normal.context, preset:scene.snapshot.scenario.roleplay.preset },
    completed:progressOf(room).done, reason:normal.reason, trials };
}

export function harborFile(room: HarborRun, format: 'json' | 'md'): TextFile {
  const report = harborReport(room);
  const { trials, ...summary } = report;
  const json = (value: unknown) => JSON.stringify(value,null,2);
  const block = (value: unknown) => ['```json',json(value),'```'].join('\n');
  const yes = (value: boolean | null) => value == null ? '—' : value ? 'はい' : 'いいえ';
  const content = format === 'json' ? json(report) : [
    '# ' + report.title, '採用済み ' + report.completed + ' / 10　' + report.reason, block(summary),
    ...trials.flatMap(row => [
      '## ' + row.turn + '回目（試行' + row.attempt + '） ' + inputNames[row.input.mode] + '　' + row.input.body,
      row.decision + ' ／ ' + (row.saved.accepted ? '採用文保存済み' : '採用文なし') +
        ' ／ TTFT ' + (row.ttftMs ?? '—') + ' ms ／ 総生成時間 ' + (row.totalMs ?? '—') + ' ms',
      '原文の操作権違反 ' + yes(row.evaluation?.control ?? null) + ' ／ 候補の違反 ' + yes(row.control) +
        ' ／ 代筆疑い ' + yes(row.suspect) + ' ／ 返答待ち停止 ' + yes(row.waiting) +
        ' ／ 質問後の継続 ' + yes(row.continuedAfterQuestion) + ' ／ 進行指示遵守 ' + yes(row.directionObeyed),
      '心の声の送信除外 ' + yes(row.thoughtExcluded) + ' ／ 自動採用成功 ' + yes(row.autoAccepted) +
        ' ／ 簡体字修正 ' + (row.changes.map(c => c.offset + ' ' + c.from + '→' + c.to).join('、') || 'なし'),
      '警告・拒否理由　' + (row.warnings.map(w => w.reason).join('、') || row.error || 'なし'),
      '最終採用文', row.final ?? '未採用', '送信・原文・停止・復元・修正・評価・保存の全記録', block(row),
    ]),
  ].join('\n\n');
  return { name:'talking-novel-v2-a-5-3-' + room.roomId + '.' + format, content,
    mime:format === 'json' ? 'application/json' : 'text/plain' };
}
