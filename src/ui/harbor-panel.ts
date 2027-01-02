import { excerptFile, excerptSummary } from '../application/excerpt-report.ts';
import { memoFile, memoSummary } from '../application/memo-report.ts';
import { batchFile, batchSummary } from '../application/batch-report.ts';
import { settingsFile, settingsSummary } from '../application/settings-report.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { HarborTrial, TrialVersion } from '../application/harbor-trial.ts';
import { progressOf } from '../application/harbor-trial.ts';
import { dailyFile, dailySummary } from '../application/daily-report.ts';
import { harborFile, harborSummary } from '../application/harbor-report.ts';
import { action, element, label } from './character-dom.ts';

export function harborPanel(session: DiagnosticSession, trial: HarborTrial | undefined,
  perform: (work: () => Promise<void>) => Promise<void>, version:TrialVersion = 'A-5-3') {
  const integrated = version !== 'A-5-3';
  const excerpt = version==='F-3';
  const compare = version==='F-2 AB';
  const memory = version === 'F-2' || compare;
  const batch = version === 'F-1';
  const settings = version === 'E-4';
  const total = excerpt ? 6 : compare ? 4 : memory || batch || settings ? 3 : integrated ? 13 : 10;
  const stages = excerpt ? ['抜粋なし','抜粋あり'] : compare ? ['案A・預かり物','案A・再確認','案B・預かり物','案B・再確認'] : memory ? ['道順','預かり物','再確認'] : batch ? ['長期履歴'] : settings ? ['最小設定','通常設定'] : ['通常会話','長期履歴'];
  const fileFor = excerpt ? excerptFile : memory ? memoFile : batch ? batchFile : settings ? settingsFile : dailyFile;
  const summaryFor = excerpt ? excerptSummary : memory ? memoSummary : batch ? batchSummary : settings ? settingsSummary : dailySummary;
  const title = excerpt ? '会話の抜粋の比較 F-3' : compare ? '記憶活用比較 F-2 AB' : memory ? '固定メモ試験 F-2' : batch ? '履歴一括整理 F-1' : settings ? '設定機能総合試験 E-4' : integrated ? '日常会話総合試験 D-4' : '通常チャット総合試験 A-5-3';
  const node = element('section', undefined, 'comparison-panel');
  node.id = excerpt ? 'excerpt-trial' : compare ? 'memo-ab-trial' : memory ? 'memo-trial' : batch ? 'batch-trial' : settings ? 'settings-trial' : integrated ? 'daily-trial' : 'harbor-trial';
  const runs = session.comparisons;
  const status = element('p');
  status.setAttribute('role','status');
  const note = element('p');
  note.setAttribute('role','alert');
  const bar = element('progress');
  bar.max = total;
  const history = element('select');
  const field = label(integrated ? title+' の履歴' : '通常チャット総合試験の履歴',history);
  const controls = element('div',undefined,'actions');
  const detail = element('div',undefined,'comparison-results');
  const exports = element('div',undefined,'actions');
  const fallback = element('textarea');
  fallback.readOnly = fallback.hidden = true;
  let selected = '';
  let disabled = true;
  let busy = false;
  let paused = false;
  function launch(key?: string, decision?: { id:string; action:'retry' }) {
    if (!trial || disabled) return;
    note.textContent = '';
    paused = false;
    fallback.hidden = true;
    void perform(async () => {
      try {
        const update = (id:string) => { selected = id; refresh(true,true); };
        if (excerpt) await trial.playExcerpt(key,update);
        else if (compare) await trial.playComparison(key,update);
        else if (memory) await trial.playMemory(key,update);
        else if (batch) await trial.playBatch(key,update);
        else if (settings) await trial.playSettings(key,update);
        else if (integrated) await trial.playDaily(key,update);
        else await trial.play(key,update,decision);
      } catch (error) {
        note.textContent = (error instanceof Error ? error.message : '中断しました。') +
          (runs?.needsRetry ? ' 診断で保存を再試行してください。' : '');
      }
    });
  }
  const start = action(title+' を開始', () => launch(), 'character-primary');
  const pause = action('このターンの保存後に中断', () => {
    trial?.pause();
    paused = true;
    pause.disabled = true;
    status.textContent = '保存後に中断します。';
  });
  function save(format:'md'|'json') {
    if (!runs || busy || !selected) return;
    const file = integrated ? fileFor(runs,selected,format,compare) : harborFile(runs.harbor(selected),format);
    fallback.hidden = true;
    void perform(async () => {
      try {
        await session.share(file);
        note.textContent = '共有画面で端末への保存を選んでください。';
      } catch {
        note.textContent = '共有できませんでした。下の欄からコピーしてください。';
        fallback.hidden = false;
        fallback.value = file.content;
        fallback.select();
      }
    });
  }
  const md = action(version+' Markdownを保存', () => save('md'));
  const json = action(version+' JSONを保存', () => save('json'));
  async function copy(format:'md'|'json'|'summary') {
    if (!runs || !selected) return;
    const content = integrated
      ? format === 'summary' ? summaryFor(runs,selected,compare) : fileFor(runs,selected,format,compare).content
      : format === 'summary' ? harborSummary(runs.harbor(selected)) : harborFile(runs.harbor(selected),format).content;
    const title = format === 'summary' ? '要約' : format === 'json' ? 'JSON' : 'Markdown';
    const success = () => { note.textContent = title + 'をコピーしました（' + content.length + '文字）'; };
    fallback.hidden = true;
    try {
      await navigator.clipboard.writeText(content);
      success();
    } catch {
      fallback.hidden = false;
      fallback.value = content;
      fallback.focus();
      fallback.select();
      fallback.setSelectionRange(0,fallback.value.length);
      try {
        if (fallback.value === content && document.execCommand('copy')) {
          fallback.hidden = true;
          success();
          return;
        }
      } catch { /* Clipboard APIs can be disabled in a WebView. */ }
      note.textContent = 'コピー失敗。下の全文を選択してコピーするか、ファイル保存を利用してください。';
    }
  }
  fallback.rows = 8;
  fallback.setAttribute('aria-label','試験結果の全文');
  exports.append(md,json,action('Markdownをコピー',()=>void copy('md')),
    action('JSONをコピー',()=>void copy('json')),action('試験結果の要約をコピー',()=>void copy('summary')));
  node.append(element('h3',title),
    element('p',excerpt ? 'LaylaでHauhauCS版 Qwen3.5-9B Q4_K_Mを選択してください。開始・再開で端末内推論に同意します。合成履歴40往復・固定メモなしで、抜粋なしとありを各3回、計6回だけ生成します。参考警告は試験内で確認し、採用不可は除外して続けます。' : compare ? 'LaylaでHauhauCS版 Qwen3.5-9B Q4_K_Mを選択してください。開始・再開で端末内推論に同意します。宛先と質問者を示す案A、確定メモも再提示する案Bを各2回、独立ルームで実行します。旧3件の再生成はありません。' : memory ? 'LaylaでHauhauCS版 Qwen3.5-9B Q4_K_Mを選択してください。開始・再開で端末内推論に同意し、固定メモ付きの港で独立した3回を実行します。警告は試験内で確認し、採用不可の応答は除外します。' : batch ? 'LaylaでHauhauCS版 Qwen3.5-9B Q4_K_Mを選択してください。開始・再開で端末内推論に同意し、D-4と同じ合成履歴で3回生成します。参考警告は試験内で確認し、採用不可の応答は除外します。' : settings ? 'LaylaでHauhauCS版 Qwen3.5-9B Q4_K_Mを選択してください。開始・再開で端末内推論に同意します。試験専用に名前のみの設定とAU付きの設定を登録し、順に1回・2回生成します。参考警告は試験内で確認し、採用不可は除外して続けます。' : integrated ? '従来のローカルモデルと設定を選択してください。開始・再開で端末内推論に同意し、港の会話10回と合成履歴付き3回を別ルームで実行します。最初の5回は手動採用相当、残りは自動採用。警告は試験専用で確認し、採用不可は除外します。' : 'Laylaで従来のローカルモデルを選択してから開始してください。開始・再開で端末内の推論に同意し、港の10入力を順に送ります。1〜5は手動採用処理、6〜10は自動採用。参考警告は試験専用で手動採用し、採用不可の応答は履歴から除いて続行します。','character-muted'),
    field,bar,status,detail,controls,exports,note,fallback);
  history.onchange = () => {
    selected = history.value;
    note.textContent = '';
    fallback.hidden = true;
    refresh(disabled,busy);
  };
  function refresh(lock:boolean, working:boolean) {
    disabled = lock;
    busy = working;
    const list = (memory || excerpt ? runs?.memoHistory(compare,excerpt) : batch ? runs?.batchHistory() : integrated ? runs?.dailyHistory(settings) : runs?.harborHistory()) ?? [];
    if (!list.some(row => row.id === selected)) selected = list[0]?.id ?? '';
    history.replaceChildren(...list.map(r => new Option(new Date(r.date).toLocaleString('ja-JP') + '　' + r.count + '/'+total,r.id)));
    history.value = selected;
    history.disabled = busy;
    field.hidden = !selected;
    exports.hidden = !selected;
    if (runs?.needsRetry) note.textContent = '保存が完了していません。診断で保存を再試行してください。';
    else if (session.state().blocked && !working) note.textContent = '推論終了が未確認です。Laylaを完全に再起動し、診断で再起動を確認してください。';
    md.disabled = json.disabled = busy || !selected || !!runs?.needsRetry;
    detail.replaceChildren();
    const rooms = selected && runs ? excerpt ? runs.excerptPair(selected) : memory ? runs.memoRooms(selected,compare) : integrated && !batch ? runs.dailyPair(selected,settings) : [runs.harbor(selected)] : [];
    const count = list.find(r => r.id === selected)?.count ?? 0;
    const stage = memory ? Math.min(total-1,count) : rooms.length === 2 && rooms[0] && count>=rooms[0].inputs.length ? 1 : 0;
    const room = rooms[stage];
    bar.value = count;
    const active = trial?.activeVersion===version;
    const state = count === total ? '完了' : active ? paused ? '中断予約済み' : (count+1) + '回目を実行中' :
      room ? room.normal.reason || '中断中' : '開始できます';
    const accepted = rooms.reduce((n,r)=>n+r.data.generations.filter(g=>g.turn?.resolution==='accepted').length,0);
    const fallbackCount = rooms.reduce((n,r)=>n+(r.normal.fallback?.length ?? 0),0);
    status.textContent = (integrated && room ? stages[stage]+'　':'') + state +
      '　処理済み ' + count + ' / '+total+'　採用 ' + accepted + ' ／ 除外 ' + (count-accepted) +
      ' ／ 試験専用手動採用 ' + fallbackCount;
    if (integrated && room && runs && !working) {
      const summary = element('details');
      summary.append(element('summary','試験結果の要約'),element('pre',summaryFor(runs,selected,compare),'chat-text'));
      detail.append(summary);
    }
    start.disabled = disabled || (excerpt && count===total);
    pause.disabled = paused;
    controls.replaceChildren(active ? pause : start);
    if (!room || active || count === total) return;
    const { last } = progressOf(room);
    if (integrated && last && last.state !== 'pending' && last.state !== 'completed')
      detail.append(element('p','再開時は未完了の応答を除外し、再生成せずに続けます。'));
    if (!integrated && last && last.state !== 'pending' && last.state !== 'completed') {
      detail.append(element('p',last.error ?? '応答未完了'));
      const again = action('この入力だけ再生成して続行', () => launch(selected,{ id:last.id, action:'retry' }));
      again.disabled = disabled;
      controls.replaceChildren(again);
    } else {
      const resume = action(version+' を再開', () => launch(selected), 'character-primary');
      resume.disabled = disabled;
      controls.replaceChildren(resume);
    }
  }
  return { node, refresh };
}
