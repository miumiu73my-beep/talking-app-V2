import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { HarborTrial } from '../application/harbor-trial.ts';
import { progressOf, assessment, reasons } from '../application/harbor-trial.ts';
import { harborFile } from '../application/harbor-report.ts';
import { action, element, label } from './character-dom.ts';

export function harborPanel(session: DiagnosticSession, trial: HarborTrial | undefined,
  perform: (work: () => Promise<void>) => Promise<void>) {
  const node = element('section', undefined, 'comparison-panel');
  node.id = 'harbor-trial';
  const runs = session.comparisons;
  const status = element('p');
  status.setAttribute('role','status');
  const note = element('p');
  note.setAttribute('role','alert');
  const bar = element('progress');
  bar.max = 10;
  const history = element('select');
  const field = label('通常チャット総合試験の履歴',history);
  const controls = element('div',undefined,'actions');
  const detail = element('div',undefined,'comparison-results');
  const exports = element('div',undefined,'actions');
  const fallback = element('textarea');
  fallback.readOnly = fallback.hidden = true;
  let selected = '';
  let disabled = true;
  let busy = false;
  let paused = false;
  function launch(key?: string, decision?: { id:string; action:'review'|'retry' }) {
    if (!trial || disabled) return;
    note.textContent = '';
    paused = false;
    fallback.hidden = true;
    void perform(async () => {
      try {
        await trial.play(key, id => { selected = id; refresh(true,true); },decision);
      } catch (error) {
        note.textContent = (error instanceof Error ? error.message : '中断しました。') +
          (runs?.needsRetry ? ' 診断で保存を再試行してください。' : '');
      }
    });
  }
  const start = action('通常チャット総合試験 A-5-3 を開始', () => launch(), 'character-primary');
  const pause = action('このターンの保存後に中断', () => {
    trial?.pause();
    paused = true;
    pause.disabled = true;
    status.textContent = '保存後に中断します。';
  });
  function save(format:'md'|'json') {
    if (!runs || busy || !selected) return;
    const file = harborFile(runs.harbor(selected),format);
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
  const md = action('A-5-3 Markdownを保存', () => save('md'));
  const json = action('A-5-3 JSONを保存', () => save('json'));
  exports.append(md,json);
  node.append(element('h3','通常チャット総合試験 A-5-3'),
    element('p','Laylaで従来のローカルモデルを選択してから開始してください。開始・再開で端末内の推論に同意し、港の10入力を順に送ります。1〜5は手動採用処理、6〜10は自動採用。警告時は停止します。','character-muted'),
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
    const list = runs?.harborHistory() ?? [];
    if (!list.some(row => row.id === selected)) selected = list[0]?.id ?? '';
    history.replaceChildren(...list.map(r => new Option(new Date(r.date).toLocaleString('ja-JP') + '　' + r.count + '/10',r.id)));
    history.value = selected;
    history.disabled = busy;
    field.hidden = !selected;
    exports.hidden = !selected;
    if (runs?.needsRetry) note.textContent = '保存が完了していません。診断で保存を再試行してください。';
    else if (session.state().blocked && !working) note.textContent = '推論終了が未確認です。Laylaを完全に再起動し、診断で再起動を確認してください。';
    md.disabled = json.disabled = busy || !selected || !!runs?.needsRetry;
    detail.replaceChildren();
    const room = selected ? runs?.harbor(selected) : undefined;
    const count = list.find(r => r.id === selected)?.count ?? 0;
    bar.value = count;
    const active = !!trial?.running;
    const state = count === 10 ? '完了' : active ? paused ? '中断予約済み' : (count+1) + '回目を実行中' :
      room ? room.normal.reason || '中断中' : '開始できます';
    status.textContent = state + '　採用・保存 ' + count + ' / 10';
    start.disabled = disabled;
    pause.disabled = paused;
    controls.replaceChildren(active ? pause : start);
    if (!room || active || count === 10) return;
    const { last } = progressOf(room);
    const check = last && assessment(room,count,last.id);
    const retry = last && last.state !== 'pending' && (last.state !== 'completed' || check?.blocked);
    if (last && check && (retry || check.warning)) {
      detail.append(element('p',check.issues.map(i => reasons[i.kind] + '　' + i.text).join(' ／ ') || '候補を採用できません。'),
        element('pre',last.audit?.restored ?? last.stop?.kept ?? last.raw));
      const again = action('この入力だけ再生成して続行', () => launch(selected,{ id:last.id, action:'retry' }));
      again.disabled = disabled;
      controls.replaceChildren(again);
      if (!retry) {
        const review = action('警告を確認して手動採用・再開', () => launch(selected,{ id:last.id, action:'review' }));
        review.disabled = disabled;
        controls.prepend(review);
      }
    } else {
      const resume = action('A-5-3 を再開', () => launch(selected), 'character-primary');
      resume.disabled = disabled;
      controls.replaceChildren(resume);
    }
  }
  return { node, refresh };
}
