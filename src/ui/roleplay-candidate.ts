import type { ChatGeneration } from '../application/chat-generation.ts';
import type { ConversationScope } from '../application/chat.ts';
import type { Message } from '../core/domain/conversation.ts';
import { action, element, label } from './character-dom.ts';

type Run = (operation: () => Promise<unknown>) => void;
type Assessment = ReturnType<ChatGeneration['review']>;
export type BubbleView = { render(row: HTMLElement, parts: Message['display']): void; forget(row: Element): void };

const issueLabels = {
  language: '外国語の可能性', format: '形式不正', speaker: '話者不明・不一致', incomplete: '不完全', control: '操作権違反',
  suspect: '代筆の可能性', kind: '台詞と描写の混同', pace: '反復・質問後の会話継続・長い展開',
};

export function summaryFor(result: Assessment, prohibited: boolean) {
  if (prohibited || result.issues.some(x => x.kind === 'control')) return '操作できない人物の描写があります。採用できません。';
  if (result.issues.some(x => x.kind === 'incomplete')) return '生成が途中で終了しました。';
  if (result.issues.some(x => x.kind === 'kind')) return '台詞と描写が混在しています。';
  if (result.issues.some(x => x.kind === 'language')) return '外国語の可能性があります。原文を確認してください。';
  if (result.blocked) return '形式や話者を特定できない箇所があります。';
  if (result.issues.some(x => x.kind === 'suspect')) return 'ユーザー担当などの反応を代筆した可能性があります。';
  const detail = result.issues.find(x => x.detail)?.detail;
  if (detail) return detail;
  return result.warning ? '反復や展開の長さを確認してください。' : '';
}

export function candidateReview(service: ChatGeneration, scope: ConversationScope, id: string, raw: string,
  localConfirmed: () => Promise<boolean>, run: Run, bubbles: BubbleView, details: HTMLDetailsElement) {
  const section = element('div', undefined, 'candidate-review');
  const result = element('div');
  const editor = element('textarea');
  editor.value = raw;
  const editing = element('details');
  const verified = element('input');
  verified.type = 'checkbox';
  const acceptance = action('候補を採用', () => run(() => service.accept(scope, id, editing.open ? editor.value : undefined, verified.checked)), 'accept-reply');
  const warning = label('警告箇所を確認しました', verified);
  const discard = action('候補を破棄', () => {
    if (!editing.open || editor.value === raw || window.confirm('修正中の内容を破棄しますか？')) run(() => service.discard(scope, id));
  });
  const retry = action('同じ入力で再試行', async () => {
    if (editing.open && editor.value !== raw && !window.confirm('修正中の内容を閉じて再試行しますか？')) return;
    if (!await localConfirmed()) return;
    run(() => service.run(scope, service.authorized, service.offer(scope, id).targetId, id));
  });
  const reasons = element('div');
  details.append(reasons);
  const review = () => {
    try {
      const original = service.review(scope, id);
      const assessment = editing.open ? service.review(scope, id, editor.value) : original;
      const prohibited = original.issues.some(issue => issue.kind === 'control');
      acceptance.disabled = assessment.blocked || prohibited || (assessment.warning && !verified.checked) || service.state !== 'saved';
      warning.hidden = !assessment.warning || prohibited || assessment.blocked;
      acceptance.hidden = prohibited || assessment.blocked;
      editing.hidden = prohibited || original.issues.some(issue => issue.kind === 'incomplete');
      const summary = summaryFor(assessment, prohibited);
      bubbles.forget(result);
      result.replaceChildren();
      if (summary) result.append(element('p', summary, 'review-notice'));
      if (!assessment.blocked && !prohibited) {
        if (assessment.recoveredLines.length) result.append(element('small', '原文の書式にずれがあります。話者を復元した行　' + assessment.recoveredLines.join('、')));
        bubbles.render(result, assessment.items.slice(0, 100).map(item => item.part));
        if (assessment.items.length > 100) result.append(element('small', '先頭100項目を表示。詳細で全文を確認してください。'));
      }
      reasons.replaceChildren();
      const appendIssues = (value: Assessment, title: string) => {
        if (!value.issues.length) return;
        const list = element('ol');
        let index = 0;
        const more = action('次の判定を表示', () => page());
        function page() {
          for (const issue of value.issues.slice(index, index + 40)) {
            list.append(element('li', issue.line + '行目 ／ ' + (issue.detail ?? issueLabels[issue.kind]) + ' ／ ' + issue.text, 'chat-text'));
          }
          index += 40;
          more.hidden = index >= value.issues.length;
        }
        page();
        reasons.append(element('strong', title + ' ' + value.issues.length + '件'), list, more);
      };
      appendIssues(original, '採用候補');
      if (editing.open) appendIssues(assessment, '修正文');
    } catch (error) {
      result.textContent = error instanceof Error ? error.message : '候補を確認できませんでした。';
      acceptance.disabled = true;
    }
  };
  editing.ontoggle = () => { verified.checked = false; review(); };
  editor.oninput = () => { verified.checked = false; acceptance.disabled = true; };
  verified.onchange = review;
  editing.append(element('summary', '候補を修正'), label('構造化した修正文', editor), action('修正文を検査', review));
  section.append(result, warning, acceptance, retry, discard, editing, details);
  review();
  return section;
}
