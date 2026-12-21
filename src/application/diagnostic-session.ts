import { comparisonScenarios } from '../diagnostics/comparison-scenarios.ts';
import { diagnosticIds } from '../core/domain/system-ids.ts';
import { defaultWorld, scenarioDefaults } from '../core/domain/scenario-settings.ts';
import { createRoomSnapshot } from '../core/domain/snapshot.ts';
import type { DiagnosticsLog } from '../diagnostics/log.ts';
import type { Generate } from './generate.ts';
import type { TextExport, TextFile } from './ports/text-export.ts';
import type { ComparisonRuns } from './comparison-runs.ts';
import type { Saves } from './saves.ts';

const { room: roomId, branch: branchId, scenario: scenarioId, world: worldId } = diagnosticIds;
const prompts = {
  flower: '桜の風景を日本語で一文だけ描写してください。🌸',
  rain: '雨の風景を日本語で一文だけ描写してください。☔',
};

export class DiagnosticSession {
  comparisonScenarios() { return comparisonScenarios(); }

  private busy = false;
  private reading: Promise<void> = Promise.resolve();
  private readonly refreshers: (() => void)[] = [];
  private readonly saves: Saves;
  private readonly generator: Generate;
  private readonly log: DiagnosticsLog;
  private readonly fileExporter: TextExport | undefined;

  readonly comparisons: ComparisonRuns | undefined;

  constructor(saves: Saves, generator: Generate, log: DiagnosticsLog, fileExporter?: TextExport, comparisons?: ComparisonRuns) {
    this.comparisons = comparisons;
    this.saves = saves;
    this.generator = generator;
    generator.subscribe(() => {
      if (!generator.running) for (const refresh of this.refreshers) refresh();
    });
    this.log = log;
    this.fileExporter = fileExporter;
  }

  async exclusive(action: () => Promise<void>): Promise<void> {
    if (this.busy) throw new Error('別の操作を実行中です');
    this.busy = true;
    try { await this.reading; await action(); }
    finally {
      this.busy = false;
      for (const refresh of this.refreshers) refresh();
    }
  }

  async background<T>(read: () => Promise<T>): Promise<T | undefined> {
    const work = this.reading.then(() => this.busy ? undefined : read());
    this.reading = work.then(() => undefined, () => undefined);
    return work;
  }

  onChange(refresh: () => void): void { this.refreshers.push(refresh); }

  async open(): Promise<void> {
    if (this.generator.connection === 'unavailable') return;
    if (this.saves.state === 'unloaded') await this.saves.open();
    if (this.comparisons && !this.comparisons.loaded) await this.comparisons.open();
  }

  state() {
    const connection = this.generator.connection;
    return {
      comparisonReload: !!this.comparisons && !this.comparisons.loaded,
      comparisonRetry: !!this.comparisons?.needsRetry,
      connection, storage: this.saves.state, hostExport: this.fileExporter !== undefined,
      blocked: this.saves.nativeEndUnknown,
      ...this.log.snapshot(),
    };
  }

  async run(kind: keyof typeof prompts, localConfirmed: boolean) {
    if (!localConfirmed || this.generator.connection !== 'layla-bridge') throw new Error('ローカル推論の確認が必要です');
    if (this.generator.running || this.saves.nativeEndUnknown) throw new Error('生成中、または前回の推論終了が未確認です。');
    if (!this.saves.roomOptions().some(room => room.id === roomId)) {
      const now = new Date().toISOString();
      const meta = { createdAt: now, updatedAt: now, deletedAt: null };
      this.saves.edit(data => {
        data.worlds.push({ details: defaultWorld(), ...meta, id: worldId, name: '合成診断', description: '' });
        data.scenarios.push({ ...scenarioDefaults(), ...meta, id: scenarioId, worldId, name: '合成診断', premise: '', goal: '', rules: '' });
        data.rooms.push({ favorite: false, lastUsedAt: now, ...meta, id: roomId, name: '合成診断', activeBranchId: branchId,
          snapshot: createRoomSnapshot(data, scenarioId, null) });
        data.branches.push({ ...meta, id: branchId, roomId, name: '診断', fork: null });
      });
    }
    const candidate = await this.generator.start({
      id: crypto.randomUUID(), roomId, branchId, localConfirmed, timeoutMs: 180_000,
      prompt: {
        fixed: [{ role: 'system', content: 'あなたは日本語の文章を短く書きます。' }],
        confirmed: [], variable: [], input: { role: 'user', content: prompts[kind] },
      },
    });
    return candidate.state;
  }

  stop(): void { this.generator.stop(); }
  async hostRestarted(): Promise<void> {
    await this.comparisons?.confirmHostRestart();
    await this.generator.hostRestarted();
  }
  async retrySave(): Promise<void> {
    if (this.comparisons?.needsRetry) await this.comparisons.retry();
    else await this.saves.flush();
  }
  clear(): void { this.log.clear(); }
  file(format: 'txt' | 'json'): TextFile {
    return {
      name: 'talking-novel-v2-diagnostics.' + format, content: this.log.export(format),
      mime: format === 'txt' ? 'text/plain' : 'application/json',
    };
  }
  async share(file: TextFile): Promise<void> {
    if (!this.fileExporter) throw new Error('Laylaファイル共有は未接続です');
    await this.fileExporter(file);
  }
}
