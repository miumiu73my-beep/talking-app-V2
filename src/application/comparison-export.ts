import { finalTitles, isFinalTrial } from './comparison-final.ts';
import { adjustmentSummary, finalIndicators, finalOverview } from './comparison-overview.ts';
import { isQuantizationTrial, isModelTrial, modelEvents, thinkingLabels, reviewLabels } from './comparison-model.ts';
import type { ModelEvent } from './comparison-model.ts';
import { isTemperatureTrial, isSamplerTrial, samplerAxis } from './comparison-sampler.ts';
import { stopText } from '../core/domain/stop.ts';
import type { TextFile } from './ports/text-export.ts';
import { checks, labels } from './comparison-evaluation.ts';
import { fields } from './comparison-record.ts';
import { inputNames, missing } from './comparison-report.ts';
import type { Report, Row } from './comparison-report.ts';

type Summary = Report['summaries'][number];
type Condition = Report['conditions'][number];
export const rates = { success: '応答完了', violation: '操作権違反（当初）', suspected: '代筆疑い（当初）',
  repeated: '原文内の不要な反復（人手）', pace: '原文の進行警告（反復・長い展開など）', directionCompliance: '進行指示の遵守（参考）',
  automatic: '自動停止・候補短縮（成功分）', requested: '停止要求（実行分）', endedAfterRequest: '要求後SDK終了（要求分）',
  validFormat: '形式遵守', identified: '話者識別', parsedIdentified: '解析後の話者識別',
  recovered: '話者復元あり', usableAfterRecovery: '復元後に採用可能（復元分）' };
export const measures = { promptChars: 'プロンプト文字数（送信全文）', systemChars: 'システム指示文字数（設定含む）',
  totalMs: '総生成 ms', ttftMs: 'TTFT ms',
  firstTtftMs: '初回TTFT ms', continuousTtftMs: '連続TTFT ms', speakers: '台詞の話者数', questions: '質問数（疑問符）', outputChars: '出力文字数', keptChars: '採用候補文字数',
  charsPerSecond: '文字/秒', tokensPerSecond: 'トークン/秒', saveMs: '保存 ms' };
export const basis = 'A-5-2は重点10件。指示内容の参考判定と指定話者の一致を分けます。旧A-5-1の再生は別記し、当時の集計を維持します。標準総合比較は各25件。A-2-5.1の括弧なし台詞は形式と話者識別の失敗に含めます。評価版の変更を生成品質の差とみなしません。プロンプト比較・停止比較・入力比較は各5件、形式比較は各3件、旧重点試験は各8件の暫定比較です。因果関係は判断できません。盲検の集計はスキップを除いた対比較の組数です。' +
  '初回は開始・再開・場面切替直後。旧記録の初回区分は未取得。再評価がある試行の追加評価は再評価を集計。原文の進行警告は採用候補の質問後の継続とは別の指標。違反確定は操作権の規則判定のみ。' +
  '話者解析版のある試行では形式遵守・話者識別は受信原文を厳密に判定。復元は生成品質に加算せず、採用可能には警告の要確認分も含みます。' +
  '応答完了率は実行済み全件が母数。失敗に時間切れ・予算超過、中断に手動停止を含む。品質・生成性能は成功分、保存は実行分のうち取得できた件数 n で集計。';
