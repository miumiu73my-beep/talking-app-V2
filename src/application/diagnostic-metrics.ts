import { DiagnosticsLog } from '../diagnostics/log.ts';
import { generationMetric } from '../diagnostics/metrics.ts';
import type { GenerationReport } from './generate.ts';

export function createMetrics() {
  const log = new DiagnosticsLog();
  return {
    log,
    report(event: GenerationReport): void {
      log.record({ ...event.comparison, ...generationMetric({ outcome: event.outcome, request: event.generation.request,
        ...(event.promptBuildMs !== undefined ? { promptBuildMs: event.promptBuildMs } : {}),
        ...(event.parserMs !== undefined ? { parserMs: event.parserMs, renderUpdates: event.renderUpdates ?? 0 } : {}),
        prior: event.prior, output: event.generation.raw, timing: event.timing, exactTokens: event.exactTokens }) });
    },
  };
}
