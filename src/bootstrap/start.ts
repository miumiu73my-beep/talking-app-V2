import { ChatGeneration, normalOptions } from '../application/chat-generation.ts';
import { mockChatServices } from './chat-mock.ts';
import { Chat } from '../application/chat.ts';
import { renderChat } from '../ui/chat-view.ts';
import { renderHome } from '../ui/home-view.ts';
import type { ScreenId } from '../ui/startup-view.ts';
import { ScenarioTransfer } from '../application/scenario-transfer.ts';
import { renderScenarioTransfer } from '../ui/scenario-transfer-view.ts';
import { HarborTrial } from '../application/harbor-trial.ts';
import { Rooms } from '../application/rooms.ts';
import { renderRooms } from '../ui/rooms-view.ts';
import { Episodes } from '../application/episodes.ts';
import { renderEpisodes } from '../ui/episode-editor.ts';
import { ScenarioCasts } from '../application/scenario-cast.ts';
import { renderScenarioCast } from '../ui/scenario-cast-editor.ts';
import { Scenarios } from '../application/scenarios.ts';
import { renderScenarios } from '../ui/scenario-catalog.ts';
import { Worlds } from '../application/worlds.ts';
import { renderWorlds } from '../ui/world-catalog.ts';
import { CharacterTransfer } from '../application/character-transfer.ts';
import { CharacterImages } from '../application/character-images.ts';
import { resizeRaster } from '../adapters/browser-raster.ts';
import { Variants } from '../application/variants.ts';
import { Characters } from '../application/characters.ts';
import { renderCharacterCatalog } from '../ui/character-catalog.ts';
import { hasLaylaBridge } from '../adapters/layla-llm.ts';
import { openLaylaSession } from '../adapters/layla-services.ts';
import { DataTransfer } from '../application/data-transfer.ts';
import { renderDataTransfer } from '../ui/data-transfer-view.ts';
import { getStartupView } from '../application/startup.ts';
import { Generate } from '../application/generate.ts';
import { ComparisonRunner } from '../application/comparison-runner.ts';
import { renderComparison } from '../ui/comparison-view.ts';
import { ComparisonRuns } from '../application/comparison-runs.ts';
import { DiagnosticSession } from '../application/diagnostic-session.ts';
import { measureStorage } from '../application/measured-storage.ts';
import { Saves } from '../application/saves.ts';
import { renderStartup } from '../ui/startup-view.ts';
import { renderDiagnostics } from '../ui/diagnostics-view.ts';
import { createMetrics } from '../application/diagnostic-metrics.ts';