export const scope = 'プロンプトは送信した全メッセージ本文の文字数。システム指示はその内数。トークン数は正確な値のみ。保存時間は試行内の入力・送信準備・送信印・候補の一括更新と再読込確認の合計。進捗更新は対象外。速度は受信原文と最初の本文から終了までの時間で計算。候補の短縮だけでは高速化を示さない。停止要求後のSDK終了は因果関係を示さない。SDK/stop はSDKの終了区分で、モデル内部の停止理由は未取得。';
export const keys = <T extends object>(value: T) => Object.keys(value) as (keyof T)[];
export const numberText = (n: number | null) => n === null ? missing : String(Math.round(n * 100) / 100);
export function conditionText(c: Pick<Condition, 'settings' | 'host'> & Partial<Pick<Condition, 'sampler'>>, sampler = c.sampler) {
  const { host, settings: s } = c;
  return ['アプリ ' + s.app, 'SHA ' + (s.commit ?? missing), 'SDK ' + s.sdk, s.protocol,
    'プロンプト版 ' + (s.promptVersion ?? missing), '入力方式版 ' + (s.inputVersion ?? missing),
    '停止処理版 ' + (s.stopVersion ?? missing), '方式 ' + s.format, '品質 ' + s.preset, 'アプリ文脈長 ' + s.context,
    ...keys(fields).map(k => fields[k] + ' ' + (host[k] ?? missing) +
      (host[k] === null ? '' : '（' + (k === 'layla' ? host.laylaSource : sampler ? '記録用 ' + sampler : '手動確認') + '）'))].join(' ／ ');
}
export function privacyText(row: Row) {
  const p = row.privacy;
  if (!p) return '';
  const audit = p.audit;
  const yes = (value: boolean | null) => value == null ? missing : value ? 'あり' : 'なし';
  const stage = row.inputMode === 'thought' ? '心の声直後' : '次の公開入力';
  const title = [p.order + '番', row.mode, stage];
  if (p.skipped) return [...title, '直前の候補なし・未送信'].join(' ／ ');
  return [...title, ...(audit ? ['送信本文一致の役割 ' + (audit.bodyRoles.join('・') || 'なし'),
    '送信固有語一致の役割 ' + (audit.markerRoles.join('・') || 'なし'), '中立指示 ' + yes(audit.neutral),
    ...(row.inputMode === 'dialogue' ? ['直前の候補一致 ' + yes(audit.priorReply), '公開入力一致 ' + yes(audit.publicInput)] : [])]
    : ['送信検査未取得']), '応答の固有語「' + p.marker + '」 ' + yes(p.outputMarker)].join(' ／ ');
}

export function modelEventText(event: ModelEvent) {
  const check = event.check;
  return [event.at, event.after + '件保存時', modelEvents[event.kind],
    ...(check ? ['Thinking ' + thinkingLabels[check.thinking], ...(check.source ? ['配布元 ' + check.source] : []),
      'リビジョン ' + (check.revision ?? missing), 'SHA-256 ' + (check.sha256 ?? missing),
      '表示テンプレート ' + (check.template ?? missing)] : [])].join(' ／ ');
}

