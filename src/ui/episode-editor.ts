import { blankEpisode } from '../application/episodes.ts';
import type { Episodes, EpisodeInput } from '../application/episodes.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Episode, Scenario } from '../core/domain/catalog.ts';
import { action, element, label } from './character-dom.ts';

const episodeFields = [
  ['intro', '短い紹介'], ['time', '開始時刻'], ['place', '開始場所'], ['state', '初期状態'], ['situation', '場面固有の状況'],
  ['dialogue', '最初の台詞'], ['action', '最初の行動描写'], ['narration', '初期ナレーション'], ['notes', '開始時の補足設定'],
] as const;

export function renderEpisodes(service: Episodes, base: Scenario, session: DiagnosticSession, rebase: () => void) {
  const node = element('div');
  const fields = element('fieldset', undefined, 'character-edit-inputs');
  const selector = element('select');
  const defaultChoice = element('select');
  const deleted = element('input');
  deleted.type = 'checkbox';
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const body = element('div');
  let current: Episode | undefined;
  let draft: EpisodeInput = blankEpisode();
  let dirty = false;
  let busy = false;
  let pending = false;

  function drawSelects() {
    const list = service.list(base.id, deleted.checked);
    selector.replaceChildren(new Option(deleted.checked ? '削除済みを選択' : '新しいエピソード', ''), ...list.map(item => new Option(item.name, item.id)));
    selector.value = current?.id ?? '';
    defaultChoice.replaceChildren(new Option('既定を設定しない', ''), ...service.list(base.id).map(item => new Option(item.name, item.id)));
    defaultChoice.value = service.defaultId(base.id) ?? '';
  }
  function allowsDiscard() { return !dirty || window.confirm('未保存の開始エピソードを破棄しますか？'); }
  function reset(id = '') {
    current = service.list(base.id, deleted.checked).find(item => item.id === id);
    draft = current ? { name: current.name, opening: current.opening, details: current.details } : blankEpisode();
    dirty = false;
    drawSelects();
    drawBody();
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    busy = true;
    fields.disabled = retry.disabled = true;
    status.textContent = '保存中…';
    const before = service.version;
    try {
      await session.exclusive(work);
      rebase();
      pending = false;
      status.textContent = '開始設定を保存しました。';
    } catch (error) {
      pending = service.state === 'failed' && (pending || before !== service.version);
      status.textContent = (pending ? '保存失敗。編集内容を保持しています。 ' : '') + (error instanceof Error ? error.message : '保存できませんでした。');
    } finally {
      busy = false;
      fields.disabled = pending;
      retry.hidden = !pending;
      retry.disabled = false;
    }
  }
  function drawBody() {
    body.replaceChildren();
    if (deleted.checked) {
      const item = current;
      if (item) body.append(element('p', item.opening), action('エピソードを復元', () => void run(async () => {
        await service.restore(base, item); reset();
      })));
      return;
    }
    const preview = element('details');
    const text = element('pre');
    preview.append(element('summary', '開始場面のプレビュー'), text);
    const renderPreview = () => {
      if (preview.open) text.textContent = [draft.name, draft.opening, draft.details.narration, draft.details.dialogue, draft.details.action,
        ...draft.details.segments.map(segment => (segment.speakerId ? service.speakers(base.id).find(speaker => speaker.id === segment.speakerId)?.name + '：' : '') + segment.body)]
        .filter(Boolean).join('\n\n');
    };
    preview.ontoggle = renderPreview;
    const mark = () => { dirty = true; status.textContent = '未保存の開始設定があります。'; renderPreview(); };
    const field = (title: string, value: string, set: (value: string) => void, single = false) => {
      const input = element(single ? 'input' : 'textarea');
      input.value = value;
      input.oninput = () => { set(input.value); mark(); };
      return label(title, input);
    };
    const background = element('select');
    background.add(new Option('画像なし', ''));
    service.images().forEach((item, index) => background.add(new Option('登録画像 ' + (index + 1), item.id)));
    background.value = draft.details.backgroundId ?? '';
    background.onchange = () => { draft.details.backgroundId = background.value || null; mark(); };
    const authored = element('details', undefined, 'character-edit-group');
    authored.append(element('summary', '話者付きの作者テキスト'));
    const blocks = element('div');
    const speakers = service.speakers(base.id);
    function renderBlocks() {
      blocks.replaceChildren(...draft.details.segments.map((item, index) => {
        const frame = element('div', undefined, 'character-card-body');
        const kind = element('select');
        const speaker = element('select');
        for (const [value, name] of [['narration', 'ナレーション'], ['dialogue', '台詞'], ['action', '行動']]) kind.add(new Option(name, value));
        kind.value = item.kind;
        speaker.add(new Option('話者を選択', ''));
        for (const value of speakers) speaker.add(new Option(value.name, value.id));
        speaker.value = item.speakerId ?? '';
        speaker.disabled = item.kind === 'narration';
        kind.onchange = () => {
          item.kind = kind.value === 'dialogue' || kind.value === 'action' ? kind.value : 'narration';
          if (item.kind === 'narration') { item.speakerId = null; speaker.value = ''; }
          speaker.disabled = item.kind === 'narration';
          mark();
        };
        speaker.onchange = () => { item.speakerId = speaker.value || null; mark(); };
        frame.append(label('種類', kind), label('話者', speaker), field('作者の本文', item.body, value => { item.body = value; }),
          action('作者テキストを削除', () => { draft.details.segments.splice(index, 1); mark(); renderBlocks(); }));
        return frame;
      }));
    }
    authored.append(blocks, action('作者テキストを追加', () => {
      draft.details.segments.push({ kind: 'narration', speakerId: null, body: '' });
      mark();
      renderBlocks();
    }));
    renderBlocks();
    body.append(field('エピソード名（必須）', draft.name, value => { draft.name = value; }, true),
      field('開始場面・イントロ', draft.opening, value => { draft.opening = value; }),
      ...episodeFields.map(([key, title]) => field(title, draft.details[key], value => { draft.details[key] = value; })),
      authored, label('背景画像', background), preview, action('エピソードを保存', () => void run(async () => {
        const id = await service.save(base, current, draft);
        reset(id);
      }), 'character-primary'), action('編集中のエピソードを取り消す', () => reset(current?.id)));
    const item = current;
    if (item) {
      const move = (delta: -1 | 1) => {
        if (allowsDiscard()) void run(async () => { await service.move(base, item, delta); reset(item.id); });
      };
      body.append(action('上へ', () => move(-1)), action('下へ', () => move(1)),
        action('エピソードを複製', () => {
          if (allowsDiscard()) void run(async () => { reset(await service.duplicate(base, item)); });
        }),
        action('エピソードを削除', () => {
          if (allowsDiscard() && window.confirm('エピソードを削除済みに移しますか？')) void run(async () => { await service.remove(base, item); reset(); });
        }));
    }
  }
  selector.onchange = () => { if (allowsDiscard()) reset(selector.value); else selector.value = current?.id ?? ''; };
  deleted.onchange = () => { if (allowsDiscard()) reset(); else deleted.checked = !deleted.checked; };
  const retry = action('開始設定の保存を再試行', () => void run(async () => { await service.retry(); reset(current?.id); }));
  retry.hidden = true;
  fields.append(label('削除済みエピソード', deleted), label('開始エピソードを編集', selector), label('既定エピソード', defaultChoice),
    action('既定を保存', () => void run(async () => { await service.setDefault(base, defaultChoice.value || null); drawSelects(); })), body);
  node.append(fields, retry, status);
  reset();
  return { title: '開始エピソード', node, dirty: () => dirty || busy, refresh: () => { if (!busy && !dirty) reset(current?.id); } };
}
