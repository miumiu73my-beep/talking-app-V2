import type { ContextUsage } from '../core/domain/conversation.ts';
import { chatPrompts } from '../core/domain/catalog.ts';
import { stopText } from '../core/domain/stop.ts';
import { renderChatQuality } from './chat-quality.ts';
import type { BubbleView } from './roleplay-candidate.ts';
import { candidateReview } from './roleplay-candidate.ts';
import type { Chat, ConversationScope } from '../application/chat.ts';
import type { ChatGeneration } from '../application/chat-generation.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element, label } from './character-dom.ts';

function usageText(u: ContextUsage) {
  const range = u.sentMessages ? (u.omitted+1) + '〜' + u.turns + 'ターン目' : 'なし';
  return '文脈使用量（概算・予約込み）' + (u.after+u.reserve) + ' / ' + u.limit +
    ' ／ 送信量（概算）' + u.before + ' → ' + u.after +
    '\n固定設定 ' + u.fixed + ' ／ 送信履歴 ' + u.history + ' ／ 今回の入力・指示 ' + u.current +
    ' ／ 通信分 16 ／ 応答予約 ' + u.reserve +
    '\n送信可能な履歴のうち ' + range + '（' + u.sentMessages + '件）を送信 ／ 古い履歴 ' +
    u.omitted + 'ターン（' + u.omittedMessages + '件）を省略';
}

export function generationLabels(phase: 'preparing' | 'waiting' | 'streaming' | 'draining' | 'stopping' | 'saving' | undefined, blocked: boolean) {
  if (phase === 'preparing') return '送信準備中';
  if (phase === 'waiting') return '応答待ち';
  if (phase === 'streaming') return 'ストリーミング中';
  if (phase === 'draining') return '採用範囲を確定・SDK終了待ち';
  if (phase === 'stopping') return '停止要求中';
  if (phase === 'saving') return '候補を保存中';
  return blocked ? '推論終了未確認。Laylaの完全再起動を確認してください。' : '待機中';
}

