import type { ChatGeneration } from '../application/chat-generation.ts';
import type { ConversationScope } from '../application/chat.ts';
import { action, element, label } from './character-dom.ts';

type Run = (operation: () => Promise<unknown>) => void;

const issueLabels = {
  format: '形式不正', speaker: '話者不明', incomplete: '不完全', control: '操作権違反', suspect: '代筆の可能性', kind: '台詞と描写の混同', pace: '反復または長い展開',
};

export function candidateReview(service: ChatGeneration, scope: ConversationScope, id: string, raw: string,
  localConfirmed: () => boolean, run: Run) {
  const section = element('div', undefined, 'candidate-review');
  const result = element('div');
  const editor = element('textarea');
  editor.value = raw;
  const editing = element('details');
  const verified = element('input');
  verified.type = 'checkbox';
  const acceptance = action('候補を採用', () => run(() => service.accept(scope, id, editing.open ? editor.value : undefined, verified.checked)));
  const warning = label('警告箇所を確認しました', verified);
  const discard = action('候補を破棄', () => run(() => service.discard(scope, id)));
  const retry = action('同じ入力で再試行', () => run(() => {
    const plan = service.offer(scope, id);
    return service.run(scope, localConfirmed(), plan.targetId, id);
  }));
  const review = () => {
    try {
      const original = service.review(scope, id);
      const assessment = editing.open ? service.review(scope, id, editor.value) : original;
      const prohibited = original.issues.some(issue => issue.kind === 'control');
      acceptance.disabled = assessment.blocked || prohibited || (assessment.warning && !verified.checked) || service.state !== 'saved';
      warning.hidden = !assessment.warning;
      const formatted = assessment.items.slice(0, 100).map(item => {
        const label = { dialogue: '台詞', action: '行動', thought: '心理', narration: '地の文' }[item.part.kind];
        return element('p', label + ' ／ ' + item.part.text, 'chat-text');
      });
      const issues = assessment.issues.slice(0, 40).map(issue =>
        element('li', issue.line + '行目 ／ ' + issueLabels[issue.kind] + ' ／ ' + issue.text, 'chat-text'));
      const summary = element('p', prohibited ? '原文に明確な操作権違反があります。' : assessment.blocked ?
        '採用できません。形式と話者を確認してください。' : assessment.warning ?
        '代筆の可能性があるため確認してください。' : '形式と操作権の検査を通過しました。');
      result.replaceChildren(summary, ...formatted);
      if (issues.length) {
        const list = element('ul');
        list.append(...issues);
        result.append(list);
      }
      if (assessment.items.length > formatted.length || assessment.issues.length > issues.length) {
        result.append(element('p', '表示件数の上限に達しました。候補原文も確認してください。'));
      }
    } catch (error) {
      result.textContent = error instanceof Error ? error.message : '候補を確認できませんでした。';
      acceptance.disabled = true;
    }
  };
  editing.ontoggle = () => { verified.checked = false; review(); };
  editor.oninput = () => { verified.checked = false; acceptance.disabled = true; };
  verified.onchange = review;
  editing.append(element('summary', '候補を修正'), label('構造化した修正文', editor), action('修正文を検査', review));
  section.append(result, editing, warning, acceptance, discard, retry);
  review();
  return section;
}
