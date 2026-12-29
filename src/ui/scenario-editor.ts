import type { Scenarios } from '../application/scenarios.ts';
import { blankScenario } from '../application/scenarios.ts';
import type { CharacterImages } from '../application/character-images.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import type { Scenario } from '../core/domain/catalog.ts';
import { styleOptions } from '../core/domain/scenario-settings.ts';
import { charCount } from '../core/domain/profile-preview.ts';
import { scenarioSettingPreview } from '../core/domain/scenario-preview.ts';
import { action, element, label, settingSections } from './character-dom.ts';
import { thumbnailView } from './character-thumbnails.ts';

export type ScenarioSection = { title: string; node: HTMLElement; saveCast?: () => Promise<boolean>; dirty?: () => boolean; dispose?: () => void; refresh?: () => void };
export function renderScenarioEditor(service: Scenarios, session: DiagnosticSession, images: CharacterImages, base: Scenario | undefined,
  extras: ScenarioSection[], close: (id?: string) => void, launch: (id:string) => void) {
  const draft = base ? structuredClone(base) : blankScenario();
  const form = element('form', undefined, 'character-editor scenario-form');
  const mainFields = element('fieldset', undefined, 'character-edit-inputs');
  const status = element('p', undefined, 'character-status');
  status.setAttribute('role', 'status');
  const preview = element('pre');
  const count = element('p', undefined, 'character-muted');
  const fallback = element('textarea');
  fallback.hidden = true;
  fallback.readOnly = true;
  fallback.setAttribute('aria-label', 'コピー用シナリオ原稿');
  let dirty = false;
  let busy = false;
  let pending = false;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  const thumbs = thumbnailView(id => session.background(() => images.display(id)));
  const { basic, advanced } = settingSections('名前と世界観だけで保存できます');
  mainFields.append(basic, advanced);

  const changed = () => {
    dirty = true;
    status.textContent = base ? '「会話を始める」とシナリオと配役の変更も保存されます。' : '未保存の変更があります。';
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 130);
  };
  const field = (title: string, initial: string, set: (value: string) => void, single = false, required = false) => {
    const input = element(single ? 'input' : 'textarea');
    input.value = initial;
    input.required = required;
    const metric = element('small', charCount(initial) + '文字', 'character-muted');
    input.oninput = () => { set(input.value); metric.textContent = charCount(input.value) + '文字'; changed(); };
    const result = label(title, input);
    result.append(metric);
    return result;
  };
  const checked = (title: string, initial: boolean, set: (value: boolean) => void) => {
    const input = element('input');
    input.type = 'checkbox';
    input.checked = initial;
    input.onchange = () => { set(input.checked); changed(); };
    return label(title, input);
  };
  function section(title: string, ...children: HTMLElement[]) {
    const block = element('details', undefined, 'character-edit-group');
    block.append(element('summary', title), ...children);
    return block;
  }
  function detail(title: string, ...children: HTMLElement[]) {
    advanced.append(section(title, ...children));
  }
  const select = <T extends string>(title: string, values: readonly T[], names: string[], initial: T, set: (value: T) => void) => {
    const control = element('select');
    values.forEach((item, index) => control.add(new Option(names[index] ?? item, item)));
    control.value = initial;
    control.onchange = () => { const value = values.find(value => value === control.value); if (value) { set(value); changed(); } };
    return label(title, control);
  };
  function imageField(title: string, initial: string | null, set: (id: string | null) => void) {
    const holder = element('div');
    const input = element('select');
    input.add(new Option('画像なし', ''));
    service.images().forEach(({ id, mime }, i) => input.add(new Option('登録画像 ' + (i + 1) + ' ・ ' + mime, id)));
    input.value = initial ?? '';
    const draw = () => {
      if (holder.firstElementChild instanceof HTMLElement) thumbs.forget(holder.firstElementChild);
      const graphic = element('div', input.value ? '画像プレビュー' : '画像なし', 'character-gallery-image');
      holder.replaceChildren(graphic);
      if (input.value) thumbs.watch(graphic, input.value);
    };
    input.onchange = () => { set(input.value || null); changed(); draw(); };
    draw();
    const content = element('div');
    content.append(label(title, input), holder);
    return content;
  }
  const name = field('シナリオ名（必須）', draft.name, value => { draft.name = value; }, true, true);
  detail('一覧の表示・分類',
    field('短い紹介', draft.listing.intro, value => { draft.listing.intro = value; }),
    field('ジャンル', draft.listing.genre, value => { draft.listing.genre = value; }, true),
    field('タグ（読点・カンマ区切り）', draft.listing.tags.join('、'), value => { draft.listing.tags = value.split(/[、,\n]/).map(tag => tag.trim()).filter(Boolean); }, true),
    checked('お気に入り', draft.listing.favorite, value => { draft.listing.favorite = value; }),
    imageField('登録済みカバー画像', draft.listing.coverId, value => { draft.listing.coverId = value; }));
  const world = element('select');
  world.required = true;
  world.add(new Option('選択してください', ''));
  for (const item of service.worlds()) world.add(new Option(item.name, item.id));
  world.value = draft.worldId;
  world.disabled = !!base;
  // Keep the shared starting state separate from the optional episode opening.
  basic.append(name, label('所属する世界観（必須）', world),
    field('シナリオの概要', draft.premise, value => { draft.premise = value; }),
    field('開始場面', draft.starting.state, value => { draft.starting.state = value; }));
  if (draft.story.notes.trim() && !draft.premise.trim()) {
    basic.append(element('p', '以前の自由記述は「詳細設定」の「自由記述・補足設定」にあります。', 'character-muted'));
  }
  basic.append(element('p', base
    ? '開始場面は全エピソード共通です。個別のイントロは「開始エピソード」で設定できます。'
    : '開始場面は全エピソード共通です。配役や個別のイントロは保存後に設定できます。', 'character-muted'));
  const lore = element('div');
  const loreInputs = () => {
    lore.replaceChildren(...service.relatedLore(draft.worldId).map(book => checked('参照するロア　' + book.name,
      draft.loreIds.includes(book.id), value => {
        draft.loreIds = value ? [...draft.loreIds, book.id] : draft.loreIds.filter(id => id !== book.id);
      })));
  };
  world.onchange = () => { draft.worldId = world.value; draft.loreIds = []; loreInputs(); changed(); };
  loreInputs();
  advanced.append(lore);
  detail('人物関係', field('人物関係', draft.story.relationships, value => { draft.story.relationships = value; }),
    field('固定する人物関係・展開', draft.story.fixedRelationships, value => { draft.story.fixedRelationships = value; }));
  detail('背景・ゴール',
    field('シチュエーション', draft.story.situation, value => { draft.story.situation = value; }),
    field('背景', draft.story.background, value => { draft.story.background = value; }),
    field('物語の方向性', draft.story.direction, value => { draft.story.direction = value; }),
    field('ゴール', draft.goal, value => { draft.goal = value; }));
  detail('固定ルール・禁止事項', field('固定ルール', draft.rules, value => { draft.rules = value; }),
    field('禁止事項', draft.story.prohibitions, value => { draft.story.prohibitions = value; }));
  const style = draft.roleplay;
  detail('文章スタイル',
    select('視点', styleOptions.viewpoint, ['指定なし', '一人称', '二人称', '三人称'], style.viewpoint, value => { style.viewpoint = value; }),
    select('時制', styleOptions.tense, ['指定なし', '現在形', '過去形'], style.tense, value => { style.tense = value; }),
    select('文章スタイル', styleOptions.style, ['バランス型', '台詞中心', '小説型', '自由指定'], style.style, value => { style.style = value; }),
    field('スタイルの補足', style.styleText, value => { style.styleText = value; }),
    field('台詞・行動・心理の割合', style.proportions, value => { style.proportions = value; }));
  detail('展開速度・返信量',
    select('展開速度', styleOptions.pace, ['普通', 'ゆっくり', '速い'], style.pace, value => { style.pace = value; }),
    select('返信の方針', styleOptions.preset, ['標準', '高速', '品質重視'], style.preset, value => { style.preset = value; }),
    select('AIの進行の積極性', styleOptions.initiative, ['普通', '控えめ', '積極的'], style.initiative, value => { style.initiative = value; }),
    field('返信量の目安', style.replySize, value => { style.replySize = value; }, true),
    checked('モブの作成を許可', style.allowExtras, value => { style.allowExtras = value; }),
    checked('選択肢表示を希望', style.choices, value => { style.choices = value; }),
    element('p', '新しく作るルームに適用します。Layla本体の推論設定は変わりません。', 'character-muted'));
  const start = section('開始時の詳細');
  for (const [key, title] of [['time', '開始時刻'], ['place', '開始場所'], ['relationships', '初期の人物関係'], ['notes', '開始時の補足設定']] as const) {
    start.append(field(title, draft.starting[key], value => { draft.starting[key] = value; }));
  }
  advanced.append(start);
  detail('背景・表示設定',
    imageField('登録済み背景画像', draft.display.backgroundId, value => { draft.display.backgroundId = value; }),
    field('チャット表示形式の希望', draft.display.chatStyle, value => { draft.display.chatStyle = value; }, true),
    field('キャラクターの表示設定', draft.display.characters, value => { draft.display.characters = value; }),
    checked('インフォボックスを希望', draft.display.infobox, value => { draft.display.infobox = value; }),
    element('p', '表示設定は保存されます。画像付き完全復元は未対応です。', 'character-muted'));
  detail('自由記述・補足設定', field('自由記述', draft.story.notes, value => { draft.story.notes = value; }),
    field('シナリオ固有の補足', draft.story.supplement, value => { draft.story.supplement = value; }));
  const cast = extras.find(extra => extra.saveCast);
  let castPanel: HTMLDetailsElement | undefined;
  for (const extra of extras) {
    const panel = section(extra.title, extra.node);
    panel.ontoggle = () => { if (panel.open) extra.refresh?.(); };
    if (extra === cast) castPanel = panel;
    mainFields.append(panel);
  }
  const check = section('設定確認', count, preview);
  const readiness = element('p', undefined, 'character-muted');
  if (base) check.append(readiness);
  advanced.append(check);
  function refreshPreview() {
    const value = scenarioSettingPreview(service.world(draft.worldId), draft);
    count.textContent = value.chars + '文字・推定 ' + value.tokens + 'トークン（UTF-8バイト数÷4）';
    if (check.open) {
      preview.textContent = value.text;
      if (base) readiness.textContent = service.readiness(base.id, base.defaultEpisodeId).join(' ') || '開始条件を満たしています。';
    }
  }
  check.ontoggle = refreshPreview;
  refreshPreview();
  const unsaved = () => dirty || extras.some(value => value.dirty?.());
  const unload = (event: BeforeUnloadEvent) => { if (unsaved()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload', unload);
  function dispose() {
    window.removeEventListener('beforeunload', unload);
    clearTimeout(previewTimer);
    thumbs.reset();
    extras.forEach(item => item.dispose?.());
  }
  const allowed = () => !busy && (!unsaved() || window.confirm(pending
    ? '保存できなかった変更はメモリに残ります。編集を閉じますか？' : '未保存の入力を破棄しますか？'));
  const commands = element('div', undefined, 'character-editor-actions');
  const save = action('シナリオを保存', () => form.requestSubmit(), 'character-primary');
  const retry = action('保存を再試行', () => void submit(true));
  retry.hidden = true;
  const archive = () => JSON.stringify({ format: 'talking-novel-v2-scenario-draft', input: draft }, null, 2);
  function showCast(issues: string[] = []) {
    if (!castPanel) return;
    castPanel.open = true;
    status.textContent = issues.join(' ');
    castPanel.scrollIntoView({ block:'start' });
  }
  let resumeStart = false;
  const begin = () => submit(false,true);
  if (base && cast) {
    const beginButton = action('会話を始める', () => void begin(), 'character-primary');
    beginButton.title = 'シナリオと配役を保存し、既定の開始設定で新しいルームを作ります。';
    commands.append(beginButton);
    save.classList.remove('character-primary');
  }
  commands.append(save, retry, action('閉じる', () => { if (allowed()) close(); }));
  const tools = element('div', undefined, 'actions');
  advanced.append(tools);
  tools.append(action('入力をコピー', () => {
    fallback.value = archive();
    void navigator.clipboard?.writeText(fallback.value).then(() => { status.textContent = '入力をコピーしました。'; },
      () => { fallback.hidden = false; fallback.focus(); fallback.select(); });
    if (!navigator.clipboard) { fallback.hidden = false; fallback.focus(); fallback.select(); }
  }), action('未保存入力を退避', () => void session.exclusive(() => session.share({
    name: 'talking-novel-v2-scenario-draft.json', mime: 'application/json', content: archive(),
  })).then(() => { status.textContent = '共有先で原稿を確認してください。'; },
    () => { status.textContent = '共有できませんでした。入力のコピーを試してください。'; })));
  async function submit(isRetry: boolean, starting = false) {
    if (busy || (pending && !isRetry)) return;
    if (isRetry) starting = resumeStart;
    if (extras.some(item => item.dirty?.() && (!starting || item !== cast))) {
      status.textContent = starting ? '開始エピソードを保存または取り消してください。' : '配役・エピソードの編集中の入力を先に保存または取り消してください。';
      return;
    }
    if (!isRetry && !draft.name.trim()) {
      status.textContent = 'シナリオ名を入力してください。';
      name.querySelector('input')?.focus();
      return;
    }
    busy = true;
    mainFields.disabled = save.disabled = retry.disabled = true;
    status.textContent = '保存中…';
    let version = service.version;
    let id = base?.id;
    try {
      if (starting && base && cast?.saveCast) {
        if (!await cast.saveCast()) { showCast(); return; }
        const issues = service.readiness(base.id,base.defaultEpisodeId);
        if (issues.length) { showCast(issues); return; }
        version = service.version;
      }
      if (!starting || dirty || isRetry) {
        await session.exclusive(async () => {
          if (isRetry) await service.retry();
          else if (base) await service.update(base, draft);
          else id = await service.create(draft);
        });
      }
      dirty = pending = false;
      status.textContent = '';
      if (!starting) { close(id); return; }
      if (base) Object.assign(base,service.detail(base.id));
    } catch (error) {
      pending = service.state === 'failed' && (pending || version !== service.version);
      resumeStart = starting;
      retry.hidden = !pending;
      if (pending) commands.before(tools);
      status.textContent = (pending ? '保存失敗。入力を保持しています。 ' : '') + (error instanceof Error ? error.message : '保存できませんでした。');
      return;
    } finally {
      busy = false;
      mainFields.disabled = save.disabled = pending;
      retry.disabled = false;
    }
    if (id) launch(id);
  }
  form.onsubmit = event => { event.preventDefault(); void submit(false); };
  form.append(element('h3', base ? 'シナリオを編集' : 'シナリオを作成'), mainFields, status, fallback, commands);
  return { form, allowed, dispose, showCast, begin, id:base?.id };
}
