import type { DataTransfer } from '../application/data-transfer.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';

export function renderDataTransfer(transfer: DataTransfer, session: DiagnosticSession): HTMLElement {
  const section = document.createElement('section');
  const disclosure = document.createElement('details');
  const title = document.createElement('summary');
  title.textContent = 'データ確認';
  const unavailable = document.createElement('p');
  unavailable.textContent = 'LaylaでSQLiteを読み込むと、バックアップや移行の確認ができます。';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.className = 'transfer-status';
  const actions = document.createElement('fieldset');
  const label = document.createElement('legend');
  label.textContent = 'バックアップ・復元・移行';
  const room = document.createElement('select');
  room.setAttribute('aria-label', '書き出すルーム');
  const point = document.createElement('select');
  point.setAttribute('aria-label', '復元ポイント');
  const file = document.createElement('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.setAttribute('aria-label', 'バックアップJSON');
  const apply = makeButton('プレビューの内容を実行');
  const cancel = makeButton('プレビューを取り消す');
  const backup = makeButton('テキストJSONを共有');
  const checkpoint = makeButton('復元ポイントを作成');
  const txt = makeButton('ルームTXTを共有');
  const markdown = makeButton('ルームMarkdownを共有');
  const readPoint = makeButton('復元ポイントを確認');
  const readBackup = makeButton('V2バックアップを確認');
  const readLegacy = makeButton('Ver.1移行を確認');
  const rows = [group(backup, checkpoint), group(room, txt, markdown), group(point, readPoint),
    group(file, readBackup, readLegacy), group(apply, cancel)];
  actions.append(label, ...rows);
  disclosure.append(title, unavailable, status, actions);
  section.append(disclosure);
  let ready = false;
  let busy = false;

  function refresh() {
    const options = transfer.options();
    const currentRoom = room.value;
    const currentPoint = point.value;
    room.replaceChildren(...options.rooms.map(item => new Option(item.name, item.id)));
    point.replaceChildren(...options.checkpoints.map(item => new Option(item.label, item.id)));
    if (options.rooms.some(item => item.id === currentRoom)) room.value = currentRoom;
    if (options.checkpoints.some(item => item.id === currentPoint)) point.value = currentPoint;
    unavailable.hidden = options.available;
    actions.hidden = !options.available;
    actions.disabled = busy;
    txt.disabled = markdown.disabled = options.rooms.length === 0;
    readPoint.disabled = options.checkpoints.length === 0;
    readBackup.disabled = readLegacy.disabled = !file.files?.length;
    apply.disabled = !ready;
    cancel.disabled = !ready;
  }
  function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    refresh();
    void session.exclusive(action).catch((error: unknown) => {
      status.textContent = error instanceof SyntaxError ? 'JSONを読み込めませんでした。'
        : error instanceof Error ? error.message : '操作を完了できませんでした。';
    }).finally(() => {
      busy = false;
      refresh();
    });
  }
  const share = () => { status.textContent = 'Laylaに共有を依頼しました。保存先でファイルを確認してください。'; };
  const read = (legacy: boolean) => run(async () => {
    ready = false;
    transfer.cancel();
    const selected = file.files?.[0];
    if (!selected || selected.size > 64 * 1024 * 1024) throw new Error('64MiB以内のJSONを選択してください');
    const result = await transfer.preview(await selected.text(), legacy);
    ready = result.ready;
    status.textContent = result.message;
  });
  backup.onclick = () => run(async () => { await session.share(await transfer.backup()); share(); });
  checkpoint.onclick = () => run(async () => {
    await transfer.checkpoint();
    status.textContent = '復元ポイントを保存しました。';
  });
  txt.onclick = () => run(async () => { await session.share(transfer.transcript(room.value, false)); share(); });
  markdown.onclick = () => run(async () => { await session.share(transfer.transcript(room.value, true)); share(); });
  readPoint.onclick = () => run(async () => {
    ready = false;
    status.textContent = await transfer.previewCheckpoint(point.value);
    ready = true;
  });
  readBackup.onclick = () => read(false);
  readLegacy.onclick = () => read(true);
  apply.onclick = () => run(async () => {
    ready = false;
    await transfer.apply();
    status.textContent = 'プレビューで確認した処理を保存しました。';
  });
  const reset = () => {
    ready = false;
    transfer.cancel();
    status.textContent = '';
    refresh();
  };
  cancel.onclick = reset;
  file.onchange = reset;
  disclosure.ontoggle = reset;
  session.onChange(refresh);
  refresh();
  return section;
}

function group(...controls: HTMLElement[]): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'actions';
  row.append(...controls);
  return row;
}

function makeButton(text: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  return button;
}