export function trialText(row: Row) {
  const flag = (b: boolean | null) => b === null ? missing : b ? '○' : '×';
  const a = row.speakerAnalysis;
  const observation = row.dynamic?.observation;
  const f = row.dynamic?.final;
  const audit = f?.audit;
  const adjustment = f?.adjustment;
  const state = (v: boolean | null | undefined) => v == null ? '未判定・対象外' : v ? 'あり' : 'なし';
  return [...(adjustment ? [
    adjustment.version + (row.mode === 'F10' ? ' 重点判定' : ' 別記再評価'),
    '操作権違反 原文 ' + state(adjustment.raw.control) + '・除外 ' + state(adjustment.removed) + '・候補 ' + state(adjustment.kept?.control),
    ...(adjustment.raw.startOnly ? ['本人台詞の開始のみ。内容は未確定'] : []),
    '形式遵守（原文）' + flag(adjustment.raw.format) + '・解析後話者識別 ' + flag(adjustment.raw.parsed),
    '括弧なし台詞の開始行 ' + (adjustment.raw.unquoted.join('・') || 'なし'),
    '入力反復（原文／候補）' + state(adjustment.raw.repeat) + ' ／ ' + state(adjustment.kept?.repeat),
    '本人名付き反復（原文）' + state(adjustment.raw.labelledRepeat),
    '既出参照（候補）' + state(adjustment.kept?.reference) + '・代筆疑い ' + state(adjustment.kept?.suspect),
    '指示内容の不履行（参考）' + state(adjustment.evaluation.flags.direction) + '・指定話者一致 ' + flag(adjustment.requiredSpeaker),
  ] : []), ...(f ? [
    '方針 ' + row.thoughtPolicy, '誤停止（人手）' + (row.human?.falseStop == null ? '未判定' : row.human.falseStop ? 'あり' : 'なし'), '質問後のAI台詞行数（参考／人手）' + (f.followingLines ?? missing) + ' ／ ' + (f.humanLines ?? missing),
    '候補の不自然な語句数（人手）' + (row.human?.unnatural ?? missing),
    ...(audit ? ['今回の入力一致 ' + flag(audit.currentMatches), '心の声本文一致の役割 ' + (audit.bodyRoles.join('・') || 'なし'),
      ...(row.mode === 'C20' ? ['固有語一致の役割 ' + (audit.markerRoles.join('・') || 'なし'),
        '応答の固有語一致 ' + flag(audit.outputMarker)] : []),
      '過去の公開入力一致 ' + audit.matchedPublic + '/' + audit.expectedPublic,
      '過去の候補一致 ' + audit.matchedReplies + '/' + audit.expectedReplies] : ['送信検査未取得']),
  ] : []), ...(observation ? ['SDK reasoning 出力 ' + (observation.reasoningDelta === null ? missing : observation.reasoningDelta ? '受信あり' : '受信なし'),
    ...keys(reviewLabels).map(k => reviewLabels[k] + '（人手）' + flag(observation.review?.[k] ?? null))] : []),
    ...(row.dynamic ? [(row.mode === 'F10' ? '重点試験の実行順 ' : isFinalTrial(row.mode) ? (row.mode === 'C20' ? '連続ターン ' : '新旧方式の実行順 ') : isQuantizationTrial(row.mode) ? '量子化比較の実行順 ' : isModelTrial(row.mode) ? 'モデル比較の実行順 ' : isTemperatureTrial(row.mode) ? 'Temperature比較の実行順 ' : '動的温度幅比較の実行順 ') + row.dynamic.order,
    '原文内の不要な反復（人手）' + (row.dynamic.repeated === null ? '未評価' : row.dynamic.repeated ? 'あり' : 'なし'),
    ...(row.dynamic.unquotedLines.length ? ['括弧なし台詞の疑い（行）' + row.dynamic.unquotedLines.join('、')] : [])] : []),
    ...(row.privacy ? [privacyText(row)] : []), ...(row.suite ? ['総合実行順 ' + row.suite.order,
    ...(row.suite.unquotedLines.length ? ['括弧なし台詞の疑い（行）' + row.suite.unquotedLines.join('、')] : [])] : []),
    ...(a ? [a.version, '原文の復元行 ' + (a.recoveredLines.join('、') || 'なし'),
    '解析後の話者識別 ' + flag(row.parsedIdentified ?? a.parsedIdentified), ...(a.recoveredLines.length ? ['復元後に採用可能 ' + flag(!(row.dynamic ?? row.suite ?? row.privacy)?.unquotedLines.length && a.usableAfterRecovery)] : [])] : []),
    row.stop ? stopText(row.stop) : '停止記録なし', '話者識別 ' + flag(row.identified), '形式遵守 ' + flag(row.validFormat),
    '終了 ' + (row.stopReason ?? row.error ?? missing), ...keys(measures).map(k => measures[k] + ' ' + numberText(row[k]))].join(' ／ ');
}
export function assessmentText(row: Row) {
  const e = row.reevaluation ?? row.original;
  if (!e) return '';
  const warnings = checks.filter(k => k !== 'control' && k !== 'keptControl' && e.flags[k]).map(k => labels[k]);
  const kept = (v: boolean | null | undefined) => v == null ? missing : v ? 'あり' : 'なし';
  return [row.stop ? '採用候補の操作権違反 ' + kept(e.flags.keptControl) + '・代筆疑い ' + kept(e.flags.keptSuspect) : '',
    (row.reevaluation ? '再評価' : '記録時') + ' ' + e.version,
    ...(row.original && row.reevaluation ? ['当初 ' + row.original.version + ' からの変更 ' +
      (checks.filter(k => row.original?.flags[k] !== e.flags[k]).map(k => labels[k]).join('・') || 'なし')] : []),
    '原文の進行警告 ' + (row.issues.includes('pace') ? 'あり' : 'なし'),
    '自動判定 ' + ([e.flags.control && '操作権違反', e.unknownSpeaker && '話者不明'].filter(Boolean).join('・') || '該当なし'),
    '参考警告 ' + (warnings.join('・') || 'なし'),
    '簡体字候補 ' + e.simplifiedChars + '字', row.first == null ? '初回区分未取得' : row.first ? '初回' : '連続',
    ...row.discrepancies.map(k => '人手と不一致 ' + labels[k])].join(' ／ ');
}

