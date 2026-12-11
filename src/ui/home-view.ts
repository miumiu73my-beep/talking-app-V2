import type { Rooms } from '../application/rooms.ts';
import type { Scenarios } from '../application/scenarios.ts';
import type { DiagnosticSession } from '../application/diagnostic-session.ts';
import { action, element } from './character-dom.ts';

type Actions = {
  scenarios: (id?: string) => void; makeScenario: () => void; rooms: (id?: string) => void; makeRoom: () => void;
  characters: () => void; worlds: () => void; settings: (section?: 'diagnostics' | 'data') => void;
};

export function renderHome(rooms: Rooms, scenarios: Scenarios, session: DiagnosticSession, actions: Actions) {
  const node = element('section', undefined, 'character-workspace story-home');
  const hero = element('div', undefined, 'home-hero');
  const text = element('div');
  const storage = element('p', undefined, 'character-muted');
  storage.setAttribute('role', 'status');
  const heroActions = element('div', undefined, 'actions');
  let recentId: string | undefined;
  const resume = action('前回のルームから再開', () => { if (recentId) actions.rooms(recentId); }, 'character-primary');
  const newRoom = action('＋ 新規ルーム', actions.makeRoom);
  const newScenario = action('＋ 新規シナリオ', actions.makeScenario);
  heroActions.append(resume, newRoom, newScenario);
  text.append(element('h2', '物語をひらく'), storage, heroActions);
  hero.append(text);

  const recent = element('div', undefined, 'home-rows');
  const favorites = element('div', undefined, 'home-rows');
  const list = element('div', undefined, 'home-rows');
  const group = (title: string, content: HTMLElement, link: HTMLButtonElement) => {
    const region = element('div', undefined, 'home-group');
    const heading = element('div', undefined, 'character-heading');
    heading.append(element('h3', title), link);
    region.append(heading, content);
    return region;
  };
  const recentRegion = group('最近の物語', recent, action('ルーム一覧', () => actions.rooms()));
  const favoritesRegion = group('お気に入りシナリオ', favorites, action('シナリオを管理', () => actions.scenarios()));
  const scenarioRegion = group('シナリオ一覧', list, action('すべて表示', () => actions.scenarios()));
  const management = element('div', undefined, 'home-links');
  management.append(action('キャラクター管理', actions.characters), action('世界観・設定集', actions.worlds),
    action('診断', () => actions.settings('diagnostics')), action('バックアップ・復元', () => actions.settings('data')));
  node.append(hero, recentRegion, favoritesRegion, scenarioRegion, management);
  let viewKey = '';

  function draw() {
    if (node.hidden) return;
    const state = session.state();
    const ready = state.storage !== 'unloaded';
    const label = { unloaded: 'SQLite未確認', saved: '保存済み', dirty: '未保存', saving: '保存中', failed: '保存失敗・再試行できます' };
    storage.textContent = (state.connection === 'unavailable' ? 'Layla未接続' : 'Layla') + ' ／ ' + label[state.storage];
    const stories = rooms.list().slice(0, 6);
    const all = scenarios.list({ recent: true });
    const stars = all.filter(item => item.favorite).slice(0, 5);
    const samples = all.slice(0, 6);
    recentId = stories[0]?.id;
    resume.disabled = !recentId;
    resume.title = recentId ? '' : '最近のルームがありません。';
    newRoom.disabled = !all.length;
    newRoom.title = all.length ? '' : '保存済みのシナリオが必要です。';
    newScenario.disabled = !ready || !scenarios.worlds().length;
    newScenario.title = ready ? '世界観の登録が必要です。' : 'Laylaの保存先への接続が必要です。';
    if (!newScenario.disabled) newScenario.title = '';
    const key = JSON.stringify([ready, stories, stars, samples]);
    if (viewKey === key) return;
    viewKey = key;
    recent.replaceChildren(...stories.map(item => linkRow(item.name, item.scenario + ' ／ ' + (item.episode ?? 'エピソードなし'), () => actions.rooms(item.id))));
    if (!stories.length) recent.append(element('p', ready ? 'シナリオから新しい物語を始められます。' : 'Laylaで保存領域を開くと、最近の物語が表示されます。', 'character-muted'));
    favoritesRegion.hidden = !stars.length;
    favorites.replaceChildren(...stars.map(item => linkRow(item.name, item.world, () => actions.scenarios(item.id))));
    list.replaceChildren(...samples.map(item => linkRow(item.name, item.world, () => actions.scenarios(item.id))));
    if (!samples.length) list.append(element('p', 'キャラクターと世界観を登録して、最初のシナリオを作成できます。', 'character-muted'));
  }

  session.onChange(draw);
  draw();
  return { node, refresh: draw };
}

function linkRow(title: string, detail: string, open: () => void) {
  const row = action('', open, 'home-row');
  row.append(element('strong', title), element('span', detail));
  return row;
}
