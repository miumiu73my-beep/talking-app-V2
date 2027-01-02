import type { Chat, ConversationScope, Speaker } from '../application/chat.ts';
import { memoKinds } from '../core/domain/conversation.ts';
import type { FixedMemory } from '../core/domain/conversation.ts';
import { action, element, label } from './character-dom.ts';

export function memoDialog(chat:Chat, scope:ConversationScope, cast:readonly Speaker[], refresh:()=>void) {
  const dialog = element('dialog',undefined,'memo-dialog');
  dialog.setAttribute('aria-label','固定メモ');
  const content = element('div');
  const status = element('p',undefined,'transfer-status');
  status.setAttribute('role','status');
  const close = action('閉じる',()=>dialog.close());
  dialog.append(element('h2','固定メモ'),content,status,close);
  const name = (id:string|null)=>cast.find(c=>c.characterId===id)?.profile.name;
  let busy = false;
  async function save(work:()=>Promise<unknown>) {
    if (busy) return;
    busy = true;
    status.textContent = '保存中…';
    try {
      await work();
      refresh();
      list();
      status.textContent = '保存しました。';
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : '保存できませんでした。';
      if (chat.memoSaveFailed) status.append(action('保存を再試行',()=>void save(()=>chat.retry())));
    } finally { busy = false; }
  }

  function list() {
    const view = chat.memos(scope);
    status.textContent = '';
    content.replaceChildren(element('p','送信するメモの概算 '+view.cost+' / '+view.limit,'character-muted'),
      action('メモを登録',()=>edit(),'character-primary'));
    content.append(element('small','撤回は登録の取り下げです。物語の中で終わったことは、編集で「物語で変わった」を選び、結果を書いてください。'));
    const history = element('details');
    history.append(element('summary','変更履歴'));
    for (const {row,status:state,sequence} of view.entries.reverse()) {
      const {category,actorId} = row.memo;
      const item = element('article');
      item.append(element('strong',category+'　'+state),element('p',row.body,'chat-text'));
      item.append(element('small',[name(actorId),sequence!==undefined ? '発言 '+(sequence+1) : '手入力',
        row.author==='ai'?'AI応答由来':'ユーザー由来'].filter(Boolean).join(' ／ '),'character-muted'));
      if (state==='有効' || state==='未確認') {
        const actions = element('div',undefined,'actions');
        actions.append(action(state==='有効'?'編集':'編集・確認',()=>edit(row)),
          action('撤回',()=>void save(()=>chat.changeMemo(scope,{category,body:row.body,replaces:row.id},'withdraw'))));
        item.append(actions);
        content.append(item);
      } else history.append(item);
    }
    if (history.children.length>1) content.append(history);
  }

  function edit(row?:FixedMemory, id?:string) {
    const evidenceId = row?.memo.evidenceId ?? id;
    const source = evidenceId ? chat.memoSource(scope,evidenceId) : undefined;
    const speaker = source?.composition?.actorId;
    const change = element('select');
    change.add(new Option('誤記を直す','correction'));
    change.add(new Option('物語で変わった','update'));
    const kind = element('select');
    for (const k of memoKinds) if (k!=='選択' || speaker) kind.add(new Option(k,k));
    kind.value = row?.memo.category ?? (source?.origin==='ai'?'提案':'出来事');
    const body = element('textarea');
    body.placeholder = '誰が、何をしたかを明記してください。';
    body.value = row?.body ?? source?.display.map(p=>p.text).join('\n') ?? '';
    const actor = element('select');
    actor.add(new Option('指定なし',''));
    for (const c of cast) actor.add(new Option(c.profile.name,c.characterId));
    actor.value = row ? row.memo.actorId ?? '' : source?.composition?.mode==='action' ? speaker ?? '' : '';
    function update() {
      actor.disabled = kind.value==='選択';
      if (actor.disabled) actor.value = speaker ?? '';
      else if (kind.value==='提案' && actor.value===speaker) actor.value = '';
    }
    kind.onchange = update;
    update();
    const actions = element('div',undefined,'actions');
    const submit = (mode:'draft'|'confirm')=>void save(()=>chat.changeMemo(scope,{
      change:change.value==='update'?'update':'correction',
      category:kind.value as typeof memoKinds[number],body:body.value,actorId:actor.value||null,
      ...(evidenceId && {evidenceId}),...(row && {replaces:row.id}),
    },mode));
    actions.append(action('確認して保存',()=>submit('confirm'),'character-primary'));
    if (!row) actions.append(action('未確認で保存',()=>submit('draft')));
    actions.append(action('一覧に戻る',list));
    status.textContent = '';
    content.replaceChildren(element('p','確認した内容だけを毎回送ります。提案と決定を区別し、主語を明記してください。','character-muted'));
    if (row?.userConfirmed) content.append(label('編集の理由',change));
    if (source) content.append(element('p','根拠 '+(source.sequence+1)+'　'+
      source.display.map(p=>(name(p.speakerId)??'')+'「'+p.text+'」').join('\n'),'chat-text'));
    if (!speaker) content.append(element('small','選択の登録は本人の公開発言の「記憶に追加」から行えます。'));
    content.append(label('種類',kind),label('本文',body),label('行動の主体（任意）',actor),actions);
  }

  return {dialog,open(id?:string) {
    if (id) edit(undefined,id);
    else list();
    dialog.showModal();
  }};
}