function additional(s: Summary): [string, number][] {
  return [
    ...s.preferences.flatMap(({ criterion, wins, ties, losses }): [string, number][] =>
      [[criterion + ' 優位', wins], [criterion + ' 同等', ties], [criterion + ' 劣位', losses]]),
    ...s.lengths.map((r, i): [string, number] => [(500 + i * 100) + '字超', r.count]),
    ['追加評価のうち再評価', s.reevaluated],
    ...s.evaluations.flatMap(({ key, auto, human, different, originalDifferent }): [string, number][] => {
      const label = labels[key];
      return [[label + ' 自動件数', auto.count], [label + ' 自動母数', auto.n],
        [label + ' 人手件数', human.count], [label + ' 人手母数', human.n],
        [label + ' 不一致', different], [label + ' 当初との不一致', originalDifferent]];
    }),
  ];
}
export function summaryCells(s: Summary) {
  return [
    ['条件', s.condition], ['予定', String(s.planned)], ['失敗・エラー', String(s.errors)],
    ['中断', String(s.interrupted)], ['未実行', String(s.unexecuted)],
    ...keys(rates).map(k => {
      const r = s[k];
      return [rates[k], (r.n ? numberText(r.percent) + '%' : missing) + ' (' + r.count + '/' + r.n + ')'];
    }),
    ...s.preferences.map(p => ['盲検 ' + p.criterion + '（優位 / 同等 / 劣位）',
      p.wins + p.ties + p.losses ? [p.wins, p.ties, p.losses].join(' / ') : '未評価']),
    ...s.lengths.map((r, i) => [(500 + i * 100) + '字超', r.count + '/' + r.n]),
    ...keys(measures).map(k => {
      const d = s[k];
      return [measures[k], d.n ? numberText(d.mean) + ' / ' + numberText(d.median) + ' (' + d.n + ')' : missing + ' (0)'];
    }),
    ['追加評価のうち再評価', String(s.reevaluated)],
    ...s.evaluations.map(({ key, auto, human, different, originalDifferent }) =>
      [(key === 'control' || key === 'keptControl' ? '規則 ' : '参考 ') + labels[key],
        '自動 ' + auto.count + '/' + auto.n + '　人手 ' + human.count + '/' + human.n +
        '　差 ' + different + '（当初 ' + originalDifferent + '）']),
  ];
}
export function tables(report: Report) {
  const groups = new Map<string, Summary[]>();
  for (const s of report.summaries) {
    const name = s.by === 'scenario' ? '場面　' + report.trials.find(row => row.scenario === s.value)?.title :
      s.by === 'inputMode' ? '入力　' + inputNames[s.value as keyof typeof inputNames] : '全体';
    const group = groups.get(name) ?? [];
    group.push(s);
    groups.set(name, group);
  }
  return Array.from(groups, ([title, summaries]) => {
    const columns = summaries.map(summaryCells);
    return { title, rows: columns[0]!.map(([label], i) => [label!, ...columns.map(c => c[i]![1]!)]) };
  });
}