export function start(root: HTMLElement): void {
  const view = getStartupView();
  const host = openLaylaSession();
  const mock = import.meta.env.MODE === 'chat-mock' && !hasLaylaBridge() ? mockChatServices() : undefined;
  const services = { ...host, ...mock };
  const { log, report } = createMetrics();
  const saves = new Saves(measureStorage(services.storage, metric => log.record(metric)));
  const generation = new Generate(services.llm, saves, { report });
  const comparisons = hasLaylaBridge() ? new ComparisonRuns(services.comparisons, saves) : undefined;
  const session = new DiagnosticSession(saves, generation, log, hasLaylaBridge() ? services.exportText : undefined, comparisons);
  const catalog = new Characters(saves);
  const images = new CharacterImages(saves, services.images, resizeRaster);
  const characters = renderCharacterCatalog(catalog, session, new Variants(saves),
    images, new CharacterTransfer(saves, catalog));
  const comparison = renderComparison(session, comparisons && new ComparisonRunner(comparisons, services.llm), () => go('settings'),
    comparisons && new HarborTrial(comparisons, services.llm));
  const diagnostics = renderDiagnostics(session, () => go('comparison'));
  diagnostics.id = 'diagnostics';
  const data = renderDataTransfer(new DataTransfer(saves), session);
  data.id = 'data';
  const casts = new ScenarioCasts(saves, catalog);
  const episodes = new Episodes(saves);
  const scenarioService = new Scenarios(saves);
  const roomService = new Rooms(saves);
  const chat = renderChat(new Chat(saves), images, session, new ChatGeneration(generation, saves, normalOptions), roomService,
    () => go('scenarios', () => showRooms()), () => go('home'), target => go('settings', () => document.getElementById(target)?.scrollIntoView()));
  const openChat = (id:string) => go('chat', () => chat.open(id));
  const rooms = renderRooms(roomService, scenarioService, session, openChat,
    (id, issues) => showScenarios(() => scenarios.editCast(id,issues)));
  const scenarios = renderScenarios(scenarioService, session, images, {
    rooms: roomService, openChat,
    transfer: renderScenarioTransfer(new ScenarioTransfer(saves, scenarioService, catalog), session),
    start: id => go('scenarios', () => showRooms(() => rooms.openCreate(id))),
    sections: (base, rebase) => [renderScenarioCast(casts, base, session, rebase), renderEpisodes(episodes, base, session, rebase)],
  });
  const worlds = renderWorlds(new Worlds(saves), session);
  const storyScreen = document.createElement('div');
  const toolbar = document.createElement('div');
  toolbar.className = 'story-tabs';
  const editTab = document.createElement('button');
  editTab.type = 'button';
  editTab.textContent = 'シナリオ設定';
  editTab.onclick = () => showScenarios();
  const roomsTab = document.createElement('button');
  roomsTab.type = 'button';
  roomsTab.textContent = '物語のルーム';
  roomsTab.onclick = () => showRooms();
  toolbar.append(editTab, roomsTab);
  storyScreen.append(toolbar, scenarios.panel, rooms.panel);
  rooms.panel.hidden = true;
  editTab.setAttribute('aria-pressed', 'true');
  roomsTab.setAttribute('aria-pressed', 'false');
  function showRooms(after?: () => void) {
    if (!scenarios.panel.hidden && !scenarios.canLeave()) return;
    if (!scenarios.panel.hidden) scenarios.close();
    scenarios.panel.hidden = true;
    rooms.panel.hidden = false;
    editTab.setAttribute('aria-pressed', 'false');
    roomsTab.setAttribute('aria-pressed', 'true');
    rooms.refresh();
    after?.();
  }
  function showScenarios(after?: () => void) {
    if (!rooms.panel.hidden && !rooms.allows()) return;
    if (!rooms.panel.hidden) rooms.close();
    scenarios.panel.hidden = false;
    rooms.panel.hidden = true;
    editTab.setAttribute('aria-pressed', 'true');
    roomsTab.setAttribute('aria-pressed', 'false');
    scenarios.refresh();
    after?.();
  }
  function refreshStories() { if (rooms.panel.hidden) scenarios.refresh(); else rooms.refresh(); }
  const settings = document.createElement('div');
  settings.append(diagnostics, data);
  let go: (id: ScreenId, after?: () => void) => boolean;
  const home = renderHome(roomService, scenarioService, session, {
    scenarios: id => go('scenarios', () => showScenarios(id ? () => scenarios.open(id) : undefined)),
    makeScenario: () => go('scenarios', () => showScenarios(() => scenarios.open())),
    rooms: id => go('scenarios', () => showRooms(id ? () => rooms.resume(id) : undefined)),
    makeRoom: () => go('scenarios', () => showRooms(() => rooms.openCreate())),
    characters: () => go('characters'),
    worlds: () => go('worlds'),
    settings: target => go('settings', () => { if (target) document.getElementById(target)?.scrollIntoView(); }),
  });
  go = renderStartup(root, view, {
    home,
    chat: { node: chat.node, close: chat.close, leave: chat.leave },
    characters: { node: characters.panel, leave: characters.canLeave, close: characters.close, refresh: characters.refresh },
    scenarios: { node: storyScreen, leave: () => rooms.panel.hidden ? scenarios.canLeave() : rooms.allows(),
      close: () => { scenarios.close(); rooms.close(); }, refresh: refreshStories },
    worlds: { node: worlds.panel, leave: worlds.canLeave, close: worlds.close, refresh: worlds.refresh },
    settings: { node: settings }, comparison,
  });
  if (mock) {
    const notice = document.createElement('p');
    notice.className = "mock-notice";
    notice.textContent = '開発用Mock。合成データはメモリ内だけで保持します。';
    root.prepend(notice);
  }
  document.title = view.title;
}
