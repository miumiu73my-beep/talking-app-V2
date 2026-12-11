import { ScenarioTransfer } from '../application/scenario-transfer.ts';
import { renderScenarioTransfer } from '../ui/scenario-transfer-view.ts';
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
import { DiagnosticSession } from '../application/diagnostic-session.ts';
import { measureStorage } from '../application/measured-storage.ts';
import { Saves } from '../application/saves.ts';
import { renderStartup } from '../ui/startup-view.ts';
import { renderDiagnostics } from '../ui/diagnostics-view.ts';
import { createMetrics } from '../application/diagnostic-metrics.ts';

export function start(root: HTMLElement): void {
  const view = getStartupView();
  const services = openLaylaSession();
  const { log, report } = createMetrics();
  const saves = new Saves(measureStorage(services.storage, metric => log.record(metric)));
  const generation = new Generate(services.llm, saves, { report });
  const session = new DiagnosticSession(saves, generation, log, hasLaylaBridge() ? services.exportText : undefined);
  renderStartup(root, view);
  const catalog = new Characters(saves);
  const images = new CharacterImages(saves, services.images, resizeRaster);
  const characters = renderCharacterCatalog(catalog, session, new Variants(saves),
    images, new CharacterTransfer(saves, catalog));
  const diagnostics = renderDiagnostics(session);
  diagnostics.id = 'diagnostics';
  const data = renderDataTransfer(new DataTransfer(saves), session);
  data.id = 'data';
  const casts = new ScenarioCasts(saves, catalog);
  const episodes = new Episodes(saves);
  const scenarioService = new Scenarios(saves);
  const rooms = renderRooms(new Rooms(saves), scenarioService, session);
  const scenarios = renderScenarios(scenarioService, session, images, {
    transfer: renderScenarioTransfer(new ScenarioTransfer(saves, scenarioService, catalog), session),
    start: id => { rooms.openCreate(id); rooms.panel.scrollIntoView({ block: 'start' }); },
    sections: (base, rebase) => [renderScenarioCast(casts, base, session, rebase), renderEpisodes(episodes, base, session, rebase)],
  });
  root.append(characters, scenarios.panel, rooms.panel, renderWorlds(new Worlds(saves), session).panel, diagnostics, data);
  document.title = view.title;
}
