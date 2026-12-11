import { DiagnosticsLog } from '../diagnostics/log.ts';
import { generationMetric } from '../diagnostics/metrics.ts';
import type { GenerationReport } from './generate.ts';

export function createMetrics() {
  const log = new DiagnosticsLog();
  return {
    log,
    report(event: GenerationReport): void {
      log.record(generationMetric({ outcome: event.outcome, request: event.generation.request,
        prior: event.prior, output: event.generation.raw, timing: event.timing, exactTokens: event.exactTokens }));
    },
  };
}
