import type { Chat, ConversationScope, Speaker } from '../application/chat.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Rooms } from '../application/rooms.ts';
import type { ChatRoom, Message } from '../core/domain/conversation.ts';
import { scenarioSettingText } from '../core/domain/scenario-preview.ts';
import { castRoleLabel } from './cast-chooser.ts';
import { action, element, label } from './character-dom.ts';

function copy(source: () => string, fallback: HTMLTextAreaElement, status: HTMLElement) {
  void (async () => {
    const text = source();
    try {
      await navigator.clipboard.writeText(text);
      status.textContent = 'コピーしました。';
    } catch {
      fallback.value = text;
      fallback.hidden = false;
      fallback.focus();
      fallback.select();
      status.textContent = '原文を選択しました。端末の操作でコピーできます。';
    }
  })();
}
function fallbackArea(name: string) {
  const area = element('textarea');
  area.readOnly = true;
  area.hidden = true;
  area.setAttribute('aria-label', name);
  return area;
}

export function messageTools(message: Message, cast: ReadonlyMap<string, Speaker>, service: Chat, editThought: (text: string, actorId: string) => void,
  memoryAction?:()=>HTMLButtonElement|undefined, withdrawal?:()=>HTMLElement|undefined) {
  const details = element('details', undefined, 'chat-message-menu');
  details.append(element('summary', '原文・操作'));
  details.ontoggle = () => {
    if (!details.open) return;
    while (details.children.length>1) details.lastElementChild!.remove();
    const status = element('p', undefined, 'character-muted');
    status.setAttribute('role', 'status');
    const fallback = fallbackArea('コピー用の会話原文');
    const text = () => message.display.map(part => part.text).join('\n\n');
    const provenance = { user: 'ユーザー入力', ai: 'AI応答', legacy: 'Ver.1移行' }[message.origin];
    const speakers = [...new Set(message.display.flatMap(part => part.speakerId ? [cast.get(part.speakerId)?.profile.name ?? '話者未特定'] : []))];
    details.append(element('p', provenance + ' ／ ' + (speakers.join('、') || '話者指定なし'), 'character-muted'),
      element('pre', text()), action('原文をコピー', () => copy(text, fallback, status)), fallback, status);
    const controls = withdrawal?.();
    if (controls) details.append(controls);
    const add = memoryAction?.();
    if (add) details.append(add);
    const actorId = message.composition?.actorId;
    if (message.composition?.mode === 'thought' && actorId) {
      details.append(action('心の声を下書きに複製して編集', () => editThought(text(), actorId)));
    }
    const record = service.inputRecord(message);
    if (record) {
      const sent = element('details');
      const status = record.status === 'attempted' ? '送信試行の原文（受領未確認）' : '送信履歴（' + record.wire.role + '）';
      sent.append(element('summary', status), element('pre', record.wire.content));
      details.append(sent);
    } else if (message.origin === 'user') details.append(element('p', '送信記録なし', 'character-muted'));
    const candidate = service.origin(message);
    if (candidate) {
      const generated = element('details');
      generated.append(element('summary', '生成元候補 ' + candidate.state), element('pre', candidate.raw));
      details.append(generated);
    }
    const future = element('p', '途中の履歴の編集・削除・巻き戻し・分岐作成は準備中です。', 'character-muted');
    details.append(future);
  };
  return details;
}

export function chatTools(service: Chat, rooms: Rooms, session: DiagnosticSession, room: ChatRoom, scope: ConversationScope,
  jump: (id: string, sequence: number) => void, settings: (target: 'diagnostics' | 'data') => void) {
  const node = element('div');
  const search = element('div', undefined, 'chat-search');
  const keyword = element('input');
  keyword.type = 'search';
  const speaker = element('select');
  speaker.add(new Option('全員', ''));
  room.snapshot.cast.forEach(member => speaker.add(new Option(member.profile.name + ' ／ ' + member.characterId.slice(0, 8), member.characterId)));
  const hit = element('p', undefined, 'character-muted');
  hit.setAttribute('role', 'status');
  let hits: ReturnType<Chat['search']> = [];
  let cursor = 0;
  function select(index: number) {
    const value = hits[index];
    if (!value) return;
    cursor = index;
    hit.textContent = (index + 1) + ' / ' + hits.length + '件　' + value.preview;
    prev.disabled = index === 0;
    next.disabled = index >= hits.length - 1;
    jump(value.id, value.sequence);
  }
  const prev = action('前の一致', () => select(cursor - 1));
  const next = action('次の一致', () => select(cursor + 1));
  prev.disabled = next.disabled = true;
  search.append(label('会話を検索', keyword), label('話者で絞る', speaker), action('検索', () => {
    hits = service.search(scope, keyword.value, speaker.value || null);
    if (hits.length) select(0);
    else { hit.textContent = '一致する会話がありません。'; prev.disabled = next.disabled = true; }
  }), prev, next, hit);
  const details = element('details');
  const snapshot = room.snapshot;
  details.append(element('summary', '保存済みプロフィール・固定設定'));
  details.ontoggle = () => {
    if (!details.open) return;
    while (details.children.length>1) details.lastElementChild!.remove();
    const members = element('ul');
    for (const member of snapshot.cast) members.append(element('li', member.profile.name + ' ／ ' + castRoleLabel(member.control)));
    const differences = rooms.detail(room.id)?.changes ?? [];
    details.append(members, element('p', differences.length ? '最新設定との差分　' + differences.join('、') : '最新設定と一致しています。'),
      element('pre', scenarioSettingText(snapshot.world, snapshot.scenario, snapshot.cast)));
  };
  const info = element('details');
  const start = snapshot.scenario.starting;
  info.append(element('summary', '開始時の情報'), element('p', [snapshot.episode?.name, snapshot.episode?.details.time || start.time,
    snapshot.episode?.details.place || start.place, snapshot.episode?.details.state || start.state].filter(Boolean).join(' ／ ') || '指定なし'));
  const output = fallbackArea('会話書き出しの内容');
  const status = element('p', undefined, 'character-muted');
  status.setAttribute('role', 'status');
  const share = (format: 'txt' | 'markdown') => void (async () => {
    try {
      const file = service.transcript(scope, format);
      if (session.state().hostExport) {
        await session.exclusive(() => session.share(file));
        status.textContent = '共有先でファイルを確認してください。';
      } else {
        output.value = file.content;
        output.hidden = false;
        output.focus();
        output.select();
        status.textContent = '書き出した会話をコピーできます。';
      }
    } catch { status.textContent = '会話を書き出せませんでした。'; }
  })();
  node.append(search, details, info, action('会話をTXTで出力', () => share('txt')), action('会話をMarkdownで出力', () => share('markdown')),
    action('診断', () => settings('diagnostics')), action('バックアップ・復元', () => settings('data')), output, status);
  return node;
}
