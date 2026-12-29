import type { Rooms, RoomRequest, RoomRow } from '../application/rooms.ts';
import type { Scenarios } from '../application/scenarios.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { scenarioSettingText } from '../core/domain/scenario-preview.ts';
import { action, element, label } from './character-dom.ts';
import { castRoleLabel } from './cast-chooser.ts';

export function renderRooms(service: Rooms, scenarios: Scenarios, session: DiagnosticSession, openChat: (id: string) => void, editCast: (id:string, issues:string[]) => void) {
  const panel = element('section', undefined, 'character-workspace');
  panel.id = 'rooms';
  const title = element('div', undefined, 'character-heading');
  const create = action('＋ 新規ルーム', () => openCreate(), 'character-primary');
  title.append(element('h2', '物語のルーム'), create, action('港の会話を作成（A-5-3）', () => {
    if (!allows() || !window.confirm('内蔵の港の世界観、シナリオ、人物3人を複製し、通常ルームを新規作成します。')) return;
    const id = crypto.randomUUID();
    void run(() => service.harbor(id), () => { close(); openChat(id); });
  }));
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const archived = element('input');
  archived.type = 'checkbox';
  const layout = element('div', undefined, 'character-layout');
  const catalog = element('div', undefined, 'character-catalog');
  const list = element('div', undefined, 'room-list');
  const side = element('aside');
  side.hidden = true;
  let busy = false;
  let formDirty = false;
  let listKey = '';
  const retry = action('保存を再試行', () => void run(() => service.retry()));
  const allows = () => !busy && (!formDirty || window.confirm('未保存のルーム設定を破棄しますか？'));
  function close() {
    formDirty = false;
    side.hidden = true;
    side.replaceChildren();
    layout.classList.remove('editing-character');
  }
  function attach(node: HTMLElement) {
    side.replaceChildren(node);
    side.hidden = false;
    layout.classList.add('editing-character');
  }
  async function run(work: () => Promise<unknown>, after?: () => void) {
    if (busy) return;
    busy = true;
    status.textContent = '保存中…';
    try { await session.exclusive(async () => { await work(); }); status.textContent = '保存済み'; }
    catch (error) {
      status.textContent = '操作を保存できませんでした。 ' + (error instanceof Error ? error.message : '');
      return;
    } finally { busy = false; draw(); }
    after?.();
  }

  function openCreate(initial?: string) {
    if (!allows()) return;
    close();
    const form = element('form', undefined, 'character-editor');
    const initialValues = scenarios.list();
    const names = element('select');
    names.add(new Option('選択してください', ''));
    for (const item of initialValues) names.add(new Option(item.name + ' ／ ' + item.world, item.id));
    names.value = initial ?? '';
    const episode = element('select');
    const name = element('input');
    name.placeholder = '空欄ならシナリオ名を使用';
    const note = element('p', undefined, 'character-muted');
    const edit = action('配役を設定', () => {
      if (busy || !names.value) return;
      editCast(names.value,service.readiness(names.value, episode.value || null));
    });
    const requestId = crypto.randomUUID();
    const begin = action('ルームを作成', () => form.requestSubmit(), 'character-primary');
    const again = action('作成の保存を再試行', () => form.requestSubmit());
    again.hidden = true;
    let staged: RoomRequest | undefined;
    const validate = () => {
      const issues = service.readiness(names.value, episode.value || null);
      note.textContent = issues.join(' ') || '選んだ設定を新しいルームに保存します。';
      edit.hidden = !names.value || !issues.length;
      begin.disabled = !names.value || issues.length > 0;
    };
    const pick = () => {
      const scenario = service.scenario(names.value);
      episode.replaceChildren(new Option('エピソードなし', ''), ...service.episodes(names.value).map(item => new Option(item.name, item.id)));
      episode.value = scenario?.defaultEpisodeId ?? '';
      name.value = scenario?.name ?? '';
      validate();
    };
    names.onchange = () => { formDirty = false; pick(); };
    episode.onchange = () => { formDirty = true; validate(); };
    name.oninput = () => { formDirty = true; validate(); };
    const submit = async () => {
      if (busy) return;
      const request = staged ?? { id: requestId, scenarioId: names.value, episodeId: episode.value || null,
        name: name.value.trim() || service.scenario(names.value)?.name || '' };
      await run(async () => {
        const before = service.version;
        try { await service.create(request); } catch (error) {
          if (before !== service.version && service.state === 'failed') {
            staged = request;
            names.disabled = episode.disabled = name.readOnly = true;
            begin.hidden = true;
            again.hidden = false;
          }
          throw error;
        }
      }, () => { close(); openChat(request.id); });
    };
    form.onsubmit = event => { event.preventDefault(); void submit(); };
    form.append(element('h3', '新しいルーム'), label('シナリオ', names), label('開始エピソード', episode), label('ルーム名（変更は任意）', name),
      note, edit, begin, again, action('閉じる', () => { if (allows()) close(); }));
    attach(form);
    pick();
  }

  function show(id: string) {
    const result = service.detail(id);
    if (!result) return;
    formDirty = false;
    const { room, changes } = result;
    const data = room.snapshot;
    const view = element('div', undefined, 'character-editor');
    const cast = element('ul');
    for (const member of data.cast) cast.append(element('li', member.profile.name + ' ／ ' + castRoleLabel(member.control)));
    const details = element('details', undefined, 'character-edit-group');
    details.append(element('summary', '保存時の設定'), element('pre', scenarioSettingText(data.world, data.scenario, data.cast)));
    view.append(element('h3', room.name), element('p', data.scenario.name + ' ／ ' + data.world.name),
      cast, element('h4', data.episode?.name ?? 'エピソードなし'));
    if (data.episode) {
      const ep = data.episode;
      view.append(element('p', [ep.opening, ep.details.narration, ep.details.dialogue, ep.details.action,
        ...ep.details.segments.map(item => item.body)].filter(Boolean).join('\n\n'), 'transfer-status'));
    }
    view.append(details, element('p', changes.length ? '最新設定との差分　' + changes.join('、') : '保存時の設定は最新と一致しています。', 'character-muted'),
      element('p', 'ロールプレイ生成は準備中です。', 'character-muted'));
    if (room.deletedAt) view.append(action('ルームを復元', () => void run(() => service.change(id, room.updatedAt, { kind: 'restore' }), () => show(id))));
    else {
      const rename = element('input');
      rename.value = room.name;
      rename.oninput = () => { formDirty = true; };
      view.append(label('ルーム名', rename), action('名前を保存', () => void run(() =>
        service.change(id, room.updatedAt, { kind: 'rename', name: rename.value }), () => show(id))),
      action(room.favorite ? 'お気に入りから外す' : 'お気に入りに追加', () => {
        if (allows()) void run(() => service.change(id, room.updatedAt, { kind: 'favorite' }), () => show(id));
      }), action('アーカイブ', () => {
        if (allows() && window.confirm('このルームをアーカイブしますか？ 会話と設定は保持されます。')) {
          void run(() => service.change(id, room.updatedAt, { kind: 'remove' }), close);
        }
      }), action('最新設定で新しく始める', () => openCreate(data.scenario.id)));
    }
    view.append(action('閉じる', () => { if (allows()) close(); }));
    attach(view);
  }
  function resume(id: string) {
    if (!allows()) return;
    const value = service.detail(id)?.room;
    if (!value) return;
    if (value.deletedAt) { show(id); return; }
    void run(() => service.change(id, value.updatedAt, { kind: 'open' }), () => { close(); openChat(id); });
  }
  function draw() {
    if (panel.closest('[hidden]')) return;
    const unavailable = service.state === 'unloaded';
    create.disabled = unavailable || !scenarios.list().length;
    create.title = create.disabled ? 'Laylaへの接続と、保存済みシナリオが必要です。' : '';
    retry.hidden = service.state !== 'failed';
    const rows = service.list(archived.checked);
    const key = JSON.stringify([rows, unavailable, archived.checked]);
    if (key === listKey) return;
    listKey = key;
    list.replaceChildren(...rows.map((item: RoomRow) => {
      const entry = element('article', undefined, 'character-card-body character-card');
      const child = action(item.deletedAt ? '詳細・復元' : '再開', () => resume(item.id));
      entry.dataset.roomId = item.id;
      entry.append(element('h3', item.name), element('p', item.scenario + ' ／ ' + (item.episode ?? 'エピソードなし')),
        element('p', (item.favorite ? '★ ・ ' : '') + new Intl.DateTimeFormat('ja', { dateStyle: 'medium', timeStyle: 'short' })
          .format(new Date(item.lastUsedAt)), 'character-muted'), child);
      if (!item.deletedAt) entry.append(action('ルーム設定', () => { if (allows()) show(item.id); }));
      return entry;
    }));
    if (!rows.length) list.append(element('p', unavailable ? 'LaylaでSQLiteに接続してください。' :
      archived.checked ? 'アーカイブされたルームはありません。' : 'まだルームがありません。', 'character-empty'));
  }
  archived.onchange = draw;
  catalog.append(label('アーカイブ済み', archived), list);
  layout.append(catalog, side);
  panel.append(title, status, retry, layout);
  session.onChange(draw);
  window.addEventListener('beforeunload', event => {
    if (formDirty) { event.preventDefault(); event.returnValue = ''; }
  });
  draw();
  return { panel, openCreate, resume, close, allows, refresh: draw };
}