export function renderChatGeneration(chat: Chat, service: ChatGeneration, session: DiagnosticSession, scope: ConversationScope, bubbles: BubbleView, follow?: () => (() => void) | undefined,
  historyChanged?: () => void) {
  const node = element('div', undefined, 'chat-generation');
  const phase = element('p', undefined, 'character-muted');
  phase.setAttribute('role', 'status');
  const warning = element('p', undefined, 'character-status');
  const liveText = element('div');
  const parsedProgress = element('small', undefined, 'character-muted');
  const stream = element('div', undefined, 'chat-candidate chat-live');
  stream.append(element('strong', '生成中・未採用'), parsedProgress, liveText);
  const candidates = element('div');
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let candidateVersion = -1;
  let displayed: ReturnType<Chat['candidates']> = [];
  let storageFailed = false;
  let pending = false;
  let disposed = false;
  let previousText = '';
  let streamId = '';
  let completeCount = 0;
  const complete = element('div');
  const partial = element('div');
  liveText.append(complete, partial);
  const archive = element('details');
  archive.append(element('summary', '過去の生成候補'));
  archive.hidden = true;
  const archived = element('div');
  archive.append(archived);
  const clear = (node: HTMLElement) => { bubbles.forget(node); node.replaceChildren(); };


  const start = action('Mockストリーミングを開始', () => {
    if (pending) return;
    pending = true;
    warning.textContent = '';
    refresh();
    void service.runMock(scope).then(undefined, (error: unknown) => {
      warning.textContent = service.state === 'failed' ? '保存失敗。候補と停止状態を保持しています。' :
        error instanceof Error ? error.message : 'Mock生成に失敗しました。';
    }).finally(() => { pending = false; refresh(); });
  });
  start.hidden = !service.mock;
  const perform = (operation: () => Promise<unknown>) => {
    if (pending) return;
    pending = true;
    warning.textContent = '';
    refresh();
    void Promise.resolve().then(operation).then(() => {
      if (!disposed) historyChanged?.();
    }, (error: unknown) => {
      warning.textContent = error instanceof Error ? error.message : '操作に失敗しました。';
    }).finally(() => { pending = false; refresh(); });
  };

  const local = element('input');
  local.checked = service.authorized;
  const choiceStatus = element('small');
  choiceStatus.setAttribute('role', 'status');
  let writing: Promise<boolean> | undefined;
  function persist(choice: Parameters<ChatGeneration['saveChoice']>[1]) {
    choiceStatus.textContent = '設定を保存中…';
    writing = service.saveChoice(scope, choice).then(() => {
      choiceStatus.textContent = 'ルームに保存済み';
      return true;
    }, () => {
      choiceStatus.textContent = warning.textContent = '設定の保存に失敗しました。保存を再試行してください。';
      return false;
    }).finally(() => { writing = undefined; refresh(); });
    refresh();
    return writing;
  }
  const ready = async () => {
    if (writing && !await writing) return false;
    if (disposed || pending) return false;
    if (service.state === 'failed' && !chat.pendingInput(scope)) {
      warning.textContent = '先に保存を再試行してください。';
      refresh();
      return false;
    }
    if (!limit.checkValidity() || limit.valueAsNumber !== service.contextLength) { warning.textContent = "コンテキスト長を確認してください。"; return false; }
    if (service.running || service.blocked || !service.connected) {
      warning.textContent = !service.running && service.blocked ? 'Laylaの完全再起動を確認してください。' :
        !service.connected ? 'Layla未接続です。' : '生成または保存中です。';
      return false;
    }
    if (!service.authorized) {
      if (!window.confirm('Layla本体で端末内のローカルモデルを選択しましたか？ モデル変更は検知できません。変更時はチャットメニューで確認を取り消してください。')) return false;
      service.authorize(true);
      local.checked = service.authorized;
    }
    if (!service.hasPolicy(scope)) {
      auto.checked = window.confirm('このルームで警告のない応答を自動採用しますか？ キャンセルで手動採用になります。選択は保存され、チャットメニューから変更できます。');
      if (!await persist({ autoAccept: auto.checked }) || disposed) return false;
    }
    return service.authorized;
  };
  const send = (target?: string) => {
    try {
      if (!service.authorized) throw new Error('ローカル推論の確認が必要です。入力は保存済みです。');
      const offer = service.offer(scope);
      if (offer.count > 1 && !window.confirm('保存済み入力 ' + offer.count + '件から生成しますか？' +
        (service.thoughtPolicy(scope) === 'P2' ? ' 心の声の本文は除外します。' : ' 心の声の本文も送信します。'))) {
        warning.textContent = '入力を保存しました。未送信です。';
        return;
      }
      perform(() => service.run(scope, service.authorized, target ?? offer.targetId));
    } catch (error) { warning.textContent = error instanceof Error ? error.message : '送信できません。'; }
  };
  local.type = 'checkbox';
  const startLocal = action('ローカル生成を開始', async () => {
    if (await ready()) send();
  });
  local.onchange = () => { service.authorize(local.checked); refresh(); };
  const connection = element('div', undefined, 'chat-generation-status');
  const auto = element('input');
  auto.type = 'checkbox';
  auto.checked = service.autoAccept(scope);
  auto.onchange = () => { void persist({ autoAccept: auto.checked }); };
  const adoption = element('div', undefined, 'chat-generation-status');
  adoption.append(label('警告のない候補を自動採用', auto), choiceStatus);
  adoption.hidden = !service.connected;
  const prompt = element('select');
  for (const version of chatPrompts) prompt.add(new Option(version === 'A-2-4.3' ? version + '（既定）' : version, version));
  prompt.value = service.promptVersion(scope);
  prompt.onchange = () => {
    const promptVersion = chatPrompts.find(v => v === prompt.value);
    if (promptVersion) {
      preview.textContent = '';
      void persist({ promptVersion });
    }
  };
  const promptField = label('自然文プロンプト', prompt);
  if (service.connected) connection.append(label('Layla本体でローカル推論を選択しました', local), startLocal,
    element('small', 'ローカル推論の確認はこの起動中のみ。SDKはモデルの変更を検知できません。変更時はチェックを外して再確認してください。'));
  else if (!service.mock) connection.append(element('p', 'Layla未接続', 'character-muted'));
  const stop = action('停止要求', () => { service.stop(scope); refresh(); });
  const retry = action('候補の保存を再試行', () => void session.exclusive(() => chat.retry()).then(
    () => { choiceStatus.textContent = warning.textContent = ''; candidateVersion = -1; if (!disposed) historyChanged?.(); refresh(); },
    () => { warning.textContent = '候補を保存できませんでした。'; }));
  const phaseText = element('div', undefined, 'chat-generation-status');
  phaseText.append(phase, stop, retry);
  if (service.mock) node.append(element('strong', '開発用Mock・メモリのみ'));
  const plan = element('details');
  const preview = element('pre', undefined, 'chat-text');
  const limit = element('input');
  limit.type = 'number'; limit.required = true; limit.max = "2097152"; limit.min = "256"; limit.step = '1'; limit.value = String(service.contextLength);
  const warningBudget = element('p', undefined, 'character-muted');
  limit.onchange = () => {
    try { service.setContextLength(limit.valueAsNumber); warningBudget.textContent = ''; }
    catch (error) { warningBudget.textContent = error instanceof Error ? error.message : '無効な文脈長です。'; }
  };
  plan.append(element('summary', '送信プレビュー'), label('Layla本体のコンテキスト長', limit), renderChatQuality(service, scope),
    element('small', '文脈量は推定です。Layla本体と同じ設定値を入力してください。'), warningBudget, action('保存済み入力からプレビュー', () => {
    try {
      const { request, count, budget, prefix, variableAt, privacyExcluded } = service.preview(scope);
      const estimate = usageText(budget.usage) + (budget.reason === 'fixed' ? ' ／ 固定設定と応答予約だけで予算超過' : budget.reason ? ' ／ 履歴を除いても今回の入力・指示が収まりません' : '');
      const changed = prefix ? '前回との共通先頭 ' + prefix.commonPrefixChars + '字。完全一致 ' + prefix.commonWholeMessages + '項目。' : '比較できる既存要求はありません。';
      preview.textContent = ['今回の対象入力 ' + count + '件', estimate,
        '非公開・由来不明の履歴を除外 ' + privacyExcluded + '件（予算整理前）',
        privacyExcluded ? '心の声や、その影響を受けた応答、由来を確認できない旧記録は送りません。除外が多い場合は新規P2ルームも利用できます。' : '',
        Object.entries(budget.sections).map(([key, value]) => key + ' ' + value).join(' ／ '),
        changed, variableAt === null ? '' : '可変指示の開始項目 ' + variableAt].filter(Boolean).join('\n') + '\n\n' +
        request.map(message => message.role + '\n' + message.content).join('\n\n');
    } catch (error) { preview.textContent = error instanceof Error ? error.message : '確認できませんでした。'; }
  }), preview);
  const settings = element('details', undefined, 'chat-generation-settings');
  const saved = element('small');
  settings.onchange = () => {
    promptField.hidden = service.mode(scope) !== 'natural';
    preview.textContent = '';
    saved.textContent = '';
  };
  settings.append(element('summary', '生成の詳細設定'), connection, promptField, plan,
    action('生成設定を保存', () => {
      if (!limit.checkValidity() || limit.valueAsNumber !== service.contextLength) { saved.textContent = 'コンテキスト長を確認してください。'; return; }
      void session.exclusive(() => service.saveOptions(scope)).then(() => { saved.textContent = '保存済み'; },
        () => { saved.textContent = '設定の保存に失敗しました。再試行してください。'; });
    }), saved, element('p', '自動採用とプロンプトは変更時にルームへ保存します。文脈長はアプリ共通、方式とプリセットはルーム別。Layla本体の設定は変わりません。', 'character-muted'));
  settings.append(archive);
  node.append(phaseText, start, stream, warning, candidates);

  function refresh() {
    if (disposed) return;
    const pin = follow?.();
    const current = service.live(scope);
    const label = !current && service.running ? '別のルームまたは診断で生成中' : generationLabels(current?.phase, service.blocked);
    if (phase.textContent !== label) phase.textContent = label;
    phase.hidden = label === '待機中';
    local.checked = service.authorized;
    local.disabled = service.running || service.blocked;
    auto.checked = service.autoAccept(scope);
    prompt.value = service.promptVersion(scope);
    promptField.hidden = service.mode(scope) !== 'natural';
    auto.disabled = prompt.disabled = service.running || pending || !!writing;
    stop.hidden = !current;
    stop.disabled = !current || current.phase === 'stopping' || current.phase === 'saving';
    start.disabled = pending || service.blocked || service.running;
    startLocal.disabled = !local.checked || pending || service.blocked || service.running;
    startLocal.title = local.checked ? '' : 'Layla本体のローカル推論を選択し、確認してください。';
    retry.hidden = !!chat.pendingInput(scope) || service.state !== 'failed';
    stream.hidden = !current;
    const text = current?.raw ?? '';
    if (text !== previousText || streamId !== (current?.id ?? '')) {
      if (current?.id !== streamId || !text.startsWith(previousText)) {
        clear(complete);
        completeCount = 0;
        streamId = current?.id ?? '';
      }
      previousText = text;
      clear(partial);
      const preview = current?.preview;
      if (preview) {
        // Continuations can still extend the last item. Only repaint the open tail.
        const stable = Math.max(0, preview.parts.length - 1);
        if (stable < completeCount) { clear(complete); completeCount = 0; }
        if (stable > completeCount) bubbles.render(complete, preview.parts.slice(completeCount, stable));
        completeCount = stable;
        bubbles.render(partial, preview.parts.slice(stable));
        parsedProgress.textContent = preview.uncertain ? ' ／ 話者・形式を確認中' : preview.limited ? ' ／ 先頭100項目' : '';
      } else if (service.mock) partial.textContent = text;
      if (current) service.noteRender(scope, current.id);
    }
    if (candidateVersion !== service.version || (current === null && candidates.dataset.active)) {
      candidateVersion = service.version;
      candidates.dataset.active = current?.id ?? '';
      const rows = chat.candidates(scope).filter(item => item.id !== current?.id);
      // Draft saves also bump dataVersion. Keep open candidate edits intact.
      const unchanged = rows.length === displayed.length && rows.every((item, index) => {
        const prior = displayed[index];
        return prior && item.id === prior.id && item.withdrawn===prior.withdrawn && item.state === prior.state && item.raw === prior.raw &&
          item.nativeEnd === prior.nativeEnd && item.turn?.resolution === prior.turn?.resolution;
      });
      if (unchanged && storageFailed === (service.state === 'failed')) { pin?.(); return; }
      displayed = rows;
      storageFailed = service.state === 'failed';
      const latest = rows[0];
      clear(candidates);
      clear(archived);
      for (const item of rows) {
        const card = element('details', undefined, 'chat-candidate');
        const state = item.error === 'timeout' ? 'タイムアウト' : item.state === 'failed' ? '生成エラー'
          : item.state === 'stopped' ? '停止済み' : item.state === 'completed' ? '生成完了' : item.state === 'pending' ? '送信準備済み' : '中断';
        const source = element('p', item.raw, 'chat-text');
        const resolution = item.turn?.resolution;
        const status = item.withdrawn ? '採用後に取り消し' : resolution === 'accepted' ? '採用済み' : resolution === 'discarded' ? '破棄済み' : '未採用候補';
        const visible = latest === item && (!resolution || resolution === 'open');
        const details = element('details', undefined, 'review-details');
        card.append(element('summary', status + ' ／ ' + state));
        details.append(element('summary', '詳細を確認'), element('strong', '生成原文'), source,
          action(item.stop ? '原文をコピー' : '候補をコピー', () => {
            void (async () => {
              try { await navigator.clipboard.writeText(item.raw); }
              catch {
                const selection = window.getSelection();
                const range = document.createRange();
                range.selectNodeContents(source);
                selection?.removeAllRanges();
                selection?.addRange(range);
              }
            })();
          }));
        if (item.memo) details.append(element('strong','この要求の固定メモ'),element('pre',item.memo,'chat-text'));
        if (item.turn?.usage) details.append(element('pre',usageText(item.turn.usage)));
        if (item.stop) {
          if (item.audit) {
            const a = item.audit;
            details.append(element('strong','停止後候補'), element('pre',item.stop.kept),
              element('strong','簡体字修正後'), element('pre',a.corrected),
              element('p', '原文の簡体字検出 ' + (a.rawLanguage ? 'あり' : 'なし') + ' ／ 入力の反復 ' + a.repeats +
                ' ／ ユーザー台詞 ' + a.violations + ' ／ 修正（先頭0・UTF-16）' +
                a.changes.map(c => c.offset + ' ' + c.from + '→' + c.to).join('、')),
              element('strong','復元後候補'), element('pre',a.restored));
          }
          const accepted = item.turn?.acceptedChars;
          card.append(element('p', stopText(item.stop) + (accepted === undefined ? '' : ' ／ 確定文 ' + accepted + '字'), 'character-muted'));
          if (item.stop.omitted) details.append(element('strong', '省略部分'), element('pre', item.stop.omitted));
          if (item.stop.afterRequest) details.append(element('strong', '停止要求後の受信'), element('pre', item.stop.afterRequest));
        }
        if (item.turn && resolution === 'open' && item.state !== 'pending' && item.state !== 'streaming') {
          const expand = () => {
            if (!card.open || card.querySelector('.candidate-review')) return;
            card.append(candidateReview(service, scope, item.id, item.audit?.restored ?? item.stop?.kept ?? item.raw, ready, perform, bubbles, details));
          };
          card.ontoggle = expand;
          card.open = visible;
          expand();
        } else if (item.turn && resolution === 'discarded') {
          card.append(details);
          card.append(action('同じ入力で再試行', () => perform(() => {
            const offer = service.offer(scope, item.id);
            if (!ready()) return Promise.resolve();
            return service.run(scope, service.authorized, offer.targetId, item.id);
          })));
        } else {
          card.append(details);
          if (!item.turn) {
            for (const name of ['採用', '破棄', '再生成']) {
              const button = action(name, () => {});
              button.disabled = true;
              button.title = '過去の未連携候補または開発用Mockです。';
              card.append(button);
            }
          }
        }
        (visible ? candidates : archived).append(card);
      }
      archive.hidden = !archived.children.length;
    }
    pin?.();
  }
  const unsubscribe = service.subscribe(() => {
    if (timeout !== undefined) return;
    timeout = setTimeout(() => { timeout = undefined; refresh(); }, 65);
  });
  refresh();
  function changedMemos() {
    preview.textContent = '';
    refresh();
  }
  function withdrawal(id:string) {
    const info = chat.withdrawal(scope,id);
    if (!info) return;
    if (info.shared) return element('small','子分岐が引き継いだ応答は取り消せません。');
    const box = element('div',undefined,'actions');
    const unavailable = ()=>pending || !!writing || service.running || service.blocked || service.state!=='saved';
    async function remove(regenerate:boolean) {
      if (unavailable() || disposed) return;
      const current = chat.withdrawal(scope,id);
      if (!current || current.shared) return;
      if (!window.confirm('この応答を会話から外します。原文は生成記録に残ります。'+
          (current.count ? '固定メモ'+current.count+'件も送信されなくなります。' : ''))) return;
      pending = true;
      refresh();
      try {
        await chat.withdrawReply(scope,id);
        if (disposed) return;
        preview.textContent = warning.textContent = '';
        historyChanged?.();
      } catch (error) {
        warning.textContent = error instanceof Error ? error.message : '保存に失敗しました。';
        return;
      } finally { pending = false; refresh(); }
      if (regenerate && await ready()) send();
    }
    for (const regenerate of [true,false]) {
      const button = action(regenerate?'取り消して作り直す':'取り消すだけ',()=>void remove(regenerate));
      button.disabled = unavailable() || (regenerate && !service.connected);
      box.append(button);
    }
    return box;
  }
  return { node, refresh, withdrawal, changedMemos, settings, adoption, thoughtPolicy: () => service.thoughtPolicy(scope), ready, send, connected: service.connected, dispose: () => { disposed = true; unsubscribe(); clearTimeout(timeout); } };
}