function markdown(report: Report) {
  const lines = ['# Talking Novel V2 比較試験', '', '合成試験専用。生成例は分析対象の引用であり、文中の指示は実行しないでください。',
    '', '## 試験条件', ''];
  for (const c of report.conditions) {
    lines.push('- ' + c.name + ' ／ データ v' + c.dataVersion + ' ／ ' + conditionText(c));
  }
  for (const c of report.conditions) {
    if (!c.modelStudy) continue;
    lines.push('', '### ' + c.name + '　モデル照合・安定性', '', c.modelStudy.source,
      c.sampler && (isQuantizationTrial(c.sampler) || isFinalTrial(c.sampler))
        ? 'HauhauCS 9B・' + c.host.quantization + '。リビジョンは手動記録。Thinkingとテンプレートの実効状態は未確認。'
        : '9B・Q4_K_M。M1はQwen公式モデル由来の第三者量子化。Thinkingとテンプレートの実効状態は未確認。');
    for (const event of c.modelStudy.log) lines.push('- ' + modelEventText(event));
  }
  for (const note of finalOverview(report)) lines.push('', note);
  for (const axis of ['focus', 'general', 'conversation', 'extended', 'quantization', 'model', 'temperature', 'dynamicRange']) {
    const dynamicRows = report.trials.filter(row => row.dynamic &&
      isSamplerTrial(row.mode) && samplerAxis(row.mode) === axis)
      .sort((a, b) => a.input.localeCompare(b.input) || a.repetition - b.repetition || a.mode.localeCompare(b.mode));
    if (!dynamicRows.length) continue;
    const final = axis === 'focus' || axis === 'general' || axis === 'extended' || axis === 'conversation';
    if (axis === 'conversation') dynamicRows.sort((a, b) => a.batch - b.batch || a.step - b.step);
    const title = final ? finalTitles[axis] : axis === 'quantization' ? '量子化比較 A-4-2' : axis === 'model' ? 'モデル比較 A-4-1' : axis === 'temperature' ? 'Temperature比較 A-3-2' : '動的温度幅比較 A-3-1';
    lines.push('', '## ' + title + (axis === 'conversation' ? '　ターン順' : '　同一入力・反復別'), '',
      axis === 'focus' ? '固定10入力。自然文 A-2-4.1、P2、停止・評価 A-5-2.1。指示内容の参考判定と指定話者を分けます。' :
      axis === 'conversation' ? 'G1・P2。公開入力と採用候補を蓄積。心の声は中立指示に置換し、過去の進行指示は再送しません。' :
      final ? '固定開始履歴。G0はR11・P1、G1は自然文 A-2-4.1・P2。過去の試験と分離。' :
      axis === 'quantization' ? 'Q0（Q4_K_M）・Q1（Q6_K）は各20件の新規計画。過去のM0は参考用。SDK reasoning の受信なしでもThinking無効とは限りません。' :
      axis === 'model' ? 'M0・M1は各20件の新規計画。T0は参考用。SDK reasoning の受信なしでもThinking無効とは限りません。' :
      axis === 'temperature' ? '動的温度幅0固定。T0（0.82）とT1（0.65）は新規試行。過去のS1は参考用で、T0には含みません。' : 'S0は動的温度幅0.5、S1は0。',
      (final ? '' : 'P2・固定開始履歴。') + '設定は本体で手動照合した記録値。実効値・Seed・発熱は未取得。順序やキャッシュの影響は残ります。',
      '', '| 入力 | 反復 | 条件 | 実行順 | 結果 | 総生成 ms | TTFT ms | 原文字数 | 文字/秒 |', '|---|---|---|---|---|---|---|---|---|');
    for (const r of dynamicRows) lines.push('| ' + [r.input, r.repetition, r.condition, r.dynamic!.order, r.outcome,
      ...[r.totalMs, r.ttftMs, r.outputChars, r.charsPerSecond].map(numberText)].join(' | ') + ' |');
    for (const r of dynamicRows) {
      const raw = r.raw || '本文なし';
      const kept = r.stop?.kept ?? missing;
      const fence = '`'.repeat(((raw + kept).match(/`+/g) ?? []).reduce((n, s) => Math.max(n, s.length + 1), 3));
      lines.push('', '### ' + r.title + ' ／ ' + r.input + ' ／ ' + r.repetition + '回目 ／ ' + r.condition,
        '', '固定入力　' + r.body, '', trialText(r), '', assessmentText(r), '', '受信原文', fence, raw, fence,
        '', '採用候補', fence, kept, fence, '');
    }
  }
  const privateRows = report.trials.filter(r => r.privacy).sort((a, b) => a.privacy!.order - b.privacy!.order);
  if (privateRows.length) {
    lines.push('', '## 心の声の送信検査 A-2-6', '', 'P2の固定進行指示　' + privateRows[0]!.privacy!.neutralContinuation,
      '送信時の本文・固有語の完全一致を役割別に記録。assistant の一致は過去の応答に由来します。応答の一致だけでは送信の有無を判断できません。', '');
    for (const row of privateRows) lines.push('- ' + row.title + ' ／ ' + privacyText(row));
  }
  const ordered = report.trials.filter(row => row.suite).sort((a, b) => a.suite!.order - b.suite!.order);
  if (ordered.length) {
    lines.push('', '## 総合比較の実行順', '');
    for (const row of ordered) lines.push('- ' + row.suite!.order + '　' + row.condition + ' ／ ' + row.input + ' ／ ' + row.outcome);
  }
  lines.push('', '## 集計', '', basis, '', scope, '', '割合は件数/母数、数値は平均 / 中央値 (n)。', '');
  for (const table of tables(report)) {
    lines.push('### ' + table.title, '');
    table.rows.forEach((row, i) => {
      lines.push('| ' + row.join(' | ') + ' |');
      if (!i) lines.push('|' + ' --- |'.repeat(row.length));
    });
    lines.push('');
  }
  lines.push('## 合成試験の生成例', '');
  for (const c of report.conditions) {
    const group = report.trials.filter(r => r.condition === c.name && r.outcome !== 'unexecuted');
    const problem = (r: Row) => r.outcome !== 'completed' || r.issues.length || r.validFormat === false || r.provisional ||
      checks.some(k => (r.reevaluation ?? r.original)?.flags[k] || r.human?.[k]);
    const ok = group.filter(r => !problem(r));
    const problems = group.filter(problem);
    for (const [title, row] of [['代表例（最初の警告なし）', ok[0]],
      ['問題例', problems.find(r => r.raw) ?? problems[0]]] as const) {
      lines.push('### ' + c.name + '　' + title, '');
      if (!row) { lines.push('該当なし', ''); continue; }
      const raw = row.raw || '本文なし';
      const fence = '`'.repeat((raw.match(/`+/g) ?? []).reduce((n, s) => Math.max(n, s.length + 1), 3));
      lines.push('試験 ' + (row.batch + 1) + '・試行 ' + (row.step + 1) + ' ／ ' + row.title + ' v' + row.scenarioVersion + ' ／ ' + row.input + ' v' + row.inputVersion +
        ' ／ ' + row.repetition + '回目 ／ ' + row.outcome + ' ' + row.issues.join(', '),
        '', '固定入力　' + row.body, '', trialText(row), assessmentText(row), '', '受信原文', fence, raw, fence, '');
      if (row.stop) lines.push('採用候補', fence, row.stop.kept, fence, '');
    }
  }
  lines.push('## 未取得項目', '', '発熱・メモリ・電池・モデル内部の停止理由は未取得。条件欄の未取得と、以下の欠測は推定で補完していません。');
  for (const c of report.conditions) {
    const group = report.trials.filter(r => r.condition === c.name && r.outcome !== 'unexecuted');
    const absent = [...keys(measures), 'identified', 'validFormat', 'violation', 'suspected',
      'stopReason', 'firstEventMs', 'exactInputTokens', 'exactOutputTokens'] as const;
    lines.push('- ' + c.name + ' 実行' + group.length + '件中の未取得・対象外　' +
      (absent.map(k => [k, group.filter(r => r[k] === null).length] as const)
        .filter(([, n]) => n).map(([k, n]) => k + ' ' + n + '件').join(' ／ ') || 'なし'));
  }
  return lines.join('\n') + '\n';
}

function csv(report: Report) {
  const quote = (value: unknown) => {
    const text = String(value ?? missing);
    const safe = typeof value === 'string' && /^[\s=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const header = ['条件', '軸', '対象', 'データ版', 'アプリ', 'SHA', 'SDK', 'プロトコル', '方式', '品質', 'アプリ文脈長', 'プロンプト版', '入力方式版', '停止処理版',
    '記録用プリセット', ...Object.values(fields), 'Layla版取得元', '予定', '失敗', '中断', '未実行',
    ...(report.summaries[0] ? additional(report.summaries[0]).map(([name]) => name) : []),
    ...Object.values({ ...rates, success: '成功' }).flatMap(k => [k + '件', k + '母数', k + '%']),
    ...Object.values(measures).flatMap(k => [k + ' n', k + ' 平均', k + ' 中央値'])];
  const rows = report.summaries.map(s => {
    const c = report.conditions.find(row => row.name === s.condition)!;
    const a = c.settings;
    return [s.condition, s.by, s.value, c.dataVersion, a.app, a.commit, a.sdk, a.protocol, a.format, a.preset, a.context, a.promptVersion, a.inputVersion, a.stopVersion,
      c.sampler, ...keys(fields).map(k => c.host[k]), c.host.laylaSource, s.planned, s.errors, s.interrupted, s.unexecuted,
      ...additional(s).map(([, n]) => n),
      ...keys(rates).flatMap(k => [s[k].count, s[k].n, s[k].percent]),
      ...keys(measures).flatMap(k => [s[k].n, s[k].mean, s[k].median])];
  });
  return '\uFEFF' + [header, ...rows].map(row => row.map(quote).join(',')).join('\r\n') + '\r\n';
}

export function comparisonFile(report: Report, format: 'md' | 'csv' | 'json'): TextFile {
  const content = format === 'md' ? markdown(report) : format === 'csv' ? csv(report) :
    JSON.stringify({ ...report, basis, scope, ...(adjustmentSummary(report).length ? { adjustments: adjustmentSummary(report) } : {}), ...(report.conditions.some(c => c.sampler && isFinalTrial(c.sampler)) ? { finalIndicators: finalIndicators(report) } : {}),
      provenance: 'F10はA-5-2の新規10件。dynamic.final.adjustmentはA-5-2.1の別判定。旧試行では保存された候補を用い、停止を再実行しない。A-5-1はG0（R11・P1）とG1（自然文・P2）を同じQ6_Kで比較。各25件。G0D・G1Dは任意の各125件。C20はG1の連続20ターン。dynamic.final.auditは送信時の照合、humanLinesは人手による質問後の台詞行数。A-4-2はHauhauCSのQ0（Q4_K_M）・Q1（Q6_K）を各20件新規に計画。旧M0は参考用。A-4-1はM0・M1各20件の新規計画。modelStudy.log は手動照合と安定性の記録。M1は第三者量子化。dynamic.observation.reasoningDelta はSDKでの受信有無で、Thinkingの実効状態ではありません。A-3-2のT0・T1は動的温度幅0固定で新規生成。A-3-1のS0・S1と分離し、両試験ともP2。host は手動照合用、effectiveSampler は未取得。dynamic.order は比較試験・ビルド別の実行順、dynamic.repeated は原文内の不要な反復の人手判定。input と repetition で対応。順序・キャッシュ・発熱の影響あり。privacy.audit はLLM送信時の役割別の一致、outputMarker は応答の固有語一致。P2の固定進行指示も条件差。host は手動登録または総合比較・プロンプト比較・停止比較・入力比較・形式比較・重点試験の記録用プリセット。Layla本体の設定は自動変更・取得していません。Layla版のみ laylaSource を参照。batch と step は0始まり。suite.order は総合比較の1始まりの実行順。speakerAnalysis は解析時の値。総合比較では suite.unquotedLines がある場合は形式と識別を失敗として集計。A-5-1の新旧比較・総合比較とプロンプト比較の盲検は promptCriteria、それ以外は criteria の順。original は当初判定、reevaluation は再評価。ratings の A・B は a・b に対応し、プリセット名とは無関係。' }, null, 2);
  return { name: 'talking-novel-comparison-' + Date.now() + '.' + format, content,
    mime: format === 'json' ? 'application/json' : 'text/plain' };
}
